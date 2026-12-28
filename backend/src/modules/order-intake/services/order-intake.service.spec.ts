import { OrderIntakeService } from './order-intake.service';
import { GeminiExtractError } from './gemini-order-extractor.service';
import { GoogleSheetsService } from './google-sheets.service';

const makeConfig = (values: Record<string, any>) => ({
  get: (k: string) => values[k],
});

describe('OrderIntakeService (text-only)', () => {
  let service: OrderIntakeService;
  let prisma: any;
  let sheets: any;
  let tg: any;
  let gemini: any;
  let draftStore: any[];

  beforeEach(() => {
    draftStore = [];
    prisma = {
      orderIntakeDraft: {
        findUnique: jest.fn(async ({ where }: any) => draftStore.find((d) =>
          d.id === where.id || (where.chatId_messageId && d.chatId === where.chatId_messageId.chatId && d.messageId === where.chatId_messageId.messageId)) || null),
        findFirst: jest.fn(async ({ where }: any) => draftStore.filter((d) => d.chatId === where.chatId).sort((a, b) => b.createdAt - a.createdAt)[0] || null),
        create: jest.fn(async ({ data }: any) => {
          const d = { id: `draft-${draftStore.length + 1}`, createdAt: Date.now(), ...data };
          draftStore.push(d);
          return d;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const d = draftStore.find((x) => x.id === where.id);
          if (d) Object.assign(d, data);
          return d;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const d = draftStore.find((x) => x.id === where.id);
          if (!d) return { count: 0 };
          const ors = where.OR;
          const notIn = where.status?.notIn || (ors ? ['APPENDED','CANCELLED','CONFIRMED'] : []);
          const blocked = notIn.includes(d.status);
          const staleOk = ors ? (d.status === 'CONFIRMED' && d.updatedAt && d.updatedAt < (ors[1]?.updatedAt?.lt?.getTime?.() ?? 0)) : false;
          if (blocked && !staleOk) return { count: 0 };
          Object.assign(d, data);
          return { count: 1 };
        }),
      },
    };
    sheets = {
      appendOrder: jest.fn(async () => 'ORDERS!A2:O2'),
      updateRow: jest.fn(async (range: string) => range),
      voidRow: jest.fn(async (range: string) => range),
    };
    tg = {
      enabled: true,
      chatId: '100',
      isAllowedChat: (c: any) => String(c) === '100',
      sendMessage: jest.fn(async () => ({ ok: true, messageId: 1 })),
      answerCallbackQuery: jest.fn(async () => undefined),
      editMessageReplyMarkup: jest.fn(async () => undefined),
    };
    gemini = { extractFromText: jest.fn(async () => null), extractPatch: jest.fn(async () => null), extractFromImage: jest.fn() };
    service = new OrderIntakeService(prisma, sheets, tg, gemini);
  });

  const msg = (text: string, extra: any = {}) => ({
    update_id: 1,
    message: { chat: { id: 100 }, message_id: 10, from: { id: 7 }, text, ...extra },
  });

  it('ignores photo without text in text-only mode', async () => {
    const res = await service.handleUpdate({ update_id: 2, message: { chat: { id: 100 }, message_id: 11, photo: [{ file_id: 'x' }] } });
    expect(res.ignored).toBe('text_only_media');
    expect(gemini.extractFromImage).not.toHaveBeenCalled();
    expect(tg.sendMessage.mock.calls[0][1]).toContain('Text-only mode');
    expect(draftStore).toHaveLength(0);
  });

  it('parses clean template without calling Gemini and sends Confirm preview', async () => {
    const text = 'Name: Rahim\nPhone: 01712345678\nAddress: Dhanmondi, Dhaka\nProduct: Serum\nQty: 2\nPrice: 1450\nSource: Meta';
    await service.handleUpdate(msg(text));
    expect(gemini.extractFromText).not.toHaveBeenCalled();
    expect(draftStore[0].status).toBe('PARSED');
    expect(draftStore[0].finalJson.phone).toBe('+8801712345678');
    expect(draftStore[0].finalJson.price).toBe(1450);
    expect(tg.sendMessage.mock.calls[0][1]).toContain('Confirm');
  });

  it('uses Gemini for messy text and merges missing fields', async () => {
    gemini.extractFromText.mockResolvedValue({ name: 'Sadia Islam', address: 'Mirpur 10, Dhaka', product: 'Beauty Cream', confidence: 0.95 });
    await service.handleUpdate(msg('sadia islam 01812345678 mirpur 10 dhaka beauty cream 2pcs cod 1200 tk'));
    expect(gemini.extractFromText).toHaveBeenCalled();
    expect(draftStore[0].status).toBe('PARSED');
    expect(draftStore[0].finalJson.name).toBe('Sadia Islam');
    expect(draftStore[0].finalJson.price).toBe(1200);
    expect(draftStore[0].finalJson.phone).toBe('+8801812345678');
  });

  it('falls back to regex parse when Gemini fails and still shows preview', async () => {
    gemini.extractFromText.mockRejectedValue(new GeminiExtractError('gemini_http_429: quota exceeded'));
    await service.handleUpdate(msg('Name: Rahim\nPhone: 01712345678\nProduct: Serum'));
    expect(draftStore[0].status).toBe('NEEDS_REVIEW');
    expect(draftStore[0].errorMessage).toContain('gemini_http_429');
    expect(tg.sendMessage.mock.calls[0][1]).toContain('Order Draft');
  });

  it('blocks multiple orders in one message', async () => {
    await service.handleUpdate(msg('Rahim 01712345678 Dhaka Serum 500\nKarim 01812345678 Dhaka Cream 600'));
    expect(draftStore[0].status).toBe('NEEDS_REVIEW');
    expect(draftStore[0].errorMessage).toContain('MULTIPLE_ORDERS');
    expect(gemini.extractFromText).not.toHaveBeenCalled();
  });

  it('dedupes identical text resent', async () => {
    const text = 'Name: Rahim\nPhone: 01712345678\nAddress: Dhaka\nProduct: Serum\nPrice: 1000';
    await service.handleUpdate(msg(text));
    await service.handleUpdate(msg(text, { message_id: 12 }));
    expect(draftStore).toHaveLength(1);
  });

  it('blocks confirm when required fields missing', async () => {
    await service.handleUpdate(msg('Name: Rahim\nPhone: 01712345678'));
    await service.confirmDraft(draftStore[0].id, '100');
    expect(sheets.appendOrder).not.toHaveBeenCalled();
    expect(draftStore[0].status).toBe('NEEDS_REVIEW');
  });

  it('appends clean draft to sheet and blocks double append', async () => {
    const text = 'Name: Rahim\nPhone: 01712345678\nAddress: Dhanmondi, Dhaka\nProduct: Serum\nPrice: 1450';
    await service.handleUpdate(msg(text));
    const id = draftStore[0].id;
    await service.confirmDraft(id, '100');
    expect(sheets.appendOrder).toHaveBeenCalledTimes(1);
    expect(draftStore[0].status).toBe('APPENDED');
    await service.confirmDraft(id, '100');
    expect(sheets.appendOrder).toHaveBeenCalledTimes(1);
  });

  it('prefers dynamic AI items, summed qty and total payable over regex fallback', async () => {
    gemini.extractFromText.mockResolvedValue({
      name: 'Tanvir Ahmed',
      phone: '+8801712345678',
      address: 'House 14, Road 6, Chashara, Fatullah, Narayanganj',
      product: 'Moisturizer (125 ml), Blue Serum (50 ml)',
      items: [
        { name: 'Moisturizer (125 ml)', qty: 1, price: 750 },
        { name: 'Blue Serum (50 ml)', qty: 2, price: 1650 },
      ],
      qty: 3,
      price: 2400, // AI wrongly gives subtotal
      subtotal: 2400,
      delivery_charge: 120,
      total_payable: 2520,
      payment: 'COD',
      source: 'Meta',
      note: '',
      confidence: 1,
      missing_fields: [],
    });
    await service.handleUpdate(msg('Items Ordered:\n1. Moisturizer (125 ml) - Qty: 1 | 750\n2. Blue Serum (50 ml) - Qty: 2 | 1,650\nSubtotal: 2,400\nDelivery Charge: 120\nTotal Payable: 2,520\nName: Tanvir Ahmed\nPhone: 01712-345678\nAddress: House 14, Road 6, Chashara, Fatullah, Narayanganj'));
    expect(draftStore[0].finalJson.price).toBe(2520); // corrected to total payable
    expect(draftStore[0].finalJson.qty).toBe(3);
    expect(draftStore[0].finalJson.product).toContain('Moisturizer (125 ml)');
    expect(draftStore[0].finalJson.product).toContain('Blue Serum (50 ml) x2');
    expect(draftStore[0].finalJson.items).toHaveLength(2);
  });

  it('blocks concurrent confirms to a single sheet append', async () => {
    const text = 'Name: Rahim\nPhone: 01712345678\nAddress: Dhanmondi, Dhaka\nProduct: Serum\nPrice: 1450';
    await service.handleUpdate(msg(text));
    const id = draftStore[0].id;
    await Promise.all([service.confirmDraft(id, '100'), service.confirmDraft(id, '100'), service.confirmDraft(id, '100')]);
    expect(sheets.appendOrder).toHaveBeenCalledTimes(1);
  });

  it('supports reply-based field edit with audit trail', async () => {
    const text = 'Name: Rahim\nAddress: Dhanmondi, Dhaka\nProduct: Serum\nPrice: 1450';
    await service.handleUpdate(msg(text));
    await service.handleUpdate(msg('Phone: 01712345678', { reply_to_message: { message_id: 10 } }));
    expect(draftStore[0].status).toBe('PARSED');
    expect(draftStore[0].finalJson.phone).toBe('+8801712345678');
    expect(draftStore[0].rawText).toContain('[edit ');
    expect(draftStore[0].finalJson.note).toContain('edited:');
  });

  it('reply edit overrides Qty and Price on multi-item order before sheet append', async () => {
    const text = 'Items Ordered:\n1. Moisturizer (125 ml) - Qty: 1 | 750\n2. Blue Serum (50 ml) - Qty: 1 | 1650\nSubtotal: 2,400\nDelivery Charge: 120\nTotal Payable: 2,520\nName: Tanvir Ahmed\nPhone: 01712-345678\nAddress: House 14, Road 6, Chashara, Narayanganj';
    await service.handleUpdate(msg(text));
    expect(draftStore[0].finalJson.price).toBe(2520);
    expect(draftStore[0].finalJson.qty).toBe(2);

    await service.handleUpdate(msg('Qty: 3', { message_id: 11, reply_to_message: { message_id: 10 } }));
    expect(draftStore[0].finalJson.qty).toBe(3);
    expect(draftStore[0].finalJson.qtyOverride).toBe(true);

    await service.handleUpdate(msg('Price: 2600', { message_id: 12, reply_to_message: { message_id: 10 } }));
    expect(draftStore[0].finalJson.price).toBe(2600);
    expect(draftStore[0].finalJson.totalPayable).toBe(2600);
    expect(draftStore[0].finalJson.qty).toBe(3);

    await service.confirmDraft(draftStore[0].id, '100');
    expect(sheets.appendOrder).toHaveBeenCalledTimes(1);
    const appended = sheets.appendOrder.mock.calls[0][0];
    expect(appended.qty).toBe(3);
    expect(appended.price).toBe(2600);
  });

  it('reply edit updates delivery charge and recalculates total payable', async () => {
    const text = 'Items Ordered:\n1. Moisturizer - Qty: 1 | 750\n2. Blue Serum - Qty: 1 | 1650\nSubtotal: 2,400\nDelivery Charge: 120\nTotal Payable: 2,520\nName: Tanvir Ahmed\nPhone: 01712-345678\nAddress: Chashara, Narayanganj';
    await service.handleUpdate(msg(text));
    expect(draftStore[0].finalJson.deliveryCharge).toBe(120);

    await service.handleUpdate(msg('Delivery: 80', { message_id: 11, reply_to_message: { message_id: 10 } }));
    expect(draftStore[0].finalJson.deliveryCharge).toBe(80);
    expect(draftStore[0].finalJson.price).toBe(2480);
    expect(draftStore[0].finalJson.totalPayable).toBe(2480);
    expect(draftStore[0].finalJson.note).toContain('auto-recalculated');
    expect(draftStore[0].finalJson.note).toContain('Delivery: 80');
    expect(draftStore[0].finalJson.note).not.toContain('Delivery: 120');

    await service.handleUpdate(msg('Order ID: #SYV-2026-9999', { message_id: 12, reply_to_message: { message_id: 10 } }));
    expect(draftStore[0].finalJson.orderId).toBe('#SYV-2026-9999');
  });

  it('Edit button supports dynamic AI patch for items/product/qty', async () => {
    const text = 'Name: Tanvir\nPhone: 01712345678\nAddress: Narayanganj\nProduct: Serum\nQty: 1\nPrice: 1000';
    await service.handleUpdate(msg(text));
    const draftId = draftStore[0].id;
    await service.handleUpdate({ callback_query: { id: 'cb1', data: `edit:${draftId}`, message: { chat: { id: 100 }, message_id: 11 } } });
    expect(tg.sendMessage.mock.calls[1][1]).toContain('Edit mode');

    gemini.extractPatch.mockResolvedValue({
      set: {
        items: [{ name: 'Serum', qty: 2, price: null }, { name: 'Moisturizer', qty: 1, price: null }],
        product: 'Serum x2, Moisturizer',
      },
    });
    await service.handleUpdate(msg('Serum 2 ta ar Moisturizer 1 ta koro', { message_id: 12 }));
    expect(gemini.extractPatch).toHaveBeenCalledWith('Serum 2 ta ar Moisturizer 1 ta koro');
    expect(draftStore[0].finalJson.items).toHaveLength(2);
    expect(draftStore[0].finalJson.qty).toBe(3);
    expect(draftStore[0].finalJson.product).toBe('Serum x2, Moisturizer');
    expect(draftStore[0].finalJson.price).toBe(1000);
    expect(tg.sendMessage.mock.calls[2][1]).toContain('Draft updated.');
  });

  it('post-append Edit Sheet updates existing row and recalculates total', async () => {
    const text = 'Name: Tanvir\nPhone: 01712345678\nAddress: Narayanganj\nProduct: Serum\nQty: 1\nSubtotal: 2400\nDelivery Charge: 120\nTotal Payable: 2520\nOrder ID: #SYV-2026-1042';
    await service.handleUpdate(msg(text));
    await service.confirmDraft(draftStore[0].id, '100');
    expect(draftStore[0].status).toBe('APPENDED');
    expect(draftStore[0].sheetRowHash).toBe('ORDERS!A2:O2');

    await service.handleUpdate({ callback_query: { id: 'cb1', data: `edit:${draftStore[0].id}`, message: { chat: { id: 100 }, message_id: 11 } } });
    expect(tg.sendMessage.mock.calls[2][1]).toContain('Edit mode (Sheet row update)');

    await service.handleUpdate(msg('Delivery: 80', { message_id: 12 }));
    expect(sheets.updateRow).toHaveBeenCalledTimes(1);
    expect(sheets.updateRow.mock.calls[0][0]).toBe('ORDERS!A2:O2');
    expect(sheets.updateRow.mock.calls[0][1].deliveryCharge).toBe(80);
    expect(sheets.updateRow.mock.calls[0][1].price).toBe(2480);
    expect(draftStore[0].status).toBe('APPENDED');
    expect(draftStore[0].finalJson.price).toBe(2480);
    expect(tg.sendMessage.mock.calls[3][1]).toContain('Sheet row ORDERS!A2:O2 updated');
    expect(tg.sendMessage.mock.calls[3][2].reply_markup.inline_keyboard[0][0].text).toBe('✏️ Edit Sheet');
  });

  it('post-append Void marks row VOID and blocks duplicate append after void', async () => {
    const text = 'Name: Tanvir\nPhone: 01712345678\nAddress: Narayanganj\nProduct: Serum\nPrice: 1000\nOrder ID: #SYV-2026-1042';
    await service.handleUpdate(msg(text));
    const draftId = draftStore[0].id;
    await service.confirmDraft(draftId, '100');
    await service.handleUpdate({ callback_query: { id: 'cb1', data: `void:${draftId}`, message: { chat: { id: 100 }, message_id: 11 } } });
    expect(sheets.voidRow).toHaveBeenCalledWith('ORDERS!A2:O2', 'operator void from Telegram');
    expect(draftStore[0].status).toBe('CANCELLED');
    expect(draftStore[0].errorMessage).toContain('VOIDED');
  });

  it('blocks duplicate Order ID append without writing a second row', async () => {
    sheets.appendOrder.mockResolvedValue({ duplicate: true, ref: 'ORDERS!A2:O2', reason: 'Already appended for #SYV-2026-1042 (ORDERS!A2:O2). Notun row add kori ni.' });
    const text = 'Name: Tanvir\nPhone: 01712345678\nAddress: Narayanganj\nProduct: Serum\nPrice: 1000\nOrder ID: #SYV-2026-1042';
    await service.handleUpdate(msg(text));
    await service.confirmDraft(draftStore[0].id, '100');
    expect(draftStore[0].status).toBe('CANCELLED');
    expect(tg.sendMessage.mock.calls[1][1]).toContain('Already appended for #SYV-2026-1042');
  });

  it('/retry re-extracts from saved rawText', async () => {
    gemini.extractFromText.mockResolvedValue({ address: 'Mirpur, Dhaka' });
    await service.handleUpdate(msg('Name: Rahim\nPhone: 01712345678\nProduct: Serum\nPrice: 1000'));
    gemini.extractFromText.mockClear();
    await service.handleUpdate(msg('/retry', { message_id: 12 }));
    expect(gemini.extractFromText).toHaveBeenCalledTimes(1);
    expect(draftStore[0].status).toBe('PARSED');
  });

  it('dynamic action registry generates state-based keyboard/help and blocks stale callbacks', async () => {
    await service.handleUpdate(msg('Name: Rahim\nPhone: 01712345678\nAddress: Dhaka\nProduct: Serum\nQty: 1\nPrice: 1000'));
    const draftId = draftStore[0].id;
    await service.handleUpdate(msg('/help', { message_id: 12 }));
    const draftHelp = tg.sendMessage.mock.calls[1][1];
    expect(draftHelp).toContain('✅ Confirm');
    expect(draftHelp).toContain('✏️ Edit:');
    expect(draftHelp).toContain('❌ Cancel');
    expect(draftHelp).not.toContain('⛔ Void');

    await service.handleUpdate({ callback_query: { id: 'cb-stale', data: `void:${draftId}`, message: { chat: { id: 100 }, message_id: 13 } } });
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith('cb-stale', 'Action not available for this status');
    expect(sheets.voidRow).not.toHaveBeenCalled();

    await service.confirmDraft(draftId, '100');
    await service.handleUpdate(msg('/help', { message_id: 14 }));
    const appendedHelp = tg.sendMessage.mock.calls[tg.sendMessage.mock.calls.length - 1][1];
    expect(appendedHelp).toContain('✏️ Edit Sheet:');
    expect(appendedHelp).toContain('⛔ Void:');
    expect(appendedHelp).not.toContain('✅ Confirm:');

    await service.handleUpdate({ callback_query: { id: 'cb-stale2', data: `confirm:${draftId}`, message: { chat: { id: 100 }, message_id: 15 } } });
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith('cb-stale2', 'Action not available for this status');
    expect(sheets.appendOrder).toHaveBeenCalledTimes(1);
  });
});

describe('GoogleSheetsService cell sanitization', () => {
  it('guards formula injection and preserves +phone as sheet text', async () => {
    const config = makeConfig({
      ORDER_INTAKE_GOOGLE_SHEET_ID: 'sheet1',
      ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.com', private_key: 'key' }),
    });
    const sheets = new GoogleSheetsService(config as any);
    jest.spyOn(sheets as any, 'getAccessToken').mockResolvedValue('token');
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ updates: { updatedRange: 'ORDERS!A2:O2' } }),
    } as any);
    await sheets.appendOrder({
      name: '=CMD|"/c calc"!A0',
      phone: '+8801712345678',
      address: 'Line1\nLine2',
      product: 'Serum',
      qty: 2,
      price: 1450,
      source: 'Meta',
      note: '@SUM(1)',
      orderId: '#SYV-2026-1042',
      deliveryCharge: 120,
      subtotal: 2400,
      totalPayable: 2520,
      rawText: 'raw',
      missing: [],
      confidence: 1,
    }, { messageId: '10', chatId: '-100123', status: 'CONFIRMED', confidence: 1 });
    const postCall = fetchMock.mock.calls.find((c: any) => String(c?.[1]?.method || '').toUpperCase() === 'POST' && String(c?.[0] || '').includes(':append'));
    const body = JSON.parse(String((postCall?.[1] as any)?.body));
    const row = body.values[0];
    expect(row[4]).toBe("'=CMD|\"/c calc\"!A0");
    expect(row[5]).toBe("'+8801712345678");
    expect(row[6]).toBe('Line1, Line2');
    expect(row[3]).toBe('-100123');
    expect(row[11]).toContain("'@SUM(1)");
    expect(row[11]).toContain('Order ID: #SYV-2026-1042');
    expect(row[11]).toContain('Delivery: 120');
    expect(row[11]).toContain('Subtotal: 2400');
    expect(row[11]).toContain('Total Payable: 2520');
    fetchMock.mockRestore();
  });

  it('detects duplicate Order ID on existing non-void row and skips append', async () => {
    const config = makeConfig({
      ORDER_INTAKE_GOOGLE_SHEET_ID: 'sheet1',
      ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.com', private_key: 'key' }),
    });
    const sheets = new GoogleSheetsService(config as any);
    jest.spyOn(sheets as any, 'getAccessToken').mockResolvedValue('token');
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ values: [
        ['Timestamp', 'Source'],
        ['2026-12-28T05:00:00Z', 'Meta', '43', '100', 'Tanvir', "'+8801712345678", 'Narayanganj', 'Serum', 1, 2520, 'COD', 'Order ID: #SYV-2026-1042 | Delivery: 120 | Subtotal: 2400 | Total Payable: 2520', 1, 'CONFIRMED', 'raw'],
      ] }),
    } as any);
    const res = await sheets.appendOrder({
      name: 'Tanvir', phone: '+8801712345678', address: 'Narayanganj', product: 'Serum',
      qty: 1, price: 2520, source: 'Meta', orderId: '#SYV-2026-1042',
      deliveryCharge: 120, subtotal: 2400, totalPayable: 2520, missing: [], confidence: 1,
    }, { messageId: '46', chatId: '100', status: 'CONFIRMED', confidence: 1 });
    expect(res).toEqual({ duplicate: true, ref: 'ORDERS!A2:O2', reason: 'Already appended for #SYV-2026-1042 (ORDERS!A2:O2). Notun row add kori ni.' });
    expect(fetchMock.mock.calls.some((c: any) => String(c?.[0] || '').includes(':append'))).toBe(false);
    fetchMock.mockRestore();
  });

  it('updates a specific row preserving identity columns and verifies read-back; voidRow marks VOID', async () => {
    const config = makeConfig({
      ORDER_INTAKE_GOOGLE_SHEET_ID: 'sheet1',
      ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.com', private_key: 'key' }),
    });
    const sheets = new GoogleSheetsService(config as any);
    jest.spyOn(sheets as any, 'getAccessToken').mockResolvedValue('token');
    let storedRow: any[] = ['2026-12-28T05:00:00Z', 'Meta', '46', '100', 'Tanvir', "'+8801712345678", 'Narayanganj', 'Serum', 2, 2520, 'COD', 'Order ID: #SYV-2026-1042 | Delivery: 120 | Subtotal: 2400 | Total Payable: 2520', 1, 'CONFIRMED', 'raw'];
    let lastPut: any[] = [];
    const okJson = (data: any) => ({ ok: true, json: async () => data });
    const headerRow = ['Timestamp', 'Source', 'Message ID', 'Chat ID', 'Name', 'Phone', 'Address', 'Product', 'Qty', 'Price', 'Payment', 'Note', 'Confidence', 'Status', 'Raw Text'];
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation((async (url: any, init: any) => {
      const method = String(init?.method || 'GET').toUpperCase();
      if (method === 'PUT') {
        lastPut = JSON.parse(String(init.body)).values[0];
        storedRow = [...lastPut];
        return okJson({ updatedRange: 'ORDERS!A2:O2' });
      }
      if (/A2:O2$/i.test(decodeURIComponent(String(url)))) return okJson({ values: [storedRow] });
      return okJson({ values: [headerRow, storedRow] });
    }) as any);

    const ref = await sheets.updateRow('ORDERS!A2:O2', {
      name: 'Tanvir', phone: '+8801712345678', address: 'Narayanganj', product: 'Serum',
      qty: 2, price: 2480, subtotal: 2400, deliveryCharge: 80, totalPayable: 2480,
      source: 'Meta', payment: 'COD', orderId: '#SYV-2026-1042', rawText: 'raw', missing: [], confidence: 1,
    }, { status: 'CONFIRMED', confidence: 1 });
    expect(ref).toBe('ORDERS!A2:O2');
    expect(lastPut[0]).toBe('2026-12-28T05:00:00Z');
    expect(lastPut[2]).toBe('46');
    expect(lastPut[3]).toBe('100');
    expect(lastPut[5]).toBe("'+8801712345678");
    expect(lastPut[9]).toBe(2480);
    expect(lastPut[11]).toContain('Delivery: 80');
    expect(lastPut[11]).not.toContain('Delivery: 120');
    expect(lastPut[13]).toBe('CONFIRMED');

    const voidRef = await sheets.voidRow('ORDERS!A2:O2', 'test void');
    expect(voidRef).toBe('ORDERS!A2:O2');
    expect(storedRow[13]).toBe('VOID');
    expect(storedRow[11]).toContain('VOID: test void');
    fetchMock.mockRestore();
  });

  it('maps columns dynamically by header name (reordered + optional breakdown columns)', async () => {
    const config = makeConfig({
      ORDER_INTAKE_GOOGLE_SHEET_ID: 'sheet1',
      ORDER_INTAKE_GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.com', private_key: 'key' }),
      ORDER_INTAKE_SHEET_COLUMN_MAP: JSON.stringify({ 'customer phone': 'phone' }),
    });
    const sheets = new GoogleSheetsService(config as any);
    jest.spyOn(sheets as any, 'getAccessToken').mockResolvedValue('token');
    const headerRow = ['Order ID', 'Timestamp', 'Name', 'Customer Phone', 'Address', 'Product', 'Qty',
      'Subtotal', 'Delivery Charge', 'Total Payable', 'Price', 'Payment', 'Source', 'Note',
      'Confidence', 'Status', 'Raw Text', 'Edit Count', 'Last Edited At', 'Message ID', 'Chat ID'];
    let storedRow: any[] = [];
    let lastPut: any[] = [];
    const okJson = (data: any) => ({ ok: true, json: async () => data });
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation((async (url: any, init: any) => {
      const u = decodeURIComponent(String(url));
      const method = String(init?.method || 'GET').toUpperCase();
      if (method === 'PUT') {
        lastPut = JSON.parse(String(init.body)).values[0];
        storedRow = [...lastPut];
        return okJson({ updatedRange: 'ORDERS!A2:U2' });
      }
      if (String(init?.method || '').toUpperCase() === 'POST') {
        storedRow = JSON.parse(String(init.body)).values[0];
        return okJson({ updates: { updatedRange: 'ORDERS!A2:U2' } });
      }
      if (/A2:U2$/i.test(u)) return okJson({ values: [storedRow] });
      return okJson({ values: storedRow.length ? [headerRow, storedRow] : [headerRow] });
    }) as any);

    const order: any = {
      name: 'Tanvir', phone: '+8801712345678', address: 'Narayanganj', product: 'Serum',
      qty: 2, price: 2480, subtotal: 2400, deliveryCharge: 80, totalPayable: 2480,
      payment: 'COD', source: 'Meta', orderId: '#SYV-2026-1042', rawText: 'raw',
      missing: [], confidence: 1,
    };
    const ref = await sheets.appendOrder(order, { messageId: '46', chatId: '100', status: 'CONFIRMED', confidence: 1 });
    expect(ref).toBe('ORDERS!A2:U2');
    expect(storedRow[0]).toBe('#SYV-2026-1042');
    expect(storedRow[3]).toBe("'+8801712345678");
    expect(storedRow[7]).toBe(2400);
    expect(storedRow[8]).toBe(80);
    expect(storedRow[9]).toBe(2480);
    expect(storedRow[10]).toBe(2480);
    expect(storedRow[13]).toContain('Order ID: #SYV-2026-1042');
    expect(storedRow[13]).toContain('Delivery: 80');
    expect(storedRow[19]).toBe('46');
    expect(storedRow[20]).toBe('100');

    const originalTimestamp = storedRow[1];
    const updatedRef = await sheets.updateRow('ORDERS!A2:U2', { ...order, deliveryCharge: 60, price: 2460, totalPayable: 2460 }, {
      status: 'CONFIRMED', confidence: 1, editCount: 2, lastEditedAt: '2026-12-28T06:00:00Z',
    });
    expect(updatedRef).toBe('ORDERS!A2:U2');
    expect(lastPut[1]).toBe(originalTimestamp); // timestamp preserved by header name
    expect(lastPut[8]).toBe(60);
    expect(lastPut[10]).toBe(2460);
    expect(lastPut[17]).toBe(2);
    expect(lastPut[18]).toBe('2026-12-28T06:00:00Z');
    expect(lastPut[13]).toContain('Delivery: 60');

    await sheets.voidRow('ORDERS!A2:U2', 'dynamic header void');
    expect(storedRow[15]).toBe('VOID');
    expect(storedRow[13]).toContain('VOID: dynamic header void');
    fetchMock.mockRestore();
  });
});
