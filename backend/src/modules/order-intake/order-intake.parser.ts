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
  name: ['name', 'full name', 'customer', 'customer name', 'client', 'recipient', 'recipient name', 'buyer', 'order name', 'নাম'],
  phone: ['phone', 'phone number', 'mobile', 'mobile number', 'number', 'contact', 'contact no', 'contact number', 'mob', 'tel', 'whatsapp', ' ফোন', 'মোবাইল'],
  address: ['address', 'addr', 'location', 'delivery address', 'shipping address', 'customer address', 'full address', 'street', 'area', 'thana', 'district', 'ঠিকানা'],
  product: ['product', 'item', 'items', 'product name', 'order item', 'order items', 'sku', 'ORDER', 'প্রোডাক্ট'],
  payment: ['payment', 'payment method', 'method', 'pay', 'payment type'],
  source: ['source', 'page', 'platform', 'channel', 'from', 'lead source'],
  note: ['note', 'notes', 'comment', 'comments', 'instruction', 'instructions', 'remark', 'district/zone', 'zone', 'landmark'],
};

const PRICE_KEYS = [
  'price', 'amount', 'total', 'total price', 'total amount', 'grand total',
  'cod amount', 'cod', 'payable', 'net payable', 'bill', 'total bill', 'cod total',
];
const HIGH_PRIORITY_PRICE_KEYS = ['cod amount', 'cod total', 'cod', 'total', 'total amount', 'grand total', 'payable', 'net payable', 'total bill'];
const QTY_KEYS = ['qty', 'quantity', 'pcs', 'pieces', 'unit'];

const BN_DIGITS: Record<string, string> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

export function toEnglishDigits(input?: string): string {
  return (input || '').replace(/[০-৯]/g, (d) => BN_DIGITS[d] ?? d);
}

export function clean(v?: string): string {
  return toEnglishDigits(v || '').replace(/\s+/g, ' ').trim();
}

export function isValidBdPhone(input?: string): boolean {
  const p = normalizePhone(input) || '';
  return /^\+8801[3-9]\d{8}$/.test(p);
}

export function normalizePhone(input?: string): string | undefined {
  const raw = clean(input).replace(/[\s\-().]/g, '');
  if (!raw) return undefined;
  let p = raw;
  if (p.startsWith('+88')) p = p.slice(1);
  if (/^01[3-9]\d{8}$/.test(p)) p = '88' + p;
  if (/^8801[3-9]\d{8}$/.test(p)) return '+' + p;
  if (/^01[3-9]\d{8}$/.test(raw)) return '+880' + raw.slice(1);
  const digits = raw.replace(/\D/g, '');
  if (/^8801[3-9]\d{8}$/.test(digits)) return '+' + digits;
  if (/^01[3-9]\d{8}$/.test(digits)) return '+880' + digits.slice(1);
  return clean(input);
}

export function normalizePrice(v?: string | number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const s = toEnglishDigits(String(v)).replace(/(bdt|tk|taka|৳|\/|-|to|~|→)/gi, ' ');
  const nums = s.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!nums?.length) return undefined;
  const n = Number(nums[nums.length - 1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function normalizeSource(v?: string): string | undefined {
  const s = clean(v).toLowerCase();
  if (!s) return undefined;
  if (/(meta|face ?book|fb|page|messenger|inbox|ads?)/.test(s)) return 'Meta';
  if (/(whats ?app|wa)/.test(s)) return 'WhatsApp';
  if (/telegram|tg/.test(s)) return 'Telegram';
  if (/website|web|shop|store/.test(s)) return 'Website';
  return clean(v).slice(0, 60);
}

export function normalizePayment(v?: string): string | undefined {
  const s = clean(v).toLowerCase();
  if (!s) return undefined;
  if (/(cash on delivery|^cod\b|cod$)/.test(s)) return 'COD';
  if (/(pre ?paid|advance|bkash|nagad|card|bank)/.test(s)) return clean(v).slice(0, 60);
  return clean(v).slice(0, 60);
}

export function sanitizeCell(v: unknown, maxLen = 500): string {
  const s = toEnglishDigits(typeof v === 'string' || typeof v === 'number' ? String(v) : '')
    .replace(/[\r\n\t]+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return safe.slice(0, maxLen);
}

const NOISE_LINE = /^(forwarded|new (lead|order|message)|reply to this|click here|https?:\/\/|www\.|@|\d{1,2}:\d{2}\s*(am|pm)?$|\d{1,2}\/\d{1,2}\/\d{2,4}$|message|sent|delivered|read\s*\d{1,2}:\d{2})/i;

function stripNoise(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !NOISE_LINE.test(l))
    .join('\n');
}

export function detectMultipleOrders(text?: string): { isMultiple: boolean; phoneCount: number } {
  const s = toEnglishDigits(text || '');
  const phones = new Set<string>();
  for (const m of s.matchAll(/(?:\+?88)?01[3-9]\d{8}/g)) {
    const p = normalizePhone(m[0]);
    if (p && isValidBdPhone(p)) phones.add(p);
  }
  const nameLines = (stripNoise(s).match(/^(?:full\s+)?name\s*:/gim) || []).length;
  return { isMultiple: phones.size >= 2 || nameLines >= 2, phoneCount: phones.size };
}

export function parseOrderText(text?: string): ParsedOrder {
  const raw = toEnglishDigits(text || '').replace(/\r/g, '');
  const out: ParsedOrder = { missing: [], confidence: 0, rawText: raw };
  let bestPrice = 0;
  let bestPricePriority = -1;

  for (const line of stripNoise(raw).split('\n')) {
    const m = line.match(/^([^\d:=]{2,40})\s*[:\-]\s*(.+)$/);
    if (!m) continue;
    const key = clean(m[1]).toLowerCase().replace(/[._]/g, ' ').trim();
    const value = clean(m[2]);
    if (!value || /^https?:\/\//i.test(value)) continue;

    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (aliases.includes(key)) {
        let v = value;
        if (field === 'name') v = value.replace(/(?:\+?88)?01[3-9]\d{8}.*$/, '').trim() || value;
        if (field === 'note' && (out as any)[field]) (out as any)[field] = `${(out as any)[field]} | ${v}`;
        else (out as any)[field] = v;
      }
    }

    if (QTY_KEYS.includes(key)) {
      out.qty = Number(value.replace(/[^\d.]/g, '')) || undefined;
    }
    if (PRICE_KEYS.includes(key)) {
      const n = normalizePrice(value);
      const priority = HIGH_PRIORITY_PRICE_KEYS.includes(key) ? 2 : 1;
      if (n && priority >= bestPricePriority) {
        bestPrice = n;
        bestPricePriority = priority;
      }
    }
    if (!out.qty && ['product', 'item', 'items', 'product name', 'order item', 'order items'].includes(key)) {
      const q = value.match(/\bx\s*(\d{1,3})\b/i) || value.match(/\b(\d{1,3})\s*(?:pcs|pieces?|x)\b/i);
      if (q) out.qty = Number(q[1]) || out.qty;
    }
    if (['cod', 'cash on delivery'].includes(key) && !out.payment) out.payment = 'COD';
  }

  if (bestPrice > 0) out.price = bestPrice;

  const searchable = stripNoise(raw);
  if (!out.phone) {
    const pm = searchable.match(/(?:\+?88)?01[3-9]\d{8}/);
    if (pm) out.phone = normalizePhone(pm[0]);
  }
  if (!out.price) {
    const pm = searchable.match(/(?:cod\s*amount|cod\s*total|cod|grand\s*total|total\s*(?:amount|bill|payable)?|net\s*payable|payable|price|amount)\s*[:\-]?\s*(?:bdt|tk|taka|৳)?\s*([\d,]+(?:\.\d+)?)/i);
    if (pm) out.price = normalizePrice(pm[1]);
    if (!out.price) {
      const cm = searchable.match(/(?:bdt|tk|taka|৳)\s*([\d,]+(?:\.\d+)?)/i);
      if (cm) out.price = normalizePrice(cm[1]);
    }
  }
  if (!out.qty) {
    const qm = searchable.match(/\b(\d{1,3})\s*(?:pcs|pieces?)\b/i) || searchable.match(/\bx\s*(\d{1,3})\b/i);
    if (qm) out.qty = Number(qm[1]) || undefined;
  }
  if (!out.payment && /\bcod\b|cash\s*on\s*delivery/i.test(searchable)) out.payment = 'COD';
  if (out.source) out.source = normalizeSource(out.source);
  if (!out.source) out.source = 'Meta';
  if (out.phone) out.phone = normalizePhone(out.phone);
  if (!out.qty) out.qty = 1;
  finalizeParsed(out);
  return out;
}

export function finalizeParsed(out: ParsedOrder) {
  const required = ['name', 'phone', 'address', 'product', 'price'] as const;
  out.missing = [];
  for (const k of required) {
    const v = (out as any)[k];
    if (k === 'phone') {
      if (!isValidBdPhone(v)) out.missing.push('phone');
      continue;
    }
    if (v === undefined || v === null || String(v).trim() === '' || (k === 'price' && !(Number(v) > 0))) out.missing.push(k);
  }
  const found = required.length - out.missing.length;
  out.confidence = Number((found / required.length).toFixed(2));
  if (!out.qty || Number(out.qty) <= 0) out.qty = 1;
  if (out.price !== undefined) out.price = normalizePrice(out.price);
  if (out.source) out.source = normalizeSource(out.source);
  if (out.payment) out.payment = normalizePayment(out.payment);
  return out;
}

export function mergeParsedOrders(primary: ParsedOrder, ai?: Partial<ParsedOrder> | null): ParsedOrder {
  const merged: ParsedOrder = { ...primary, missing: [], confidence: 0, rawText: primary.rawText || '' };
  const take = (key: keyof ParsedOrder) => {
    const pv = (primary as any)[key];
    const av = ai ? (ai as any)[key] : undefined;
    const hasP = pv !== undefined && pv !== null && String(pv).trim() !== '' && !(key === 'price' && !(Number(pv) > 0)) && !(key === 'phone' && !isValidBdPhone(String(pv)));
    const hasA = av !== undefined && av !== null && String(av).trim() !== '' && !(key === 'price' && !(Number(av) > 0)) && !(key === 'phone' && !isValidBdPhone(String(av)));
    if (!hasP && hasA) (merged as any)[key] = av;
  };
  (['name', 'phone', 'address', 'product', 'qty', 'price', 'payment', 'source', 'note'] as const).forEach(take);
  if (merged.phone) merged.phone = normalizePhone(String(merged.phone));
  if (merged.qty !== undefined) merged.qty = Number(merged.qty) || 1;
  if (merged.price !== undefined) merged.price = normalizePrice(merged.price);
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
