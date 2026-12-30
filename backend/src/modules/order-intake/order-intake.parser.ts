export interface OrderLineItem {
  name: string;
  qty?: number;
  price?: number;
}

export interface ParsedOrder {
  name?: string;
  phone?: string;
  address?: string;
  product?: string;
  items?: OrderLineItem[];
  qty?: number;
  price?: number;
  subtotal?: number;
  deliveryCharge?: number;
  totalPayable?: number;
  orderId?: string;
  payment?: string;
  source?: string;
  note?: string;
  rawText?: string;
  qtyOverride?: boolean;
  missing: string[];
  confidence: number;
}

const FIELD_ALIASES: Record<string, string[]> = {
  name: ['name', 'full name', 'customer', 'customer name', 'client', 'recipient', 'recipient name', 'buyer', 'order name', 'customer full name'],
  phone: ['phone', 'phone number', 'mobile', 'mobile number', 'number', 'contact', 'contact no', 'contact number', 'mob', 'tel', 'whatsapp', 'phone no'],
  address: ['address', 'addr', 'location', 'delivery address', 'shipping address', 'customer address', 'full address', 'street', 'area', 'thana', 'district', 'delivery location'],
  product: ['product', 'item', 'items', 'product name', 'order item', 'order items', 'sku', 'order', 'product details', 'item name'],
  payment: ['payment', 'payment method', 'method', 'pay', 'payment type', 'payment mode'],
  source: ['source', 'page', 'platform', 'channel', 'from', 'lead source'],
  note: ['note', 'notes', 'comment', 'comments', 'instruction', 'instructions', 'remark', 'district/zone', 'zone', 'landmark', 'delivery note', 'delivery instruction'],
  orderId: ['order id', 'order no', 'order number', 'order#', 'order ref', 'reference', 'ref'],
};

const COLLECTABLE_PRICE_KEYS = ['total payable', 'payable amount', 'cod payable', 'total cod', 'cod amount', 'cod total', 'grand total', 'net payable', 'total bill', 'amount to collect', 'collectable', 'collect amount', 'total amount', 'total price', 'total'];
const SUBTOTAL_KEYS = ['subtotal', 'sub total', 'product total', 'items total', 'item total'];
const DELIVERY_CHARGE_KEYS = ['delivery charge', 'delivery fee', 'shipping charge', 'shipping fee', 'delivery cost', 'shipping cost', 'courier charge', 'delivery'];
const QTY_KEYS = ['qty', 'quantity', 'pcs', 'pieces', 'unit', 'units'];
const GENERIC_PRICE_KEYS = ['price', 'amount', 'bill', 'payable', 'cod'];

const BN_DIGITS: Record<string, string> = {'\u09E6':'0','\u09E7':'1','\u09E8':'2','\u09E9':'3','\u09EA':'4','\u09EB':'5','\u09EC':'6','\u09ED':'7','\u09EE':'8','\u09EF':'9'};

export function toEnglishDigits(input?: string): string {
  return (input || '').replace(/[\u09E6-\u09EF]/g, (d) => BN_DIGITS[d] ?? d);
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
    const s = toEnglishDigits(String(v)).replace(/(bdt|tk|taka|\u09F3|\/|\-|to|~|\u2013|\u2014)/gi, ' ');
  const nums = s.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!nums?.length) return undefined;
  // for a single labeled value, prefer the last number (handles "1500/-") but keep sensible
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
  if (/(cash on delivery|cashs*on|\bcod\b|cod$)/.test(s)) return 'COD';
  if (/(pre ?paid|advance|bkash|nagad|rocket|card|bank|paid)/.test(s)) return clean(v).slice(0, 60);
  return clean(v).slice(0, 60);
}

export function sanitizeCell(v: unknown, maxLen = 500): string {
  const s = toEnglishDigits(typeof v === 'string' || typeof v === 'number' ? String(v) : '')
    .replace(/[\r\n\t]+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  const safe = /^[=+\-@]/.test(s) ? "'" + s : s;
  return safe.slice(0, maxLen);
}

const NOISE_LINE = /^(forwarded(\s+many\s+times)?|new (lead|order|message)|reply to this|click here|https?:\/\/|www\.|@|\d{1,2}:\d{2}(\s*(am|pm))?$|\d{1,2}\/\d{1,2}\/\d{2,4}$|message|sent|delivered|read\s*\d{1,2}:\d{2})/i;

function stripNoise(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !NOISE_LINE.test(l))
    .join('\n');
}

function stripBullet(line: string): string {
  return line
    .replace(/^[\s\u2022\u00B7\u25CF\u25AA\u25E6*\u2012-\u2015?]+/, '')
    .replace(/^\d{1,3}[.)\-:]\s+/, '')
    .trim();
}

function normalizeKey(raw: string): string {
  return clean(raw).toLowerCase().replace(/[._#]/g, ' ').replace(/\s+/g, ' ').trim();
}

const CANONICAL_KEYS: Record<string, string> = {
  name: 'name', phone: 'phone', address: 'address', product: 'product', items: 'items',
  qty: 'qty', price: 'price', totalpayable: 'price',
  subtotal: 'subtotal', deliverycharge: 'deliveryCharge', orderid: 'orderId',
  payment: 'payment', source: 'source', note: 'note',
};

export function canonicalFieldKey(raw: string): string {
  const compact = String(raw || '').toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/[\s_-]/g, '');
  if (CANONICAL_KEYS[compact]) return CANONICAL_KEYS[compact];
  if (CANONICAL_KEYS[raw]) return CANONICAL_KEYS[raw];
  const key = normalizeKey(raw).replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (CANONICAL_KEYS[key]) return CANONICAL_KEYS[key];
  if (['items', 'item', 'product list', 'item list'].includes(key)) return 'items';
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.includes(key)) return field;
  }
  if (SUBTOTAL_KEYS.includes(key)) return 'subtotal';
  if (DELIVERY_CHARGE_KEYS.includes(key)) return 'deliveryCharge';
  if (COLLECTABLE_PRICE_KEYS.includes(key) || GENERIC_PRICE_KEYS.includes(key)) return 'price';
  if (QTY_KEYS.includes(key)) return 'qty';
  return key;
}

function isLabeledLine(line: string): { key: string; value: string } | null {
  const m = line.match(/^([^\d:=]{2,50})\s*[:\-]\s*(.+)$/);
  if (!m) return null;
  const key = normalizeKey(m[1]);
  const value = clean(m[2]);
  if (!key || !value) return null;
  return { key, value };
}

function extractMoney(text: string): number | undefined {
  return normalizePrice(text);
}

function parseItemLine(line: string): OrderLineItem | null {
  // numbered/bulleted product line: "1. Product Name ? Qty: 1 | ?750" / "1) ... - Qty: 2 | 750"
  const m = line.match(/^\s*(?:\d{1,3}[.)\-:]|[?\u2022\u00B7\u25CF\u25AA\u25E6*\u2012-\u2015])\s+(.+)$/);
  if (!m) return null;
  let body = clean(m[1]);
  if (!body) return null;
  // skip if this is actually a labeled field like "? Name: ..." (dynamic label:value, not a product)
  if (/^[A-Za-z][A-Za-z \/#()._-]{1,40}:\s+\S/.test(body)) return null;

  let qty: number | undefined;
  const qtyMatch = body.match(/\b(?:qty|quantity|pcs|pieces?|units?)\s*[:x\-]?\s*(\d{1,4})\b/i)
    || body.match(/\bx\s*(\d{1,4})\b/i)
    || body.match(/\b(\d{1,4})\s*(?:pcs|pieces?|units?)\b/i);
  if (qtyMatch) qty = Number(qtyMatch[1]) || undefined;

  let price: number | undefined;
  let nameSource = body;
  // prefer price after | or at end like "| ?750" / "- 750"
  const pipePrice = body.match(/\|\s*[^\d\s-]{0,3}\s*([\d,]+(?:\.\d+)?)\s*$/i) || body.match(/\|\s*([\d,]+(?:\.\d+)?)\s*$/i);
  if (pipePrice) price = normalizePrice(pipePrice[1]);

  // SEYVEN summary item line: "Product Name (236ml) — 1,650 BDT" / "- 1,650 TK" / "– 750"
  if (!price) {
    const dashPrice = body.match(/\s+[—–]\s+([\d,]+(?:\.\d+)?)\s*(?:bdt|tk|taka|\u09F3)?\s*$/i)
      || body.match(/\s+-\s+([\d,]+(?:\.\d+)?)\s*(?:bdt|tk|taka|\u09F3)\s*$/i)
      || body.match(/\s+-\s+(?:bdt|tk|taka|\u09F3)\s*([\d,]+(?:\.\d+)?)\s*$/i);
    if (dashPrice) {
      price = normalizePrice(dashPrice[1]);
      nameSource = body.slice(0, dashPrice.index ?? body.length);
    }
  }

  if (!price) {
    const tailMoney = body.match(/(?:bdt|tk|taka|\u09F3|\$)\s*([\d,]+(?:\.\d+)?)\s*$/i);
    if (tailMoney) price = normalizePrice(tailMoney[1]);
  }

  // clean name: remove qty/price fragments
  let name = nameSource
    .replace(/\|\s*[^\d\s-]{0,3}\s*[\d,]+(?:\.\d+)?\s*$/i, '')
    .replace(/\|\s*[\d,]+(?:\.\d+)?\s*$/i, '')
    .replace(/\b(?:qty|quantity|pcs|pieces?|units?)\s*[:x\-]?\s*\d{1,4}\b/ig, '')
    .replace(/\bx\s*\d{1,4}\b/ig, '')
    .replace(/\b\d{1,4}\s*(?:pcs|pieces?|units?)\b/ig, '')
    .replace(/[\s|,:;\-\u2012\u2013\u2014\u2015]+$/g, '')
    .replace(/^[\s|,:;\-\u2012\u2013\u2014\u2015]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!name || name.length < 2) return null;
  // avoid swallowing section headers
  if (/^(items? ordered|billing summary|delivery details|order summary|customer details)$/i.test(name)) return null;
  return { name, qty: qty && qty > 0 ? qty : 1, price };
}

export function detectMultipleOrders(text?: string): { isMultiple: boolean; phoneCount: number } {
  const s = toEnglishDigits(text || '');
  const phones = new Set<string>();
  for (const m of s.matchAll(/(?:\+?88)?01[3-9]\d{8}/g)) {
    const p = normalizePhone(m[0]);
    if (p && isValidBdPhone(p)) phones.add(p);
  }
  const nameLines = (stripNoise(s).split(/\n/).map(stripBullet).filter((l) => /^(?:full\s+)?name\s*:/i.test(l)) || []).length;
  return { isMultiple: phones.size >= 2 || nameLines >= 2, phoneCount: phones.size };
}

export function parseOrderText(text?: string): ParsedOrder {
  const raw = toEnglishDigits(text || '').replace(/\r/g, '');
  const out: ParsedOrder = { missing: [], confidence: 0, rawText: raw };
  const cleanedLines = stripNoise(raw).split('\n').map((l) => l.trim()).filter(Boolean);

  const items: OrderLineItem[] = [];
  let bestCollectable = 0;
  let bestCollectablePriority = -1;
  let subtotal: number | undefined;
  let deliveryCharge: number | undefined;
  const qtyValues: number[] = [];

  for (const rawLine of cleanedLines) {
    const line = stripBullet(rawLine);
    if (!line) continue;

    // item lines (numbered/bulleted in original)
    const item = parseItemLine(rawLine);
    if (item) {
      // de-dupe accidental repeats
      if (!items.some((i) => i.name.toLowerCase() === item.name.toLowerCase() && i.qty === item.qty && i.price === item.price)) {
        items.push(item);
      }
    }

    const lv = isLabeledLine(line) || isLabeledLine(rawLine);
    if (!lv) continue;
    const { key: rawKey, value } = lv;
    const key = rawKey.replace(/\s*\([^)]*\)\s*$/, '').trim() || rawKey;
    if (/^https?:\/\//i.test(value)) continue;

    // map known aliases dynamically
    let matchedField: string | null = null;
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (aliases.includes(key)) { matchedField = field; break; }
    }
    if (matchedField) {
      if (matchedField === 'orderId') out.orderId = out.orderId || sanitizeCell(value, 80);
      else if (matchedField === 'name') {
        const v = value.replace(/(?:\+?88)?01[3-9]\d{8}.*$/, '').trim() || value;
        out.name = out.name || v;
      } else if (matchedField === 'note') {
        (out as any).note = (out as any).note ? `${(out as any).note} | ${value}` : value;
      } else if (!(out as any)[matchedField]) {
        (out as any)[matchedField] = value;
      }
    }

    // qty
    if (QTY_KEYS.includes(key)) {
      const n = Number(value.replace(/[^\d.]/g, ''));
      if (n > 0) qtyValues.push(n);
    }

    // money classification
    const money = extractMoney(value);
    if (money !== undefined) {
      if (SUBTOTAL_KEYS.includes(key)) {
        subtotal = money; // never treat as collectable
      } else if (DELIVERY_CHARGE_KEYS.includes(key)) {
        deliveryCharge = money;
      } else if (COLLECTABLE_PRICE_KEYS.includes(key)) {
        // priority: explicit total payable/cod amount highest
        const p =
          /total payable|cod payable|amount to collect|collect/.test(key) ? 5 :
          /grand total|net payable|cod amount|cod total|total cod/.test(key) ? 4 :
          /^total$|total amount|total price|total bill/.test(key) ? 3 :
          /payable|cod/.test(key) ? 2 : 1;
        if (p >= bestCollectablePriority) { bestCollectable = money; bestCollectablePriority = p; }
      } else if (GENERIC_PRICE_KEYS.includes(key)) {
        const p = 1;
        if (p >= bestCollectablePriority) { bestCollectable = money; bestCollectablePriority = p; }
      }
    }

    // qty embedded in product line label
    if (!out.qty && ['product', 'item', 'items', 'product name', 'order item', 'order items'].includes(key)) {
      const q = value.match(/\bx\s*(\d{1,3})\b/i) || value.match(/\b(\d{1,3})\s*(?:pcs|pieces?|x)\b/i);
      if (q) out.qty = Number(q[1]) || out.qty;
    }
    if (['cod', 'cash on delivery'].includes(key) && !out.payment) out.payment = 'COD';
  }

  // assign derived values
  if (subtotal !== undefined) out.subtotal = subtotal;
  if (deliveryCharge !== undefined) out.deliveryCharge = deliveryCharge;
  if (bestCollectable > 0) { out.price = bestCollectable; out.totalPayable = bestCollectable; }

  // items -> product/qty
  if (items.length > 0) {
    out.items = items;
    if (!out.product) {
      out.product = items.map((i) => {
        const q = Number(i.qty) || 1;
        return q > 1 ? `${i.name} x${q}` : i.name;
      }).join(', ');
    }
    const sumQty = items.reduce((sum, i) => sum + (Number(i.qty) > 0 ? Number(i.qty) : 1), 0);
    if (sumQty > 0) out.qty = sumQty;
  } else if (qtyValues.length > 0) {
    out.qty = qtyValues.length > 1 ? qtyValues.reduce((a, b) => a + b, 0) : qtyValues[qtyValues.length - 1];
  }

  const searchable = stripNoise(raw);
  if (!out.phone) {
    const pm = searchable.match(/(?:\+?88)?01[3-9]\d{8}/);
    if (pm) out.phone = normalizePhone(pm[0]);
  }
  if (!out.price) {
    const labeledTotal = searchable.match(/(?:total\s*payable|cod\s*amount|grand\s*total|net\s*payable|amount\s*to\s*collect|payable\s*amount)(?:\s*\([^)]*\))?\s*[:\-]?\s*(?:bdt|tk|taka|\u09F3)?\s*([\d,]+(?:\.\d+)?)/i);
    if (labeledTotal) { out.price = normalizePrice(labeledTotal[1]); out.totalPayable = out.price; }
  }
  if (!out.price) {
    const pm = searchable.match(/(?:\bcod\b|grand\s*total|\btotal\s*(?:amount|bill)?\b|net\s*payable|payable|price|amount)\s*[:\-]?\s*(?:bdt|tk|taka|\u09F3)?\s*([\d,]+(?:\.\d+)?)/i);
    if (pm) out.price = normalizePrice(pm[1]);
  }
  // last resort: only when no labeled money at all; avoid grabbing subtotal by preferring "total payable" already handled
  if (!out.price && !/total\s*payable|subtotal|delivery\s*charge/i.test(searchable)) {
    const cm = searchable.match(/(?:bdt|tk|taka|\u09F3)\s*([\d,]+(?:\.\d+)?)/i);
    if (cm) out.price = normalizePrice(cm[1]);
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

  // attach useful metadata without hardcoding format
  const metaNotes: string[] = [];
  if (out.orderId) metaNotes.push(`Order ID: ${out.orderId}`);
  if (out.deliveryCharge !== undefined) metaNotes.push(`Delivery: ${out.deliveryCharge}`);
  if (out.subtotal !== undefined && out.totalPayable !== undefined && out.subtotal !== out.totalPayable) metaNotes.push(`Subtotal: ${out.subtotal}`);
  if (metaNotes.length) {
    const existing = out.note || '';
    const missingMeta = metaNotes.filter((m) => !existing.toLowerCase().includes(m.toLowerCase().split(':')[0]));
    if (missingMeta.length) out.note = [existing, ...missingMeta].filter(Boolean).join(' | ');
  }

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
  if (out.subtotal !== undefined) out.subtotal = normalizePrice(out.subtotal);
  if (out.deliveryCharge !== undefined) out.deliveryCharge = normalizePrice(out.deliveryCharge);
  if (out.totalPayable !== undefined) out.totalPayable = normalizePrice(out.totalPayable);
  if (out.source) out.source = normalizeSource(out.source);
  if (out.payment) out.payment = normalizePayment(out.payment);
  // if we have items, keep qty consistent unless operator explicitly overrode total qty
  if (Array.isArray(out.items) && out.items.length > 0 && !out.qtyOverride) {
    const sum = out.items.reduce((s, i) => s + (Number(i.qty) > 0 ? Number(i.qty) : 1), 0);
    if (sum > 0) out.qty = sum;
  }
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
  (['name', 'phone', 'address', 'product', 'qty', 'price', 'payment', 'source', 'note', 'orderId', 'subtotal', 'deliveryCharge', 'totalPayable'] as const).forEach(take as any);
  if (!merged.items && (ai as any)?.items?.length) merged.items = (ai as any).items;
  if (merged.phone) merged.phone = normalizePhone(String(merged.phone));
  if (merged.qty !== undefined) merged.qty = Number(merged.qty) || 1;
  if (merged.price !== undefined) merged.price = normalizePrice(merged.price);
  finalizeParsed(merged);
  if (primary.missing.length > 0 && (ai as any)?.confidence !== undefined) {
    const aiConf = Math.max(0, Math.min(1, Number((ai as any).confidence) || 0));
    merged.confidence = Number(Math.min(merged.confidence, aiConf || merged.confidence).toFixed(2));
  }
  return merged;
}

export function formatOrderPreview(o: ParsedOrder, statusNote?: string): string {
  const lines: string[] = ['Order Draft'];
  if (o.orderId) lines.push(`Order ID: ${o.orderId}`);
  lines.push(`Name: ${o.name || '-'}`);
  lines.push(`Phone: ${o.phone || '-'}`);
  lines.push(`Address: ${o.address || '-'}`);
  if (Array.isArray(o.items) && o.items.length > 0) {
    lines.push('Items:');
    for (const it of o.items) {
      const q = Number(it.qty) > 0 ? Number(it.qty) : 1;
      const p = Number(it.price) > 0 ? ` = ${it.price} BDT` : '';
      lines.push(`- ${it.name} x${q}${p}`);
    }
  }
  lines.push(`Product: ${o.product || '-'}`);
  lines.push(`Qty (total units): ${o.qty ?? '-'}`);
  if (o.subtotal !== undefined) lines.push(`Subtotal: ${o.subtotal}`);
  if (o.deliveryCharge !== undefined) lines.push(`Delivery: ${o.deliveryCharge}`);
  lines.push(`Price (Total Payable / Collect): ${o.price ?? '-'}`);
  lines.push(`Payment: ${o.payment || 'COD'}`);
  lines.push(`Source: ${o.source || 'Meta'}`);
  lines.push(`Note: ${o.note || '-'}`);
  lines.push(`Missing: ${o.missing.length ? o.missing.join(', ') : 'none'}`);
  if (statusNote) lines.push('', statusNote);
  lines.push('', 'CONFIRM bole save korun, CANCEL bole bad din. Edit korle Edit button chapun ba Reply diye likho (Price: 2600 / Qty: 3 / Address: ...).');
  return lines.join('\n');
}
