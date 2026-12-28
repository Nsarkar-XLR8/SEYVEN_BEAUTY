import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'crypto';
import { ParsedOrder } from '../order-intake.parser';

export interface DuplicateAppendResult {
  duplicate: true;
  ref: string;
  reason: string;
}

export interface SheetRowMeta {
  messageId: string;
  chatId: string;
  status: string;
  confidence: number;
  timestamp?: string;
}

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

  private buildOrderNote(order: ParsedOrder): string {
    // Complete, format-independent note for sheet traceability.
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
    return this.cell(noteParts.join(' | '), true, 500);
  }

  private buildOrderRow(order: ParsedOrder, meta: SheetRowMeta): any[] {
    return [
      meta.timestamp || new Date().toISOString(),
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
      this.buildOrderNote(order),
      meta.confidence,
      this.cell(meta.status, true, 30),
      this.cell(order.rawText, true, 1000),
    ];
  }

  private extractOrderId(note?: string): string | undefined {
    const m = String(note || '').match(/Order ID:\s*([^\s|]+)/i);
    return m ? m[1].trim().replace(/^'/, '') : undefined;
  }

  private parseRange(range: string): { tab: string; row: number } | null {
    const m = String(range || '').match(/^(?:([^!]+)!)?[A-Z]+(\d+):[A-Z]+(\d+)$/i);
    if (!m) return null;
    const start = Number(m[2]);
    const end = Number(m[3]);
    if (!start || start !== end) return null;
    return { tab: m[1] || this.tab, row: start };
  }

  async appendOrder(order: ParsedOrder, meta: SheetRowMeta): Promise<string | DuplicateAppendResult> {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const readRange = encodeURIComponent(`${this.tab}!A:O`);
    const existingRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${readRange}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const rows: string[][] = existingRes.ok ? ((await existingRes.json().catch(() => ({}))) as any).values || [] : [];
    const rowIndex = rows.findIndex((r) => String(r[2] ?? '').trim() === String(meta.messageId) && String(r[3] ?? '').trim() === String(meta.chatId));
    if (rowIndex >= 0) return `${this.tab}!A${rowIndex + 1}:O${rowIndex + 1}`;

    const orderId = (order as any).orderId ? String((order as any).orderId).trim() : '';
    if (orderId) {
      const dupIndex = rows.findIndex((r) => {
        const status = String(r[13] ?? '').trim().toUpperCase();
        if (status === 'VOID' || status === 'CANCELLED') return false;
        return this.extractOrderId(r[11])?.toLowerCase() === orderId.toLowerCase();
      });
      if (dupIndex >= 0) {
        const ref = `${this.tab}!A${dupIndex + 1}:O${dupIndex + 1}`;
        return { duplicate: true, ref, reason: `Already appended for ${orderId} (${ref}). Notun row add kori ni.` };
      }
    }

    const range = encodeURIComponent(`${this.tab}!A:O`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const row = this.buildOrderRow(order, meta);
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

  private async readRow(sheetId: string, headers: Record<string, string>, parsed: { tab: string; row: number }): Promise<string[]> {
    const range = encodeURIComponent(`${parsed.tab}!A${parsed.row}:O${parsed.row}`);
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Sheets read failed: ${data?.error?.message || res.status}`);
    return (data?.values?.[0] || []) as string[];
  }

  private async writeRow(sheetId: string, headers: Record<string, string>, parsed: { tab: string; row: number }, row: any[]): Promise<string> {
    const range = encodeURIComponent(`${parsed.tab}!A${parsed.row}:O${parsed.row}`);
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?valueInputOption=USER_ENTERED`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ values: [row] }),
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.logger.warn(`Sheets update failed: ${res.status} ${JSON.stringify(data)}`);
      throw new Error(`Sheets update failed: ${data?.error?.message || res.status}`);
    }
    return `${parsed.tab}!A${parsed.row}:O${parsed.row}`;
  }

  async updateRow(range: string, order: ParsedOrder, meta: { status?: string; confidence?: number } = {}): Promise<string> {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const parsed = this.parseRange(range);
    if (!parsed) throw new Error(`Invalid sheet row range: ${range}`);
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const existing = await this.readRow(sheetId, headers, parsed);
    const row = this.buildOrderRow(order, {
      messageId: String(existing[2] ?? ''),
      chatId: String(existing[3] ?? ''),
      timestamp: String(existing[0] || '') || undefined,
      status: meta.status || String(existing[13] || 'CONFIRMED'),
      confidence: meta.confidence ?? Number(existing[12]) ?? 0,
    });
    const ref = await this.writeRow(sheetId, headers, parsed, row);

    // read-back verify critical business cells
    const fresh = await this.readRow(sheetId, headers, parsed);
    for (const idx of [4, 5, 6, 7, 8, 9, 10, 11, 13]) {
      if (String(fresh[idx] ?? '').trim() !== String(row[idx] ?? '').trim()) {
        throw new Error(`Sheet row verification failed at column ${idx} (${ref})`);
      }
    }
    return ref;
  }

  async voidRow(range: string, reason = 'void'): Promise<string> {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const parsed = this.parseRange(range);
    if (!parsed) throw new Error(`Invalid sheet row range: ${range}`);
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const existing = await this.readRow(sheetId, headers, parsed);
    const note = this.cell(`${String(existing[11] || '').replace(/^'/, '')} | VOID: ${reason}`, true, 500);
    const row = [...existing];
    while (row.length < 15) row.push('');
    row[11] = note;
    row[13] = 'VOID';
    return this.writeRow(sheetId, headers, parsed, row);
  }
}
