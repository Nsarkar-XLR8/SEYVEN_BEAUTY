import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface GeminiOrderExtract {
  name?: string;
  phone?: string;
  address?: string;
  product?: string;
  qty?: number;
  price?: number;
  payment?: string;
  source?: string;
  note?: string;
  confidence?: number;
  missing_fields?: string[];
  raw_text?: string;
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
The input is a raw Telegram message containing an order pasted/copied from Meta/Facebook ads lead forms, Messenger, WhatsApp, or typed free-form (Bangla, Banglish, or English, messy formatting, emojis, timestamps, URLs).

Return ONLY a single valid JSON object with these exact keys:
name, phone, address, product, qty, price, payment, source, note, confidence, missing_fields, raw_text

Field rules:
- name: customer full name. Strip labels, phones, emojis.
- phone: Bangladeshi mobile number, canonical +8801XXXXXXXXX. Accept 01..., +88 01..., 8801..., spaces/dashes, Bangla digits (০-৯). Never invent or alter digits.
- address: full delivery address including area/thana/district/landmark, single line. Strip "Address:" label.
- product: item/product name(s) as seen; strip internal SKUs. If multiple items, join with ", ".
- qty: integer count (default 1). Understand "2 pcs", "x2", "quantity: 2".
- price: positive number = COD / total payable amount in BDT. If multiple amounts appear (product price + delivery charge + COD), prefer COD / Total / Payable, never sum them. Understand "৳", "Tk", "BDT", "1,500/-", ranges (take final).
- payment: "COD" if cash on delivery, else as stated (e.g. Prepaid, bKash). Default "COD" when COD is implied.
- source: "Meta" for Facebook/Meta/Page/Messenger/Inbox/Ads, "WhatsApp", "Telegram", "Website", else as stated; default "Meta".
- note: district/zone, landmark, delivery instructions, advance/discount, anything not in other fields. Join multiple with " | ".
- missing_fields: array of required field names you could NOT find among: name, phone, address, product, price.
- confidence: number 0-1 for how reliably all required fields were extracted.
- raw_text: the cleaned order text you read (max 1000 chars).

Hard rules:
- NEVER guess or fabricate a missing value. Use null or empty string when unknown.
- Ignore forwarded headers, timestamps, URLs, "New Lead", "Reply to this message", and bot/chat chrome.
- Do not merge two different orders into one object. If the message clearly contains 2+ different phone numbers or customers, extract only the first order and note "MULTIPLE_ORDERS" in note.

Examples:
Input: "New Lead\nName: Rahim Ahmed\nMobile: 01712-345678\nAddress: House 12, Road 4, Dhanmondi, Dhaka\nProduct: Vitamin C Serum x2\nCOD Amount: ৳1,450"
Output: {"name":"Rahim Ahmed","phone":"+8801712345678","address":"House 12, Road 4, Dhanmondi, Dhaka","product":"Vitamin C Serum","qty":2,"price":1450,"payment":"COD","source":"Meta","note":"","confidence":1,"missing_fields":[],"raw_text":"Name: Rahim Ahmed Mobile: 01712-345678 Address: House 12, Road 4, Dhanmondi, Dhaka Product: Vitamin C Serum x2 COD Amount: ৳1,450"}

Input: "sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk"
Output: {"name":"sadia islam","phone":"+8801812345678","address":"Mirpur 10, Dhaka","product":"Beauty Cream","qty":2,"price":1200,"payment":"COD","source":"Meta","note":"","confidence":0.95,"missing_fields":[],"raw_text":"sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk"}

Input: "Name: Karim\nPhone: 01711112222\nProduct: Sunscreen\nTotal: ৳850\nDelivery: 70"
Output: {"name":"Karim","phone":"+8801711112222","address":null,"product":"Sunscreen","qty":1,"price":850,"payment":"COD","source":"Meta","note":"Delivery: 70","confidence":0.75,"missing_fields":["address"],"raw_text":"Name: Karim Phone: 01711112222 Product: Sunscreen Total: ৳850 Delivery: 70"}

Message to extract:
`;

@Injectable()
export class GeminiOrderExtractorService {
  private readonly logger = new Logger(GeminiOrderExtractorService.name);
  constructor(private readonly config: ConfigService) {}

  private get apiKey() { return this.config.get<string>('ORDER_INTAKE_GEMINI_API_KEY') || ''; }
  private get model() { return this.config.get<string>('ORDER_INTAKE_GEMINI_MODEL') || 'gemini-3.5-flash-lite'; }

  private parseJsonText(text: string): GeminiOrderExtract | null {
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
    return this.callGemini(key, body);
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

  private async callGemini(key: string, body: any): Promise<GeminiOrderExtract | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(key)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
    } catch (e: any) {
      const msg = e?.name === 'TimeoutError' || /timeout|abort/i.test(e?.message || '') ? 'gemini_timeout' : `gemini_network: ${e?.message || e}`;
      this.logger.warn(msg);
      throw new GeminiExtractError(msg);
    }
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = `gemini_http_${res.status}`;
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
