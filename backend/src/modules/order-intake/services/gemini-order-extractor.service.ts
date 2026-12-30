import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';

export interface GeminiOrderItem {
  name?: string;
  qty?: number;
  price?: number;
}

export interface GeminiOrderExtract {
  name?: string;
  phone?: string;
  address?: string;
  product?: string;
  items?: GeminiOrderItem[];
  qty?: number;
  price?: number;
  payment?: string;
  source?: string;
  note?: string;
  confidence?: number;
  missing_fields?: string[];
  raw_text?: string;
}

export interface GeminiOrderPatch {
  set?: Record<string, any>;
  unset?: string[];
}

export class GeminiExtractError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message || code);
    this.name = 'GeminiExtractError';
  }
}

const TEXT_ORDER_PROMPT = `You are a precise order-data extractor for a Bangladeshi ecommerce store.
Input can be ANY format: template, free-form, Bangla/Banglish/English, messy copy-paste, bullets, numbered lists, screenshots-to-text, Meta lead forms, Messenger/WhatsApp/Telegram messages. Do NOT rely on any fixed template.

Return ONLY one valid JSON object with these exact keys:
name, phone, address, product, items, qty, price, subtotal, delivery_charge, total_payable, order_id, payment, source, note, confidence, missing_fields, raw_text

Rules (dynamic, meaning-based):
- name: customer full name only.
- phone: Bangladeshi mobile, canonical +8801XXXXXXXXX. Accept 01..., 8801..., +8801..., spaces/dashes, Bangla digits (?-?). Never invent/alter digits.
- address: full delivery address (house/road/area/thana/district/landmark) as one line.
- items: array of EVERY distinct product line, each {"name": string, "qty": integer >= 1, "price": number | null}. Capture all items dynamically (numbered, bulleted, comma-separated, multiline). Never drop/merge items.
- product: comma-joined item names in order (add " x<qty>" when qty > 1).
- qty: TOTAL units across ALL items = sum(items.qty). If there are 2 item lines qty 1 and 1 then qty MUST be 2 (not 1).
- subtotal: product subtotal if explicitly present, else null.
- delivery_charge: delivery/shipping charge if present, else null.
- total_payable: final customer-payable amount (Total Payable / Grand Total / Amount to collect / COD amount) if present, else null.
- price: the final collectable amount customer must pay. MUST equal total_payable when total_payable exists. NEVER use Subtotal as price when a total payable/grand total/COD payable exists.
- payment: "COD" for cash-on-delivery/cod, else stated method. Default "COD" when COD implied.
- order_id: order/invoice/reference id if present, else null.
- source: "Meta" for Facebook/Meta/Messenger/Inbox/Page/Ads, "WhatsApp", "Telegram", "Website", else as stated; default "Meta".
- note: extra useful info not in fields (order id, delivery note, landmark, advance/discount) joined by " | ". Do NOT lose order id.
- missing_fields: required fields you could NOT confidently find from: name, phone, address, product, price.
- confidence: 0-1.
- raw_text: cleaned readable source text (max 1000 chars).

Hard rules:
- NEVER guess/fabricate missing values. Use null/"" when unknown.
- Ignore timestamps, URLs, forwarded headers, "New Lead", chat chrome.
- Do not merge two different orders/customers. If multiple orders detected, extract only first and add "MULTIPLE_ORDERS" in note.

Examples:
Input: "New Lead\nName: Rahim Ahmed\nMobile: 01712-345678\nAddress: House 12, Road 4, Dhanmondi, Dhaka\nProduct: Vitamin C Serum x2\nCOD Amount: ?1,450"
Output: {"name":"Rahim Ahmed","phone":"+8801712345678","address":"House 12, Road 4, Dhanmondi, Dhaka","product":"Vitamin C Serum x2","items":[{"name":"Vitamin C Serum","qty":2,"price":null}],"qty":2,"price":1450,"subtotal":null,"delivery_charge":null,"total_payable":1450,"order_id":null,"payment":"COD","source":"Meta","note":"","confidence":1,"missing_fields":[],"raw_text":"Name: Rahim Ahmed Mobile: 01712-345678 Address: House 12, Road 4, Dhanmondi, Dhaka Product: Vitamin C Serum x2 COD Amount: ?1,450"}

Input: "sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk"
Output: {"name":"sadia islam","phone":"+8801812345678","address":"Mirpur 10, Dhaka","product":"Beauty Cream x2","items":[{"name":"Beauty Cream","qty":2,"price":null}],"qty":2,"price":1200,"subtotal":null,"delivery_charge":null,"total_payable":1200,"order_id":null,"payment":"COD","source":"Meta","note":"","confidence":0.95,"missing_fields":[],"raw_text":"sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk"}

Input: "Order Summary:\n? Order ID: #SYV-2026-1042\nItems Ordered:\n1. Simple Kind to Skin Hydrating Light Moisturizer (125 ml) ? Qty: 1 | ?750\n2. SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml) ? Qty: 1 | ?1,650\nBilling Summary:\n? Subtotal: ?2,400\n? Delivery Charge: ?120\n? Total Payable: ?2,520\n? Payment Method: Cash on Delivery\nDelivery Details:\n? Name: Tanvir Ahmed\n? Phone: 01712-345678\n? Address: House 14, Road 6, Chashara, Fatullah, Narayanganj"
Output: {"name":"Tanvir Ahmed","phone":"+8801712345678","address":"House 14, Road 6, Chashara, Fatullah, Narayanganj","product":"Simple Kind to Skin Hydrating Light Moisturizer (125 ml), SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml)","items":[{"name":"Simple Kind to Skin Hydrating Light Moisturizer (125 ml)","qty":1,"price":750},{"name":"SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml)","qty":1,"price":1650}],"qty":2,"price":2520,"subtotal":2400,"delivery_charge":120,"total_payable":2520,"order_id":"#SYV-2026-1042","payment":"COD","source":"Meta","note":"Order ID: #SYV-2026-1042","confidence":1,"missing_fields":[],"raw_text":"Order ID: #SYV-2026-1042 Items: 1. Simple Kind to Skin Hydrating Light Moisturizer (125 ml) Qty 1 750 2. SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml) Qty 1 1650 Subtotal 2400 Delivery Charge 120 Total Payable 2520 Name Tanvir Ahmed Phone 01712-345678 Address House 14, Road 6, Chashara, Fatullah, Narayanganj"}

Message to extract:
`;

const PATCH_ORDER_PROMPT = `You are a precise order-edit interpreter for a Bangladeshi ecommerce order draft.
The user sends a short correction in ANY format: template, Bangla, Banglish, English, free-form, "Price: 2600", "qty 3 korun", "change address to ...", "Blue Serum x2", "remove note", etc. Do NOT rely on any fixed template.

Return ONLY one valid JSON object with these exact keys:
{"set": {...}, "unset": [...]}

Allowed semantic keys in "set":
name, phone, address, product, items, qty, price, total_payable, subtotal, delivery_charge, order_id, payment, source, note

Rules (dynamic, meaning-based):
- Include ONLY fields the user explicitly asked to change. Never repeat unchanged fields.
- phone: Bangladeshi mobile, canonical +8801XXXXXXXXX. Accept 01..., 8801..., +8801..., spaces/dashes, Bangla digits. Never invent/alter digits.
- price / total_payable: when the user gives a new collectable amount (Total, Payable, COD, Amount, Price, BDT/TK), set BOTH "price" and "total_payable" to that number. NEVER use subtotal as price.
- qty: when the user gives a new total quantity ("qty 3", "3 pcs total", "total 3 units"), set "qty" to that total number even if the original has multiple item lines.
- items: when the user changes a product/item, set "items" to the FULL updated array [{"name": string, "qty": integer >= 1, "price": number | null}] and also set "product" comma-joined (add " x<qty>" when qty > 1). Only set "qty" too if the user explicitly stated a new total quantity.
- subtotal / delivery_charge: only when explicitly stated as subtotal / delivery or shipping charge.
- unset: array of field names the user explicitly asked to remove/clear.
- If no change is requested, return {"set":{},"unset":[]}.

Message to interpret:
`;

@Injectable()
export class GeminiOrderExtractorService {
  private readonly logger = new Logger(GeminiOrderExtractorService.name);
  constructor(private readonly config: ConfigService) {}

  private get apiKey() {
    return String(this.config.get<string>('ORDER_INTAKE_GEMINI_API_KEY') || process.env.ORDER_INTAKE_GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  }
  private get model() { return this.config.get<string>('ORDER_INTAKE_GEMINI_MODEL') || 'gemini-3.5-flash-lite'; }

  private parseJsonText(text: string): any | null {
    if (!text) return null;
    const cleaned = text.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '');
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }

  async extractFromText(text: string): Promise<GeminiOrderExtract | null> {
    const key = this.apiKey.trim();
    if (!key || !text?.trim()) return null;
    const prompt = `${TEXT_ORDER_PROMPT}${text.slice(0, 6000)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        maxOutputTokens: 2048,
        ...(/3\./.test(this.model) ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : /2\.5/.test(this.model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };
    return (await this.callGemini(key, body)) as GeminiOrderExtract | null;
  }

  async extractPatch(text: string): Promise<GeminiOrderPatch | null> {
    const key = this.apiKey.trim();
    if (!key || !text?.trim()) return null;
    const prompt = `${PATCH_ORDER_PROMPT}${text.slice(0, 3000)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        maxOutputTokens: 1024,
        ...(/3\./.test(this.model) ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : /2\.5/.test(this.model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };
    return (await this.callGemini(key, body)) as GeminiOrderPatch | null;
  }

  async extractFromImage(args: { base64: string; mimeType: string; caption?: string }): Promise<GeminiOrderExtract | null> {
    const key = this.apiKey.trim();
    if (!key) return null;
    const prompt = `${TEXT_ORDER_PROMPT}Caption/text hint:\n${(args.caption || '').slice(0, 4000)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: args.mimeType || 'image/jpeg', data: args.base64 } }, { text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 2048 },
    };
    return this.callGemini(key, body);
  }

  private postGeminiIpv4(model: string, key: string, payload: string, timeoutMs = 45000): Promise<{ status: number; data: any }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finishResolve = (v: { status: number; data: any }) => { if (!settled) { settled = true; resolve(v); } };
      const finishReject = (err: Error) => { if (!settled) { settled = true; reject(err); } };
      try {
        const path = `/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
        const buf = Buffer.from(payload, 'utf8');
        const req = https.request(
          {
            hostname: 'generativelanguage.googleapis.com',
            port: 443,
            path,
            method: 'POST',
            family: 4,
            headers: { 'Content-Type': 'application/json', 'Content-Length': buf.length },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              const raw = Buffer.concat(chunks).toString('utf8');
              let data: any = {};
              try { data = JSON.parse(raw); } catch { data = {}; }
              finishResolve({ status: res.statusCode || 0, data });
            });
            res.on('error', (err: any) => finishReject(new Error(`ipv4_stream: ${err?.code || err?.message || 'error'}`)));
          },
        );
        req.setTimeout(timeoutMs, () => { const err: any = new Error('ETIMEDOUT'); err.code = 'ETIMEDOUT'; req.destroy(err); });
        req.on('error', (err: any) => finishReject(new Error(`ipv4_network: ${err?.code || 'ERR'}`)));
        req.write(buf);
        req.end();
      } catch (e: any) {
        finishReject(new Error(`ipv4_setup: ${e?.code || 'ERR'}`));
      }
    });
  }

  private async callGemini(key: string, body: any): Promise<any | null> {
    const model = this.model;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    let status = 0;
    let data: any = {};

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
      status = res.status;
      data = await res.json().catch(() => ({}));
    } catch (e: any) {
      const isTimeout = e?.name === 'TimeoutError' || /timeout|abort/i.test(e?.message || '');
      if (isTimeout) {
        this.logger.warn('gemini_timeout');
        throw new GeminiExtractError('gemini_timeout');
      }
      // Native fetch failed at socket/IPv6 layer -> retry via IPv4 https.request
      const netCode = e?.cause?.code || e?.code || 'NETWORK_ERR';
      this.logger.warn(`gemini fetch network error (${netCode}), retrying via IPv4 https`);
      try {
        const res2 = await this.postGeminiIpv4(model, key, JSON.stringify(body), 45000);
        status = res2.status;
        data = res2.data;
      } catch (e2: any) {
        const msg = `gemini_network: ${netCode}/${e2?.message || 'ipv4_failed'}`.slice(0, 180);
        this.logger.warn(msg);
        throw new GeminiExtractError(msg);
      }
    }

    if (status < 200 || status >= 300) {
      const code = `gemini_http_${status}`;
      const detail = String(data?.error?.message || '').slice(0, 200);
      this.logger.warn(`${code}: ${detail}`);
      throw new GeminiExtractError(detail ? `${code}: ${detail}` : code);
    }
    const blockReason = data?.promptFeedback?.blockReason;
    if (blockReason) throw new GeminiExtractError(`gemini_blocked: ${blockReason}`);
    const candidate = data?.candidates?.[0];
    const finishReason = candidate?.finishReason;
    const text = candidate?.content?.parts?.map((p: any) => p?.text || '').join('') || '';
    if (!text) {
      const code = `gemini_empty_output${finishReason ? `: ${finishReason}` : ''}`;
      this.logger.warn(code);
      throw new GeminiExtractError(code);
    }
    const parsed = this.parseJsonText(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.logger.warn(`Gemini JSON parse failed: ${text.slice(0, 120)}`);
      throw new GeminiExtractError('gemini_json_parse_failed');
    }
    return parsed;
  }
}
