import * as https from 'https';
import { EventEmitter } from 'events';
import { OrderIntakeTelegramService } from './order-intake-telegram.service';

const makeConfig = (values: Record<string, any>) => ({
  get: (k: string) => values[k],
});

type MockReply =
  | { kind: 'http'; status: number; body: any }
  | { kind: 'network_error'; code?: string; message?: string };

function mockHttpsRequest(sequence: MockReply[]) {
  const calls: Array<{ options: any; body: string }> = [];
  const spy = jest.spyOn(https, 'request').mockImplementation(((options: any, cb: any) => {
    const req: any = new EventEmitter();
    let bodyStr = '';
    req.write = (chunk: any) => { bodyStr += chunk.toString(); };
    req.setTimeout = () => req;
    req.destroy = (err?: any) => { if (err) process.nextTick(() => req.emit('error', err)); };
    req.end = () => {
      calls.push({ options, body: bodyStr });
      const next = sequence.length > 1 ? sequence.shift()! : sequence[0];
      process.nextTick(() => {
        if (next.kind === 'network_error') {
          const err: any = new Error(next.message || 'socket hang up');
          err.code = next.code || 'ECONNRESET';
          req.emit('error', err);
          return;
        }
        const res: any = new EventEmitter();
        res.statusCode = next.status;
        cb(res);
        process.nextTick(() => {
          res.emit('data', Buffer.from(JSON.stringify(next.body)));
          res.emit('end');
        });
      });
    };
    return req;
  }) as any);
  return { spy, calls };
}

describe('OrderIntakeTelegramService (isolated IPv4 transport)', () => {
  const token = '9219898675:AAH_dummy_test_token_for_unit_tests_only';
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends messages via https.request with family: 4 (IPv4) to api.telegram.org and cleans quoted token/chatId', async () => {
    const { spy, calls } = mockHttpsRequest([{ kind: 'http', status: 200, body: { ok: true, result: { message_id: 555 } } }]);
    const svc = new OrderIntakeTelegramService(makeConfig({
      ORDER_INTAKE_TELEGRAM_BOT_TOKEN: `  "${token}"  `,
      ORDER_INTAKE_TELEGRAM_CHAT_ID: `'1471986179'`,
      ORDER_INTAKE_ENABLED: 'true',
    }) as any);

    expect(svc.enabled).toBe(true);
    expect(svc.chatId).toBe('1471986179');
    expect(svc.isAllowedChat(1471986179)).toBe(true);
    expect(svc.isAllowedChat(-100123456)).toBe(false);

    const res = await svc.sendMessage(1471986179, 'Hello preview', { reply_markup: { inline_keyboard: [] } });
    expect(res).toEqual({ ok: true, messageId: 555 });
    expect(calls).toHaveLength(1);
    expect(calls[0].options.family).toBe(4);
    expect(calls[0].options.hostname).toBe('api.telegram.org');
    expect(calls[0].options.path).toBe(`/bot${token}/sendMessage`);
    const payload = JSON.parse(calls[0].body);
    expect(payload.chat_id).toBe(1471986179);
    expect(payload.text).toBe('Hello preview');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('returns { ok: false, description } and warns when token missing (without making any HTTP call)', async () => {
    const { spy } = mockHttpsRequest([{ kind: 'http', status: 200, body: { ok: true } }]);
    const svc = new OrderIntakeTelegramService(makeConfig({ ORDER_INTAKE_TELEGRAM_BOT_TOKEN: '  ""  ' }) as any);
    const instWarn = jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    const res = await svc.sendMessage(1471986179, 'test');
    expect(res.ok).toBe(false);
    expect(res.description).toMatch(/token/i);
    expect(spy).not.toHaveBeenCalled();
    expect(instWarn).toHaveBeenCalled();
  });

  it('does not retry on API 4xx (e.g. wrong token 401/404) and logs description without leaking token', async () => {
    const secretToken = '9219898675:AAH_super_secret_value_should_not_appear';
    const { calls } = mockHttpsRequest([{ kind: 'http', status: 401, body: { ok: false, description: 'Unauthorized' } }]);
    const svc = new OrderIntakeTelegramService(makeConfig({ ORDER_INTAKE_TELEGRAM_BOT_TOKEN: secretToken }) as any);
    const instWarn = jest.spyOn((svc as any).logger, 'warn');

    const res = await svc.sendMessage(1471986179, 'hi');
    expect(res.ok).toBe(false);
    expect(res.description).toBe('Unauthorized');
    expect(calls).toHaveLength(1); // no retry on 4xx
    const loggedText = instWarn.mock.calls.map((c) => String(c[0])).join(' ');
    expect(loggedText).toContain('status=401');
    expect(loggedText).toContain('Unauthorized');
    expect(loggedText).not.toContain(secretToken);
  });

  it('retries once on network error then returns ok:false without throwing (no native fetch involved)', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const { calls } = mockHttpsRequest([
      { kind: 'network_error', code: 'ECONNRESET', message: 'read ECONNRESET' },
      { kind: 'network_error', code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' },
    ]);
    const svc = new OrderIntakeTelegramService(makeConfig({ ORDER_INTAKE_TELEGRAM_BOT_TOKEN: token }) as any);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);

    const res = await svc.sendMessage(1471986179, 'hi');
    expect(res.ok).toBe(false);
    expect(res.description).toBeTruthy();
    expect(calls).toHaveLength(2); // 1 initial + 1 retry
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('recovers on second attempt after transient network error', async () => {
    mockHttpsRequest([
      { kind: 'network_error', code: 'ECONNRESET' },
      { kind: 'http', status: 200, body: { ok: true, result: { message_id: 77 } } },
    ]);
    const svc = new OrderIntakeTelegramService(makeConfig({ ORDER_INTAKE_TELEGRAM_BOT_TOKEN: token }) as any);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);

    const res = await svc.sendMessage(1471986179, 'hi');
    expect(res).toEqual({ ok: true, messageId: 77 });
  });

  it('handles callback query and reply markup via IPv4 transport without throwing', async () => {
    const { calls } = mockHttpsRequest([{ kind: 'http', status: 200, body: { ok: true, result: true } }]);
    const svc = new OrderIntakeTelegramService(makeConfig({ ORDER_INTAKE_TELEGRAM_BOT_TOKEN: token }) as any);
    await svc.answerCallbackQuery('cb-1', 'Confirmed');
    await svc.editMessageReplyMarkup(1471986179, 99);
    expect(calls.map((c) => c.options.path)).toEqual([
      `/bot${token}/answerCallbackQuery`,
      `/bot${token}/editMessageReplyMarkup`,
    ]);
    for (const c of calls) expect(c.options.family).toBe(4);
  });
});
