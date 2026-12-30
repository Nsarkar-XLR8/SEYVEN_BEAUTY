import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'crypto';
import * as https from 'https';
import { URL } from 'url';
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
  editCount?: number;
  lastEditedAt?: string;
}

export type SheetField =
  | 'timestamp' | 'source' | 'messageId' | 'chatId' | 'name' | 'phone' | 'address'
  | 'product' | 'items' | 'qty' | 'price' | 'subtotal' | 'deliveryCharge'
  | 'totalPayable' | 'orderId' | 'payment' | 'note' | 'confidence'
  | 'status' | 'rawText' | 'editCount' | 'lastEditedAt';

export interface SheetColumn {
  index: number;
  header: string;
  field: SheetField;
  guard: boolean;
  maxLen: number;
}

export interface SheetLayout {
  dynamic: boolean;
  width: number;
  columns: SheetColumn[];
  byField: Partial<Record<SheetField, number>>;
}

// Semantic header aliases (config-overridable via ORDER_INTAKE_SHEET_COLUMN_MAP JSON).
// No fixed column order: header name decides where each field goes.
const HEADER_ALIASES: Record<string, SheetField> = {
  timestamp: 'timestamp', 'created at': 'timestamp', time: 'timestamp', date: 'timestamp',
  source: 'source', platform: 'source', page: 'source', channel: 'source',
  'message id': 'messageId', 'messageid': 'messageId', 'msg id': 'messageId', 'telegram message id': 'messageId',
  'chat id': 'chatId', 'chatid': 'chatId', 'telegram chat id': 'chatId',
  name: 'name', 'full name': 'name', customer: 'name', 'customer name': 'name', recipient: 'name', buyer: 'name',
  phone: 'phone', 'phone number': 'phone', mobile: 'phone', 'mobile number': 'phone', contact: 'phone', 'contact no': 'phone',
  address: 'address', 'delivery address': 'address', 'shipping address': 'address', location: 'address',
  product: 'product', 'product name': 'product', items: 'product', 'items ordered': 'product', 'item': 'product', sku: 'product',
  qty: 'qty', quantity: 'qty', pcs: 'qty', units: 'qty', 'total qty': 'qty',
  price: 'price', amount: 'price', 'collectable': 'price', 'cod amount': 'price', 'total': 'price', 'total amount': 'price',
  subtotal: 'subtotal', 'sub total': 'subtotal', 'product total': 'subtotal', 'items total': 'subtotal',
  'delivery charge': 'deliveryCharge', 'delivery fee': 'deliveryCharge', 'shipping charge': 'deliveryCharge', 'delivery': 'deliveryCharge',
  'total payable': 'totalPayable', 'payable amount': 'totalPayable', 'grand total': 'totalPayable', 'total cod': 'totalPayable',
  'order id': 'orderId', 'order no': 'orderId', 'order number': 'orderId', 'order ref': 'orderId', reference: 'orderId',
  payment: 'payment', 'payment method': 'payment', method: 'payment',
  note: 'note', notes: 'note', comment: 'note', comments: 'note', remark: 'note',
  confidence: 'confidence', 'ai confidence': 'confidence',
  status: 'status', 'order status': 'status',
  'raw text': 'rawText', rawtext: 'rawText', 'original text': 'rawText', 'message text': 'rawText',
  'edit count': 'editCount', edits: 'editCount',
  'last edited at': 'lastEditedAt', 'updated at': 'lastEditedAt',
};

const LEGACY_COLUMNS: SheetField[] = [
  'timestamp', 'source', 'messageId', 'chatId', 'name', 'phone', 'address',
  'product', 'qty', 'price', 'payment', 'note', 'confidence', 'status', 'rawText',
];

const NUMERIC_FIELDS = new Set<SheetField>(['qty', 'price', 'subtotal', 'deliveryCharge', 'totalPayable', 'confidence', 'editCount']);
// Identity/metadata cells are never formula-guarded (e.g. chat IDs like -100123 are legit numbers).
const GUARD_EXEMPT_FIELDS = new Set<SheetField>(['timestamp', 'messageId', 'chatId']);
const VALID_FIELDS = new Set<SheetField>([
  'timestamp', 'source', 'messageId', 'chatId', 'name', 'phone', 'address', 'product', 'items',
  'qty', 'price', 'subtotal', 'deliveryCharge', 'totalPayable', 'orderId', 'payment',
  'note', 'confidence', 'status', 'rawText', 'editCount', 'lastEditedAt',
]);
const FIELD_MAX_LEN: Partial<Record<SheetField, number>> = {
  source: 60, messageId: 50, chatId: 50, name: 100, phone: 30, address: 500,
  product: 300, items: 300, payment: 60, note: 500, status: 30, rawText: 1000, orderId: 80,
};

@Injectable()
export class GoogleSheetsService {
  private readonly logger = new Logger(GoogleSheetsService.name);
  constructor(private readonly config: ConfigService) {}

  private get sheetId() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SHEET_ID') || ''; }
  private get tab() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SHEET_TAB') || 'ORDERS'; }
  private get saJson() { return this.config.get<string>('ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON') || ''; }

  /** Native fetch first (keeps tests/mock compatibility); falls back to IPv4 https.request on network failures. */
  private async httpJson(urlStr: string, method: string, headers: Record<string, string>, bodyStr?: string, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data: any }> {
    try {
      const res = await fetch(urlStr, {
        method,
        headers,
        ...(bodyStr !== undefined ? { body: bodyStr } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data: any = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (e: any) {
      const isTimeout = e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timeout|abort/i.test(e?.message || '');
      if (isTimeout) throw new Error(`Google API timeout after ${timeoutMs}ms (${new URL(urlStr).hostname})`);
      this.logger.warn(`Google API fetch network error (${e?.code || e?.cause?.code || e?.message || 'network'}) on ${method} ${new URL(urlStr).hostname} — retrying via IPv4 https`);
      return this.httpJsonIpv4(urlStr, method, headers, bodyStr, timeoutMs);
    }
  }

  private httpJsonIpv4(urlStr: string, method: string, headers: Record<string, string>, bodyStr?: string, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data: any }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
      try {
        const url = new URL(urlStr);
        const payload = bodyStr !== undefined ? Buffer.from(bodyStr, 'utf8') : null;
        const hdrs: Record<string, string | number> = { ...headers };
        if (payload) hdrs['Content-Length'] = payload.length;
        const req = https.request(
          { hostname: url.hostname, port: 443, path: url.pathname + url.search, method, family: 4, headers: hdrs },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              const status = res.statusCode || 0;
              let data: any = {};
              try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { data = {}; }
              done(() => resolve({ ok: status >= 200 && status < 300, status, data }));
            });
            res.on('error', (err: any) => done(() => reject(new Error(`Google IPv4 stream error: ${err?.code || err?.message || 'error'}`))));
          },
        );
        req.setTimeout(timeoutMs, () => { const err: any = new Error('ETIMEDOUT'); err.code = 'ETIMEDOUT'; req.destroy(err); });
        req.on('error', (err: any) => done(() => reject(new Error(`Google IPv4 network error: ${err?.code || err?.message || 'error'}`))));
        if (payload) req.write(payload);
        req.end();
      } catch (e: any) {
        done(() => reject(new Error(`Google IPv4 setup error: ${e?.message || e}`)));
      }
    });
  }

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

    const { ok, status, data } = await this.httpJson('https://oauth2.googleapis.com/token', 'POST',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString(),
    );
    if (!ok || !data.access_token) throw new Error(`Google token error: ${data.error_description || data.error || status}`);
    return data.access_token;
  }

  private cell(v: unknown, guard = true, maxLen = 500): string {
    const s = (v === undefined || v === null ? '' : String(v))
      .replace(/[\r\n\t]+/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
    return (guard && /^[=+\-@]/.test(s) ? `'${s}` : s).slice(0, maxLen);
  }

  private columnLetter(index: number): string {
    let n = index + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  private normalizeHeader(raw: string): string {
    return String(raw || '').toLowerCase().replace(/[._#/()-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  private extraHeaderAliases(): Record<string, SheetField> {
    try {
      const raw = this.config.get<string>('ORDER_INTAKE_SHEET_COLUMN_MAP') || '';
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const out: Record<string, SheetField> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const key = this.normalizeHeader(k);
        if (key && typeof v === 'string' && VALID_FIELDS.has(v as SheetField)) out[key] = v as SheetField;
      }
      return out;
    } catch { return {}; }
  }

  private mapHeader(raw: string): SheetField | undefined {
    const key = this.normalizeHeader(raw);
    const custom = this.extraHeaderAliases();
    return custom[key] || HEADER_ALIASES[key];
  }

  private makeLegacyLayout(): SheetLayout {
    const columns: SheetColumn[] = LEGACY_COLUMNS.map((field, index) => ({
      index,
      header: field,
      field,
      guard: !NUMERIC_FIELDS.has(field) && !GUARD_EXEMPT_FIELDS.has(field),
      maxLen: FIELD_MAX_LEN[field] ?? 500,
    }));
    return { dynamic: false, width: columns.length, columns, byField: Object.fromEntries(columns.map((c) => [c.field, c.index])) };
  }

  private detectLayout(rows: string[][]): SheetLayout {
    const header = rows[0] || [];
    const columns: SheetColumn[] = [];
    const byField: Partial<Record<SheetField, number>> = {};
    header.forEach((raw, index) => {
      const field = this.mapHeader(raw);
      if (!field || byField[field] !== undefined) return;
      byField[field] = index;
      columns.push({
        index,
        header: String(raw || ''),
        field,
        guard: !NUMERIC_FIELDS.has(field) && !GUARD_EXEMPT_FIELDS.has(field),
        maxLen: FIELD_MAX_LEN[field] ?? 500,
      });
    });
    const core = ['name', 'phone', 'address', 'product', 'note', 'status', 'qty', 'price', 'timestamp', 'messageId']
      .filter((f) => byField[f as SheetField] !== undefined).length;
    const hasIdentity = ['name', 'phone', 'address', 'note'].some((f) => byField[f as SheetField] !== undefined);
    if (columns.length >= 5 && core >= 4 && hasIdentity) {
      const width = Math.max(rows.reduce((max, r) => Math.max(max, r.length), 0), header.length, LEGACY_COLUMNS.length);
      return { dynamic: true, width, columns, byField };
    }
    return this.makeLegacyLayout();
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

  private orderValues(order: ParsedOrder, meta: SheetRowMeta): Partial<Record<SheetField, any>> {
    const anyOrder = order as any;
    return {
      timestamp: meta.timestamp || new Date().toISOString(),
      source: order.source || 'Telegram',
      messageId: meta.messageId,
      chatId: meta.chatId,
      name: order.name,
      phone: order.phone,
      address: order.address,
      product: order.product,
      items: order.product,
      qty: order.qty ?? 1,
      price: order.price ?? '',
      subtotal: anyOrder.subtotal,
      deliveryCharge: anyOrder.deliveryCharge,
      totalPayable: anyOrder.totalPayable ?? order.price,
      orderId: anyOrder.orderId,
      payment: order.payment,
      note: this.buildOrderNote(order),
      confidence: meta.confidence,
      status: meta.status,
      rawText: order.rawText,
      editCount: meta.editCount,
      lastEditedAt: meta.lastEditedAt,
    };
  }

  private buildOrderRow(order: ParsedOrder, meta: SheetRowMeta, layout: SheetLayout = this.makeLegacyLayout()): any[] {
    const values = this.orderValues(order, meta);
    const row: any[] = new Array(layout.width).fill('');
    for (const col of layout.columns) {
      const value = values[col.field];
      if (NUMERIC_FIELDS.has(col.field)) {
        row[col.index] = value === undefined || value === null ? '' : value;
      } else {
        row[col.index] = this.cell(value, col.guard, col.maxLen);
      }
    }
    return row;
  }

  private extractOrderId(note?: string): string | undefined {
    const m = String(note || '').match(/Order ID:\s*([^\s|]+)/i);
    return m ? m[1].trim().replace(/^'/, '') : undefined;
  }

  private parseRange(range: string): { tab: string; row: number } | null {
    const m = String(range || '').match(/^(?:([^!]+)!)?[A-Z]+(\d+)(?::[A-Z]+(\d+))?$/i);
    if (!m) return null;
    const start = Number(m[2]);
    const end = m[3] ? Number(m[3]) : start;
    if (!start || start !== end) return null;
    return { tab: m[1] || this.tab, row: start };
  }

  private rowRef(parsed: { tab: string; row: number }, layout: SheetLayout): string {
    return `${parsed.tab}!A${parsed.row}:${this.columnLetter(layout.width - 1)}${parsed.row}`;
  }

  private async readSheet(sheetId: string, headers: Record<string, string>): Promise<string[][]> {
    const range = encodeURIComponent(`${this.tab}!A:AZ`);
    const { ok, status, data } = await this.httpJson(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`, 'GET', headers);
    if (!ok) throw new Error(`Sheets read failed: ${data?.error?.message || status}`);
    return (data?.values || []) as string[][];
  }

  private async readRow(sheetId: string, headers: Record<string, string>, parsed: { tab: string; row: number }, endCol: string): Promise<string[]> {
    const range = encodeURIComponent(`${parsed.tab}!A${parsed.row}:${endCol}${parsed.row}`);
    const { ok, status, data } = await this.httpJson(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`, 'GET', headers);
    if (!ok) throw new Error(`Sheets read failed: ${data?.error?.message || status}`);
    return (data?.values?.[0] || []) as string[];
  }

  private async writeRow(sheetId: string, headers: Record<string, string>, parsed: { tab: string; row: number }, row: any[], endCol: string): Promise<string> {
    const range = encodeURIComponent(`${parsed.tab}!A${parsed.row}:${endCol}${parsed.row}`);
    const { ok, status, data } = await this.httpJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?valueInputOption=USER_ENTERED`,
      'PUT',
      headers,
      JSON.stringify({ values: [row] }),
    );
    if (!ok) {
      this.logger.warn(`Sheets update failed: ${status} ${JSON.stringify(data).slice(0, 300)}`);
      throw new Error(`Sheets update failed: ${data?.error?.message || status}`);
    }
    return `${parsed.tab}!A${parsed.row}:${endCol}${parsed.row}`;
  }

  async appendOrder(order: ParsedOrder, meta: SheetRowMeta): Promise<string | DuplicateAppendResult> {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const rows = await this.readSheet(sheetId, headers);
    const layout = this.detectLayout(rows);
    const msgIdx = layout.byField.messageId ?? 2;
    const chatIdx = layout.byField.chatId ?? 3;
    const statusIdx = layout.byField.status ?? 13;
    const noteIdx = layout.byField.note ?? 11;
    const orderIdIdx = layout.byField.orderId;
    const endCol = this.columnLetter(layout.width - 1);

    // Detect actual header row so we never match/overwrite headers or confuse them with data
    const headerMatchedCount = (rows[0] || []).filter((c) => !!this.mapHeader(String(c))).length;
    const headerRowIdx = headerMatchedCount >= 5 ? 0 : -1;

    let existingRowIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if (i === headerRowIdx) continue;
      const r = rows[i] || [];
      if (String(r[msgIdx] ?? '').trim() === String(meta.messageId) &&
          String(r[chatIdx] ?? '').trim() === String(meta.chatId)) {
        existingRowIdx = i;
        break;
      }
    }
    if (existingRowIdx >= 0) return `${this.tab}!A${existingRowIdx + 1}:${endCol}${existingRowIdx + 1}`;

    const orderId = (order as any).orderId ? String((order as any).orderId).trim() : '';
    if (orderId) {
      let dupIndex = -1;
      for (let i = 0; i < rows.length; i++) {
        if (i === headerRowIdx) continue;
        const r = rows[i] || [];
        const status = String(r[statusIdx] ?? '').trim().toUpperCase();
        if (status === 'VOID' || status === 'CANCELLED') continue;
        const sheetOrderId = orderIdIdx !== undefined
          ? String(r[orderIdIdx] ?? '').trim().replace(/^'/, '')
          : undefined;
        if ((sheetOrderId && sheetOrderId.toLowerCase() === orderId.toLowerCase()) ||
            this.extractOrderId(r[noteIdx])?.toLowerCase() === orderId.toLowerCase()) {
          dupIndex = i;
          break;
        }
      }
      if (dupIndex >= 0) {
        const ref = `${this.tab}!A${dupIndex + 1}:${endCol}${dupIndex + 1}`;
        return { duplicate: true, ref, reason: `Already appended for ${orderId} (${ref}). Notun row add kori ni.` };
      }
    }

    // Deterministic target row = row immediately AFTER the last non-empty row, NEVER row 1 (header).
    // Avoids Google :append table-detection bugs (which overwrote A1 repeatedly and jumped to M2:AA2).
    let lastNonEmptyIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if ((rows[i] || []).some((c) => String(c ?? '').trim() !== '')) lastNonEmptyIdx = i;
    }
    const targetRow = Math.max(2, lastNonEmptyIdx + 2);

    const row = this.buildOrderRow(order, meta, layout);
    const ref = await this.writeRow(sheetId, headers, { tab: this.tab, row: targetRow }, row, endCol);

    // Mandatory read-back verification: never report APPENDED unless the exact row landed intact
    const fresh = await this.readRow(sheetId, headers, { tab: this.tab, row: targetRow }, endCol);
    const cleanStr = (v: any) => String(v ?? '').trim().replace(/^'/, '');
    const digits = (v: any) => String(v ?? '').replace(/\D/g, '');
    const msgIdxResolved = layout.byField.messageId ?? msgIdx;
    const chatIdxResolved = layout.byField.chatId ?? chatIdx;
    if (cleanStr(fresh[msgIdxResolved]) !== cleanStr(meta.messageId) ||
        cleanStr(fresh[chatIdxResolved]) !== cleanStr(meta.chatId)) {
      throw new Error(`Sheet append verification failed at row ${targetRow} (messageId/chatId mismatch on ${ref})`);
    }
    const nameIdx = layout.byField.name;
    if (nameIdx !== undefined && order.name && cleanStr(fresh[nameIdx]) !== cleanStr(order.name)) {
      throw new Error(`Sheet append verification failed at row ${targetRow} (name mismatch on ${ref})`);
    }
    const phoneIdx = layout.byField.phone;
    if (phoneIdx !== undefined && order.phone && digits(fresh[phoneIdx]) !== digits(order.phone)) {
      throw new Error(`Sheet append verification failed at row ${targetRow} (phone mismatch on ${ref})`);
    }
    return ref;
  }

  async updateRow(range: string, order: ParsedOrder, meta: { status?: string; confidence?: number; editCount?: number; lastEditedAt?: string } = {}): Promise<string> {
    const sheetId = this.sheetId;
    if (!sheetId) throw new Error('ORDER_INTAKE_GOOGLE_SHEET_ID missing');
    const parsed = this.parseRange(range);
    if (!parsed) throw new Error(`Invalid sheet row range: ${range}`);
    const token = await this.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const rows = await this.readSheet(sheetId, headers);
    const layout = this.detectLayout(rows);
    const existing = rows[parsed.row - 1] || [];
    const endCol = this.columnLetter(layout.width - 1);
    const get = (field: SheetField, fallback = 0) => {
      const idx = layout.byField[field] ?? fallback;
      return String(existing[idx] ?? '');
    };
    const row = this.buildOrderRow(order, {
      messageId: get('messageId', 2),
      chatId: get('chatId', 3),
      timestamp: get('timestamp', 0) || undefined,
      status: meta.status || get('status', 13) || 'CONFIRMED',
      confidence: meta.confidence ?? Number(get('confidence', 12)) ?? 0,
      editCount: meta.editCount,
      lastEditedAt: meta.lastEditedAt,
    }, layout);
    const ref = await this.writeRow(sheetId, headers, parsed, row, endCol);

    // read-back verify critical business cells using the same header-driven layout
    const fresh = await this.readRow(sheetId, headers, parsed, endCol);
    for (const field of ['name', 'phone', 'address', 'product', 'qty', 'price', 'payment', 'note', 'status'] as SheetField[]) {
      const idx = layout.byField[field];
      if (idx === undefined) continue;
      if (String(fresh[idx] ?? '').trim() !== String(row[idx] ?? '').trim()) {
        throw new Error(`Sheet row verification failed at column ${this.columnLetter(idx)} (${ref})`);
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

    const rows = await this.readSheet(sheetId, headers);
    const layout = this.detectLayout(rows);
    const existing = rows[parsed.row - 1] || [];
    const noteIdx = layout.byField.note ?? 11;
    const statusIdx = layout.byField.status ?? 13;
    const endCol = this.columnLetter(layout.width - 1);
    const note = this.cell(`${String(existing[noteIdx] || '').replace(/^'/, '')} | VOID: ${reason}`, true, 500);
    const row = [...existing];
    while (row.length < layout.width) row.push('');
    row[noteIdx] = note;
    row[statusIdx] = 'VOID';
    return this.writeRow(sheetId, headers, parsed, row, endCol);
  }
}
