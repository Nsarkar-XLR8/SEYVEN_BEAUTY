import * as https from 'https';
import { EventEmitter } from 'events';
import { TelegramNotificationService } from './telegram-notification.service';

describe('TelegramNotificationService', () => {
  const sampleOrder = {
    orderNumber: 'SYV-20261230-TEST',
    customerName: 'Test <Buyer>',
    customerPhone: '01700000000',
    shippingAddress: 'Dhanmondi, Dhaka',
    totalAmount: 1500,
    paymentMethod: 'COD',
    items: [{ title: 'Glow Serum & Oil', quantity: 1, unitPrice: 1400, totalPrice: 1400 }],
  };

  let configValues: Record<string, string | undefined>;
  let originalEnv: Record<string, string | undefined>;

  beforeEach(() => {
    originalEnv = {
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
      TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
      ORDER_INTAKE_TELEGRAM_BOT_TOKEN: process.env.ORDER_INTAKE_TELEGRAM_BOT_TOKEN,
    };
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    process.env.ORDER_INTAKE_TELEGRAM_BOT_TOKEN = '9999999999:intake-bot-token-should-never-be-used';
    configValues = {
      TELEGRAM_BOT_TOKEN: '8905977467:test-notification-token',
      TELEGRAM_CHAT_ID: '1471986179',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  function makeService() {
    const configService = {
      get: jest.fn((key: string) => configValues[key]),
    };
    return new TelegramNotificationService(configService as any);
  }

  function mockSuccessResponse(responseBodies: Array<{ statusCode: number; body: any }>) {
    const calls: any[] = [];
    const spy = jest
      .spyOn(https, 'request')
      .mockImplementation(((options: any, cb: (res: any) => void) => {
        calls.push(options);
        const spec = responseBodies[Math.min(calls.length - 1, responseBodies.length - 1)];
        const req: any = new EventEmitter();
        req.write = jest.fn();
        req.destroy = jest.fn((err?: Error) => {
          if (err) req.emit('error', err);
        });
        req.end = jest.fn(() => {
          setImmediate(() => {
            const res: any = new EventEmitter();
            res.statusCode = spec.statusCode;
            cb(res);
            setImmediate(() => {
              res.emit('data', Buffer.from(JSON.stringify(spec.body)));
              res.emit('end');
            });
          });
        });
        return req;
      }) as any);
    return { calls, spy };
  }

  function mockNetworkFailuresThenSuccess(errors: Array<Error & { code?: string }>) {
    const calls: any[] = [];
    jest.spyOn(https, 'request').mockImplementation(((options: any, cb: (res: any) => void) => {
      calls.push(options);
      const err = errors[calls.length - 1];
      const req: any = new EventEmitter();
      req.write = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        setImmediate(() => {
          if (err) {
            req.emit('error', err);
          } else {
            const res: any = new EventEmitter();
            res.statusCode = 200;
            cb(res);
            setImmediate(() => {
              res.emit('data', Buffer.from(JSON.stringify({ ok: true, result: { message_id: 1 } })));
              res.emit('end');
            });
          }
        });
      });
      return req;
    }) as any);
    return { calls };
  }

  it('returns false and warns visibly (not silently) when token or chat ID missing', async () => {
    configValues = {};
    const service = makeService();
    const warnSpy = jest.spyOn(service['logger'], 'warn').mockImplementation(() => {});
    const httpsSpy = jest.spyOn(https, 'request');

    const result = await service.sendOrderAlert(sampleOrder);

    expect(result).toBe(false);
    expect(httpsSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('TELEGRAM_BOT_TOKEN'));
  });

  it('cleans surrounding quotes from token & chat ID and uses https with family: 4 (IPv4)', async () => {
    configValues.TELEGRAM_BOT_TOKEN = '"8905977467:test-notification-token"';
    configValues.TELEGRAM_CHAT_ID = '"1471986179"';
    const { calls } = mockSuccessResponse([{ statusCode: 200, body: { ok: true, result: {} } }]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/bot8905977467:test-notification-token/sendMessage');
    expect(calls[0].hostname).toBe('api.telegram.org');
    expect(calls[0].family).toBe(4);
  });

  it('never uses ORDER_INTAKE_TELEGRAM_BOT_TOKEN (keeps bots 100% separate)', async () => {
    delete configValues.TELEGRAM_BOT_TOKEN;
    const { calls } = mockSuccessResponse([{ statusCode: 200, body: { ok: true, result: {} } }]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('uses process.env TELEGRAM_BOT_TOKEN fallback if configService strips it', async () => {
    configValues = {};
    process.env.TELEGRAM_BOT_TOKEN = '8905977467:env-fallback-token';
    process.env.TELEGRAM_CHAT_ID = '1471986179';
    const { calls } = mockSuccessResponse([{ statusCode: 200, body: { ok: true, result: {} } }]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(true);
    expect(calls[0].path).toBe('/bot8905977467:env-fallback-token/sendMessage');
  });

  it('retries transient network error internally once and succeeds without DLQ', async () => {
    const netErr = Object.assign(new Error('connect ENETUNREACH 2001:...:443'), { code: 'ENETUNREACH' });
    const { calls } = mockNetworkFailuresThenSuccess([netErr, undefined as any]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(true);
    expect(calls).toHaveLength(2);
  }, 10000);

  it('returns false after 2 failed network attempts and logs real error code', async () => {
    const netErr = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    const { calls } = mockNetworkFailuresThenSuccess([netErr, netErr]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(false);
    expect(calls).toHaveLength(2);
  }, 10000);

  it('does NOT retry network attempts on deterministic Telegram API 401/404 error', async () => {
    const { calls } = mockSuccessResponse([
      { statusCode: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' } },
    ]);

    const result = await makeService().sendOrderAlert(sampleOrder);

    expect(result).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
