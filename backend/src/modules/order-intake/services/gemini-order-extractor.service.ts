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

  async extractFromImage(args: { base64: string; mimeType: string; caption?: string }): Promise<GeminiOrderExtract | null> {
    const key = this.apiKey.trim();
    if (!key) return null;
    const prompt = `Extract ecommerce order details from this screenshot image. Return ONLY JSON.
Fields: name, phone, address, product, qty, price, payment, source, note, confidence (0-1), missing_fields (array), raw_text.
Rules: do not guess missing values; use null/empty when unknown. Keep phone as seen. If caption/text is provided treat it as trusted hint.
Caption/text:\n${(args.caption || '').slice(0, 4000)}`;

    const body = {
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: args.mimeType || 'image/jpeg', data: args.base64 } },
          { text: prompt },
        ],
      }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING' }, phone: { type: 'STRING' }, address: { type: 'STRING' },
            product: { type: 'STRING' }, qty: { type: 'NUMBER' }, price: { type: 'NUMBER' },
            payment: { type: 'STRING' }, source: { type: 'STRING' }, note: { type: 'STRING' },
            confidence: { type: 'NUMBER' }, missing_fields: { type: 'ARRAY', items: { type: 'STRING' } },
            raw_text: { type: 'STRING' },
          },
        },
      },
    };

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
    if (!text) return null;
    try {
      const cleaned = text.trim().replace(/^```json\s*/i,'').replace(/^```\s*/i,'').replace(/```$/,'');
      return JSON.parse(cleaned);
    } catch {
      this.logger.warn('Gemini JSON parse failed');
      return null;
    }
  }
}
