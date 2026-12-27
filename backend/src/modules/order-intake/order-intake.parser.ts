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
  phone: ['phone', 'mobile', 'number', 'contact', 'phone number'],
  address: ['address', 'addr', 'location', 'delivery address', 'shipping address', 'customer address'],
  product: ['product', 'item', 'items', 'product name', 'order item', 'order items'],
  payment: ['payment', 'payment method', 'method'],
  source: ['source', 'page', 'platform'],
  note: ['note', 'notes', 'comment', 'district/zone', 'district', 'zone', 'area'],
};

function clean(v?: string) { return (v || '').replace(/\s+/g, ' ').trim(); }

export function normalizePhone(input?: string): string | undefined {
  const raw = clean(input).replace(/[\s\-().]/g, '');
  if (!raw) return undefined;
  let p = raw;
  if (p.startsWith('+88')) p = p.slice(1);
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
    const m = line.match(/^([A-Za-z _\/-]{2,40})\s*[:\-]\s*(.+)$/);
    if (!m) continue;
    const key = clean(m[1]).toLowerCase();
    const value = clean(m[2]);
    if (!value) continue;
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (aliases.includes(key)) {
        if (field === 'note' && (out as any)[field]) (out as any)[field] = `${(out as any)[field]} | ${value}`;
        else (out as any)[field] = value;
      }
    }
    if (['qty', 'quantity'].includes(key)) out.qty = Number(value.replace(/[^\d.]/g, '')) || undefined;
    if (['price', 'amount', 'total', 'total price', 'cod amount', 'cod', 'grand total', 'total amount', 'payable', 'bill'].includes(key)) {
      const n = Number(value.replace(/[^\d.]/g, ''));
      if (Number.isFinite(n) && n > 0) out.price = n;
    }
    if (!out.qty) {
      const q = value.match(/\bx\s*(\d{1,3})\b/i) || value.match(/\b(\d{1,3})\s*x\b/i);
      if (q && ['product', 'item', 'items', 'product name', 'order item', 'order items'].includes(key)) out.qty = Number(q[1]) || out.qty;
    }
  }

  // Fallback: pick COD amount/price from free-form text
  if (!out.price) {
    const m = raw.match(/(?:cod amount|cod|total(?: amount)?|grand total|payable|price)\s*[:\-]?\s*(?:bdt|tk|৳)?\s*([\d,]+(?:\.\d+)?)/i);
    if (m) {
      const n = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0) out.price = n;
    }
  }

  if (out.phone) out.phone = normalizePhone(out.phone);
  if (!out.qty) out.qty = 1;
  if (!out.source) out.source = 'Meta';
  finalizeParsed(out);
  return out;
}

export function finalizeParsed(out: ParsedOrder) {
  const required = ['name', 'phone', 'address', 'product', 'price'] as const;
  out.missing = [];
  for (const k of required) {
    const v = (out as any)[k];
    if (v === undefined || v === null || String(v).trim() === '' || (k === 'price' && !(Number(v) > 0))) out.missing.push(k);
  }
  const found = required.length - out.missing.length;
  out.confidence = Number((found / required.length).toFixed(2));
  if (!out.qty || Number(out.qty) <= 0) out.qty = 1;
  if (out.price !== undefined) out.price = Number(out.price);
  return out;
}

export function mergeParsedOrders(primary: ParsedOrder, ai?: Partial<ParsedOrder> | null): ParsedOrder {
  const merged: ParsedOrder = { ...primary, missing: [], confidence: 0, rawText: primary.rawText || '' };
  const take = (key: keyof ParsedOrder) => {
    const pv = (primary as any)[key];
    const av = ai ? (ai as any)[key] : undefined;
    const hasP = pv !== undefined && pv !== null && String(pv).trim() !== '' && !(key==='price' && !(Number(pv)>0));
    const hasA = av !== undefined && av !== null && String(av).trim() !== '' && !(key==='price' && !(Number(av)>0));
    if (!hasP && hasA) (merged as any)[key] = av;
  };
  (['name','phone','address','product','qty','price','payment','source','note'] as const).forEach(take);
  if (merged.phone) merged.phone = normalizePhone(String(merged.phone));
  if (merged.qty !== undefined) merged.qty = Number(merged.qty) || 1;
  if (merged.price !== undefined) {
    const n = Number(String(merged.price).replace(/[^\d.]/g, ''));
    merged.price = Number.isFinite(n) && n > 0 ? n : undefined;
  }
  finalizeParsed(merged);
  if (primary.missing.length > 0 && ai?.confidence !== undefined) {
    const aiConf = Math.max(0, Math.min(1, Number(ai.confidence) || 0));
    merged.confidence = Number(Math.min(merged.confidence, aiConf || merged.confidence).toFixed(2));
  }
  return merged;
}

export function formatOrderPreview(o: ParsedOrder, statusNote?: string): string {
  const lines = [
    'Order Draft',
    `Name: ${o.name || '-'}`,
    `Phone: ${o.phone || '-'}`,
    `Address: ${o.address || '-'}`,
    `Product: ${o.product || '-'}`,
    `Qty: ${o.qty ?? '-'}`,
    `Price: ${o.price ?? '-'}`,
    `Source: ${o.source || 'Meta'}`,
    `Note: ${o.note || '-'}`,
    `Missing: ${o.missing.length ? o.missing.join(', ') : 'none'}`,
  ];
  if (statusNote) lines.push('', statusNote);
  lines.push('', 'CONFIRM bole save korun, CANCEL bole bad din. Edit: Phone: 01... / Address: ...');
  return lines.join('\n');
}
