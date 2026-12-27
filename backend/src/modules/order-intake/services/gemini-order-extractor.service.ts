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

@Injectable()
export class GeminiOrderExtractorService {
  private readonly logger = new Logger(GeminiOrderExtractorService.name);
  constructor(private readonly config: ConfigService) {}

  private get apiKey() { return this.config.get<string>('ORDER_INTAKE_GEMINI_API_KEY') || ''; }

  private parseJsonText(text: string): GeminiOrderExtract | null {
    if (!text) return null;
    try {
      const cleaned = text.trim().replace(/^```json\s*/i,'').replace(/^```\s*/i,'').replace(/```$/,'');
      return JSON.parse(cleaned);
    } catch {
      this.logger.warn('Gemini JSON parse failed');
      return null;
    }
  }

  async extractFromImage(args: { base64: string; mimeType: string; caption?: string }): Promise<GeminiOrderExtract | null> {
    const key = this.apiKey.trim();
    if (!key) return null;
    const prompt = `Extract ecommerce order details from this screenshot image. Return ONLY JSON.
Fields: name, phone, address, product, qty, price, payment, source, note, confidence (0-1), missing_fields (array), raw_text.
Rules: do not guess missing values; use null/empty when unknown. Keep phone as seen. If caption/text is provided treat it as trusted hint.
Caption/text:\n${(args.caption || '').slice(0, 4000)}`;

    const body = {
      contents: [{ role: 'user', parts: [ { inlineData: { mimeType: args.mimeType || 'image/jpeg', data: args.base64 } }, { text: prompt } ] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    };
    return this.callGemini(key, body);
  }

  async extractFromText(text: string): Promise<GeminiOrderExtract | null> {
    const key = this.apiKey.trim();
    if (!key || !text?.trim()) return null;
    const prompt = `Extract ecommerce order details from this message. Return ONLY JSON.
Fields: name, phone, address, product, qty, price, payment, source, note, confidence (0-1), missing_fields (array), raw_text.
Rules: do not guess missing values; use null/empty when unknown. Keep phone/address/product as seen. Map COD amount/total/payable to price.
Message:\n${text.slice(0, 6000)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    };
    return this.callGemini(key, body);
  }

  private async callGemini(key: string, body: any): Promise<GeminiOrderExtract | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.logger.warn(`Gemini extract failed: ${res.status} ${data?.error?.message || ''}`);
      return null;
    }
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || '').join('') || '';
    return this.parseJsonText(text);
  }
}
