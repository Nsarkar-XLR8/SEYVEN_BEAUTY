import { GeminiOrderExtractorService, GeminiExtractError } from './gemini-order-extractor.service';

const makeConfig = (values: Record<string, any>) => ({ get: (k: string) => values[k] });

describe('GeminiOrderExtractorService', () => {
  let fetchMock: jest.SpyInstance;

  afterEach(() => fetchMock?.mockRestore());

  it('returns parsed JSON from Gemini text response', async () => {
    const config = makeConfig({ ORDER_INTAKE_GEMINI_API_KEY: 'k', ORDER_INTAKE_GEMINI_MODEL: 'gemini-2.5-flash-lite' });
    const svc = new GeminiOrderExtractorService(config as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```json\n{"name":"Rahim","phone":"+8801712345678","price":1450}\n```' }] } }],
      }),
    } as any);
    const res = await svc.extractFromText('Rahim 01712345678 1450');
    expect(res?.name).toBe('Rahim');
    expect(res?.price).toBe(1450);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(body.contents[0].parts[0].text).toContain('Return ONLY a single valid JSON object');
  });

  it('extracts JSON block when Gemini adds extra prose', async () => {
    const svc = new GeminiOrderExtractorService(makeConfig({ ORDER_INTAKE_GEMINI_API_KEY: 'k' }) as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Here is result: {"name":"Karim","price":500} thanks' }] } }] }),
    } as any);
    expect((await svc.extractFromText('Karim 500'))?.name).toBe('Karim');
  });

  it('throws detailed structured error on HTTP failure', async () => {
    const svc = new GeminiOrderExtractorService(makeConfig({ ORDER_INTAKE_GEMINI_API_KEY: 'k' }) as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'Quota exceeded' } }),
    } as any);
    await expect(svc.extractFromText('Rahim')).rejects.toThrow(GeminiExtractError);
    await expect(svc.extractFromText('Rahim')).rejects.toThrow('gemini_http_429: Quota exceeded');
  });

  it('throws on empty output with finishReason', async () => {
    const svc = new GeminiOrderExtractorService(makeConfig({ ORDER_INTAKE_GEMINI_API_KEY: 'k' }) as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [] } }] }),
    } as any);
    await expect(svc.extractFromText('Rahim')).rejects.toThrow('gemini_empty_output: MAX_TOKENS');
  });

  it('throws on malformed JSON output', async () => {
    const svc = new GeminiOrderExtractorService(makeConfig({ ORDER_INTAKE_GEMINI_API_KEY: 'k' }) as any);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'not json at all' }] } }] }),
    } as any);
    await expect(svc.extractFromText('Rahim')).rejects.toThrow('gemini_json_parse_failed');
  });
});
