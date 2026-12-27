import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'crypto';
import { ParsedOrder } from '../order-intake.parser';

@Injectable()
export class GoogleSheetsService {
  private readonly logger = new Logger(GoogleSheetsService.name);
  constructor(private readonly config: ConfigService) {}

  private get sheetId() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SHEET_ID') || ''; }
  private get tab() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SHEET_TAB') || 'ORDERS'; }
  private get saJson() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON') || ''; }

  private base64url(input: Buffer | string) {
    const b = Buffer.isBuffer(input) ? input : Buffer.from(input);
    return b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }

  private async getAccessToken(): Promise<string> {
    const raw = this.saJson.trim();
    if (!raw) throw new Error('ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON missing');
    const sa = JSON.parse(raw);
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const payload = {
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    };
    const unsigned = `${this.base64url(JSON.stringify(header))}.${this.base64url(JSON.stringify(payload))}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const sig = signer.sign(sa.private_key);
    const jwt = `${unsigned}.${this.base64url(sig)}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`Google token error: ${data.error_description || data.error || res.status}`);
    return data.access_token;
  }

  async appendOrder(order: ParsedOrder, meta: { messageId: string; chatId: string; status: string; confidence: number }) {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const token = await this.getAccessToken();
    const range = encodeURIComponent(`${this.tab}!A:O`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const row = [
      new Date().toISOString(),
      order.source || 'Telegram',
      String(meta.messageId),
      String(meta.chatId),
      order.name || '',
      order.phone || '',
      order.address || '',
      order.product || '',
      order.qty ?? 1,
      order.price ?? '',
      order.payment || '',
      order.note || '',
      meta.confidence,
      meta.status,
      (order.rawText || '').slice(0, 1000),
    ];
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] }),
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.logger.warn(`Sheets append failed: ${res.status} ${JSON.stringify(data)}`);
      throw new Error(`Sheets append failed: ${data?.error?.message || res.status}`);
    }
    return data?.updates?.updatedRange || true;
  }
}
