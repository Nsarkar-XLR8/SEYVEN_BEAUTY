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

  private cell(v: unknown, guard = true, maxLen = 500): string {
    const s = (v === undefined || v === null ? '' : String(v))
      .replace(/[\r\n\t]+/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
    return (guard && /^[=+\-@]/.test(s) ? `'${s}` : s).slice(0, maxLen);
  }

  async appendOrder(order: ParsedOrder, meta: { messageId: string; chatId: string; status: string; confidence: number }) {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const idRange = encodeURIComponent(`${this.tab}!C:D`);
    const existingRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${idRange}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (existingRes.ok) {
      const existing: any = await existingRes.json().catch(() => ({}));
      const rows: string[][] = existing.values || [];
      const rowIndex = rows.findIndex((r) => String(r[0] ?? '').trim() === String(meta.messageId) && String(r[1] ?? '').trim() === String(meta.chatId));
      if (rowIndex >= 0) return `${this.tab}!A${rowIndex + 1}:O${rowIndex + 1}`;
    }

    const range = encodeURIComponent(`${this.tab}!A:O`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    // Build a complete, format-independent note for sheet traceability.
    const noteParts: string[] = [];
    const pushUnique = (value: string) => {
      const text = this.cell(value, true, 200);
      if (text && !noteParts.some((n) => n.toLowerCase() === text.toLowerCase())) noteParts.push(text);
    };
    const anyOrder = order as any;
    if (anyOrder.orderId) pushUnique(`Order ID: ${anyOrder.orderId}`);
    if (order.note) {
      String(order.note).split('|').map((s) => s.trim()).filter(Boolean).forEach(pushUnique);
    }
    if (anyOrder.deliveryCharge !== undefined && anyOrder.deliveryCharge !== null && !noteParts.some((n) => /^delivery\s*:/i.test(n))) {
      pushUnique(`Delivery: ${anyOrder.deliveryCharge}`);
    }
    if (anyOrder.subtotal !== undefined && anyOrder.subtotal !== null && !noteParts.some((n) => /^subtotal\s*:/i.test(n))) {
      pushUnique(`Subtotal: ${anyOrder.subtotal}`);
    }
    if (anyOrder.totalPayable !== undefined && anyOrder.totalPayable !== null && !noteParts.some((n) => /^(total payable|collect)\s*:/i.test(n))) {
      pushUnique(`Total Payable: ${anyOrder.totalPayable}`);
    }
    const note = noteParts.join(' | ');

    const row = [
      new Date().toISOString(),
      this.cell(order.source || 'Telegram', true, 60),
      this.cell(meta.messageId, false, 50),
      this.cell(meta.chatId, false, 50),
      this.cell(order.name, true, 100),
      this.cell(order.phone, true, 30), // keep +880... as text
      this.cell(order.address, true, 500),
      this.cell(order.product, true, 300),
      order.qty ?? 1,
      order.price ?? '',
      this.cell(order.payment, true, 60),
      this.cell(note, true, 500),
      meta.confidence,
      this.cell(meta.status, true, 30),
      this.cell(order.rawText, true, 1000),
    ];
    const res = await fetch(url, {
      method: 'POST',
      headers,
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
