import {
  parseOrderText, normalizePhone, finalizeParsed, mergeParsedOrders,
  detectMultipleOrders, sanitizeCell, isValidBdPhone, normalizePrice, normalizeSource,
} from './order-intake.parser';

describe('order-intake.parser (text-only)', () => {
  it('parses clean template with all fields', () => {
    const p = parseOrderText([
      'Name: Rahim Ahmed',
      'Phone: 01712-345678',
      'Address: House 12, Road 4, Dhanmondi, Dhaka',
      'Product: Vitamin C Serum',
      'Qty: 2',
      'Price: ৳1,450',
      'Source: Meta',
    ].join('\n'));
    expect(p.missing).toEqual([]);
    expect(p.confidence).toBe(1);
    expect(p.name).toBe('Rahim Ahmed');
    expect(p.phone).toBe('+8801712345678');
    expect(p.product).toBe('Vitamin C Serum');
    expect(p.qty).toBe(2);
    expect(p.price).toBe(1450);
    expect(p.source).toBe('Meta');
  });

  it('parses SEYVEN ORDER SUMMARY format deterministically (dash item prices, parenthetical total label)', () => {
    const p = parseOrderText([
      '✨ ORDER SUMMARY — SEYVEN ✨',
      'Hello Anika Rahman,',
      '👤 Customer Details:',
      '• Name: Anika Rahman',
      '• Phone: 01711-000000',
      '• Address: House 12, Road 5, Dhanmondi, Dhaka',
      '🛍️ Ordered Items:',
      '1. CeraVe Foaming Facial Cleanser (236ml) — 1,650 BDT',
      '2. SKIN1004 Madagascar Centella Hyalu-Cica Sun Serum (50ml) — 1,350 BDT',
      '💰 Billing Summary:',
      '• Subtotal: 3,000 BDT',
      '• Delivery Charge: 70 BDT',
      '• Total Payable (Cash on Delivery): 3,070 BDT',
    ].join('\n'));

    expect(p.missing).toEqual([]);
    expect(p.confidence).toBe(1);
    expect(p.name).toBe('Anika Rahman');
    expect(p.phone).toBe('+8801711000000');
    expect(p.address).toBe('House 12, Road 5, Dhanmondi, Dhaka');
    expect(p.price).toBe(3070);
    expect(p.totalPayable).toBe(3070);
    expect(p.subtotal).toBe(3000);
    expect(p.deliveryCharge).toBe(70);
    expect(p.qty).toBe(2);
    expect(p.items).toEqual([
      { name: 'CeraVe Foaming Facial Cleanser (236ml)', qty: 1, price: 1650 },
      { name: 'SKIN1004 Madagascar Centella Hyalu-Cica Sun Serum (50ml)', qty: 1, price: 1350 },
    ]);
    expect(p.product).toBe('CeraVe Foaming Facial Cleanser (236ml), SKIN1004 Madagascar Centella Hyalu-Cica Sun Serum (50ml)');
  });

  it('handles en-dash and currency-only dash item price variants without polluting item name', () => {
    const p = parseOrderText([
      'Name: Tanvir',
      'Phone: 01712345678',
      'Address: Mirpur, Dhaka',
      '1. Skin Care Serum 30ml – 850 TK',
      '2. Gentle Cleanser - BDT 500',
      'Total Payable: 1350',
    ].join('\n'));
    expect(p.items).toEqual([
      { name: 'Skin Care Serum 30ml', qty: 1, price: 850 },
      { name: 'Gentle Cleanser', qty: 1, price: 500 },
    ]);
    expect(p.price).toBe(1350);
    expect(p.missing).toEqual([]);
  });

  it('normalizes every BD phone variant including Bangla digits', () => {
    const variants = ['01712345678', '+8801712345678', '880 1712 345678', '+88 01712-345678', '০১৭১২৩৪৫৬৭৮'];
    for (const v of variants) {
      expect(isValidBdPhone(normalizePhone(v))).toBe(true);
      expect(normalizePhone(v)).toBe('+8801712345678');
    }
  });

  it('flags invalid phone as missing', () => {
    const p = parseOrderText('Name: Karim\nPhone: 12345\nAddress: Mirpur, Dhaka\nProduct: Serum\nPrice: 500');
    expect(p.missing).toContain('phone');
  });

  it('extracts phone and COD from free-form one-liner', () => {
    const p = parseOrderText('sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk');
    expect(p.phone).toBe('+8801812345678');
    expect(p.price).toBe(1200);
    expect(p.qty).toBe(2);
    expect(p.payment).toBe('COD');
    expect(p.source).toBe('Meta');
    expect(p.missing).toEqual(['name', 'address', 'product']);
  });

  it('prefers COD/Total over product price when multiple amounts exist', () => {
    const p = parseOrderText('Name: Karim\nPhone: 01711112222\nAddress: Uttara, Dhaka\nProduct: Cream\nPrice: 800\nDelivery: 70\nTotal: ৳870');
    expect(p.price).toBe(870);
  });

  it('handles price ranges and currency symbols', () => {
    expect(normalizePrice('৳1,500/-')).toBe(1500);
    expect(normalizePrice('1500 → 1200 BDT')).toBe(1200);
    expect(normalizePrice('BDT 850')).toBe(850);
  });

  it('normalizes source aliases', () => {
    expect(normalizeSource('Facebook Page')).toBe('Meta');
    expect(normalizeSource('Messenger Inbox')).toBe('Meta');
    expect(normalizeSource('WhatsApp')).toBe('WhatsApp');
  });

  it('strips forwarded headers and URLs', () => {
    const p = parseOrderText('Forwarded many times\n12:30 PM\nhttps://fb.me/lead/123\nName: Rahim\nPhone: 01712345678\nAddress: Dhanmondi, Dhaka\nProduct: Serum\nPrice: 1000');
    expect(p.missing).toEqual([]);
    expect(p.name).toBe('Rahim');
  });

  it('detects multiple orders in one message', () => {
    expect(detectMultipleOrders('Rahim 01712345678 Dhaka 500\nKarim 01812345678 Dhaka 600').isMultiple).toBe(true);
    expect(detectMultipleOrders('Name: Rahim\nName: Karim\nPhone: 01712345678').isMultiple).toBe(true);
    expect(detectMultipleOrders('Name: Rahim\nPhone: 01712345678').isMultiple).toBe(false);
  });

  it('fills missing fields from AI without overriding trusted template', () => {
    const base = parseOrderText('Name: Rahim\nPhone: 01712345678\nProduct: Serum\nPrice: 1000');
    const merged = mergeParsedOrders(base, { name: 'WRONG', address: 'Mirpur, Dhaka', price: 9999 });
    expect(merged.name).toBe('Rahim');
    expect(merged.price).toBe(1000);
    expect(merged.address).toBe('Mirpur, Dhaka');
    expect(merged.missing).toEqual([]);
  });

  it('sanitizes newlines and formula injection for sheet cells', () => {
    expect(sanitizeCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCell('+CMD')).toBe("'+CMD");
    expect(sanitizeCell('Line1\nLine2\tLine3')).toBe('Line1, Line2, Line3');
    expect(sanitizeCell('@HYPERLINK("x")')).toBe("'@HYPERLINK(\"x\")");
    expect(sanitizeCell('Normal Name')).toBe('Normal Name');
  });

  it('parses real-world Order Summary format dynamically (bullets, items, totals)', () => {
    const p = parseOrderText([
      'Order Summary:',
      '? Order ID: #SYV-2026-1042',
      '? Date: 27 December 2026',
      '',
      'Items Ordered:',
      '1. Simple Kind to Skin Hydrating Light Moisturizer (125 ml) - Qty: 1 | 750',
      '2. SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml) - Qty: 1 | 1650',
      '',
      'Billing Summary:',
      '? Subtotal: 2,400',
      '? Delivery Charge: 120',
      '? Total Payable: 2,520',
      '? Payment Method: Cash on Delivery',
      '',
      'Delivery Details:',
      '? Name: Tanvir Ahmed',
      '? Phone: 01712-345678',
      '? Address: House 14, Road 6, Chashara, Fatullah, Narayanganj',
      '',
      'Estimated Delivery: 2?3 business days.',
    ].join('\n'));
    expect(p.missing).toEqual([]);
    expect(p.name).toBe('Tanvir Ahmed');
    expect(p.phone).toBe('+8801712345678');
    expect(p.address).toContain('Chashara');
    expect(p.items?.length).toBe(2);
    expect(p.qty).toBe(2);
    expect(p.price).toBe(2520);
    expect(p.totalPayable).toBe(2520);
    expect(p.subtotal).toBe(2400);
    expect(p.deliveryCharge).toBe(120);
    expect(p.payment).toBe('COD');
    expect(p.orderId).toContain('SYV-2026-1042');
    expect(p.product).toContain('Simple Kind to Skin Hydrating Light Moisturizer (125 ml)');
    expect(p.product).toContain('SKIN1004 Madagascar Centella Hyalu-Cica Blue Serum (50 ml)');
  });

  it('finalizeParsed recomputes confidence', () => {
    const p = parseOrderText('Name: A\nPhone: 01712345678');
    finalizeParsed(p);
    expect(p.missing).toEqual(['address', 'product', 'price']);
    expect(p.confidence).toBe(0.4);
    expect(p.qty).toBe(1);
    expect(p.source).toBe('Meta');
  });
});
