export interface ParsedOrder {
  name?: string;
  phone?: string;
  address?: string;
  product?: string;
  qty?: number;
  price?: number;
  payment?: string;
  source?: string;
  note?: string;
  rawText?: string;
  missing: string[];
  confidence: number;
}

const FIELD_ALIASES: Record<keyof Omit<ParsedOrder, 'missing' | 'confidence' | 'rawText' | 'qty' | 'price'>, string[]> = {
  name: ['name', 'customer', 'customer name', 'client'],
  phone: ['phone', 'mobile', 'number', 'contact'],
  address: ['address', 'addr', 'location'],
  product: ['product', 'item', 'items', 'product name'],
  payment: ['payment', 'payment method', 'method'],
  source: ['source', 'page', 'platform'],
  note: ['note', 'notes', 'comment'],
};

function clean(v?: string) {
  return (v || '').replace(/\s+/g, ' ').trim();
}

export function normalizePhone(input?: string): string | undefined {
  const raw = clean(input).replace(/[\s\-().]/g, '');
  if (!raw) return undefined;
  let p = raw;
  if (p.startsWith('+88')) p = p.slice(1);
  if (p.startsWith('88') && p.length === 13) p = p;
  if (/^01\d{9}$/.test(p)) p = '88' + p;
  if (/^8801\d{9}$/.test(p)) return '+' + p;
  if (/^01\d{9}$/.test(raw)) return '+880' + raw.slice(1);
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 14) return '+' + (digits.startsWith('88') ? digits : digits);
  return clean(input);
}

export function parseOrderText(text?: string): ParsedOrder {
  const raw = (text || '').replace(/\r/g, '');
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: ParsedOrder = { missing: [], confidence: 0, rawText: raw };

  for (const line of lines) {
    const m = line.match(/^([A-Za-z _\/-]{2,30})\s*[:\-]\s*(.+)$/);
    if (!m) continue;
    const key = clean(m[1]).toLowerCase();
    const value = clean(m[2]);
    if (!value) continue;
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (aliases.includes(key)) {
        (out as any)[field] = value;
      }
    }
    if (['qty', 'quantity'].includes(key)) out.qty = Number(value.replace(/[^\d.]/g, '')) || undefined;
    if (['price', 'amount', 'total', 'total price'].includes(key)) out.price = Number(value.replace(/[^\d.]/g, '')) || undefined;
  }

  if (out.phone) out.phone = normalizePhone(out.phone);
  if (!out.qty) out.qty = 1;
  if (!out.source) out.source = 'Telegram';

  const required = ['name', 'phone', 'address', 'product', 'price'] as const;
  for (const k of required) if (!(out as any)[k]) out.missing.push(k);
  const found = required.length - out.missing.length;
  out.confidence = Number((found / required.length).toFixed(2));
  return out;
}

export function formatOrderPreview(o: ParsedOrder, statusNote?: string): string {
  const lines = [
    'Order Draft (P1)',
    `Name: ${o.name || '-'}`,
    `Phone: ${o.phone || '-'}`,
    `Address: ${o.address || '-'}`,
    `Product: ${o.product || '-'}`,
    `Qty: ${o.qty ?? '-'}`,
    `Price: ${o.price ?? '-'}`,
    `Source: ${o.source || 'Telegram'}`,
    `Note: ${o.note || '-'}`,
    `Missing: ${o.missing.length ? o.missing.join(', ') : 'none'}`,
  ];
  if (statusNote) lines.push('', statusNote);
  lines.push('', 'Reply: CONFIRM to append, or CANCEL. To edit send: field: value');
  return lines.join('\n');
}
