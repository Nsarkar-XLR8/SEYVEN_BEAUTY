import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';
import { URL } from 'url';

/**
 * Isolated Telegram transport for the Automation Bot (order-intake) ONLY.
 * Uses Node's https.request over IPv4 (family: 4) instead of native fetch/undici,
 * which was intermittently failing with "TypeError: fetch failed" on Render.
 * Never imports from or touches the notification bot module.
 */
@Injectable()
export class OrderIntakeTelegramService {
  private readonly logger = new Logger(OrderIntakeTelegramService.name);
  private readonly apiTimeoutMs = 12000;
  private readonly fileDownloadTimeoutMs = 30000;
  private readonly maxNetworkAttempts = 2; // initial try + 1 retry on network error only
  private readonly retryDelayMs = 500;

  constructor(private readonly config: ConfigService) {}

  private cleanEnvValue(v?: string | null): string {
    let s = String(v ?? '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  private get token(): string {
    const raw = this.config.get<string>('ORDER_INTAKE_TELEGRAM_BOT_TOKEN') || process.env.ORDER_INTAKE_TELEGRAM_BOT_TOKEN || '';
    return this.cleanEnvValue(raw).replace(/\s+/g, '');
  }

  get chatId(): string {
    const raw = this.config.get<string>('ORDER_INTAKE_TELEGRAM_CHAT_ID') || process.env.ORDER_INTAKE_TELEGRAM_CHAT_ID || '';
    return this.cleanEnvValue(raw);
  }

  get webhookSecret(): string {
    return this.cleanEnvValue(this.config.get<string>('ORDER_INTAKE_TELEGRAM_WEBHOOK_SECRET') || process.env.ORDER_INTAKE_TELEGRAM_WEBHOOK_SECRET);
  }

  get enabled(): boolean {
    const v = this.config.get<boolean | string>('ORDER_INTAKE_ENABLED') ?? process.env.ORDER_INTAKE_ENABLED;
    return v === true || v === 'true' || (v as any) === 1;
  }

  isAllowedChat(chatId?: string | number) {
    const allowed = this.chatId.trim();
    if (!allowed) return false;
    return String(chatId) === String(allowed);
  }

  /** Numeric bot id prefix (before ':') is safe to log; full token is NEVER logged. */
  private get botIdLabel(): string {
    const t = this.token;
    if (!t) return 'unconfigured';
    const parts = t.split(':');
    return parts.length > 1 ? `${parts[0]}:configured` : 'invalid-format';
  }

  private maskChatId(id?: string | number): string {
    const s = String(id ?? '').trim();
    if (!s) return 'empty';
    return s.length <= 3 ? '***' : `${s.slice(0, 2)}***${s.slice(-2)}`;
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Low-level IPv4 JSON POST. Never throws; returns structured outcome. */
  private rawPostJson(urlStr: string, payload: any, timeoutMs: number): Promise<{ status: number; ok: boolean; data?: any; networkError?: boolean; errorText?: string }> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val: { status: number; ok: boolean; data?: any; networkError?: boolean; errorText?: string }) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      try {
        const url = new URL(urlStr);
        const body = Buffer.from(JSON.stringify(payload), 'utf8');
        const req = https.request(
          {
            hostname: url.hostname,
            port: 443,
            path: url.pathname + url.search,
            method: 'POST',
            family: 4,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': body.length,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            const maxBytes = 2 * 1024 * 1024;
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size <= maxBytes) chunks.push(chunk);
            });
            res.on('end', () => {
              const status = res.statusCode || 0;
              const raw = Buffer.concat(chunks).toString('utf8');
              try {
                const data = JSON.parse(raw);
                finish({ status, ok: status >= 200 && status < 300, data });
              } catch {
                finish({ status, ok: status >= 200 && status < 300, errorText: raw.slice(0, 200) });
              }
            });
            res.on('error', (err: any) => {
              finish({ status: 0, ok: false, networkError: true, errorText: `${err?.code || 'RES_ERR'}: ${err?.message || err}` });
            });
          },
        );

        req.setTimeout(timeoutMs, () => {
          const err: any = new Error(`ETIMEDOUT after ${timeoutMs}ms`);
          err.code = 'ETIMEDOUT';
          req.destroy(err);
        });

        req.on('error', (err: any) => {
          finish({ status: 0, ok: false, networkError: true, errorText: `${err?.code || 'REQ_ERR'}: ${err?.message || err}` });
        });

        req.write(body);
        req.end();
      } catch (e: any) {
        finish({ status: 0, ok: false, networkError: true, errorText: `${e?.code || 'SETUP_ERR'}: ${e?.message || e}` });
      }
    });
  }

  private rawGetBuffer(urlStr: string, timeoutMs: number): Promise<{ status: number; ok: boolean; buffer?: Buffer; networkError?: boolean; errorText?: string }> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val: { status: number; ok: boolean; buffer?: Buffer; networkError?: boolean; errorText?: string }) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      try {
        const url = new URL(urlStr);
        const req = https.request(
          { hostname: url.hostname, port: 443, path: url.pathname, method: 'GET', family: 4 },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            const maxBytes = 20 * 1024 * 1024;
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > maxBytes) {
                req.destroy(new Error('File exceeds 20MB limit'));
                return;
              }
              chunks.push(chunk);
            });
            res.on('end', () => {
              const status = res.statusCode || 0;
              finish({ status, ok: status >= 200 && status < 300, buffer: Buffer.concat(chunks) });
            });
            res.on('error', (err: any) => {
              finish({ status: 0, ok: false, networkError: true, errorText: `${err?.code || 'RES_ERR'}: ${err?.message || err}` });
            });
          },
        );
        req.setTimeout(timeoutMs, () => {
          const err: any = new Error(`ETIMEDOUT after ${timeoutMs}ms`);
          err.code = 'ETIMEDOUT';
          req.destroy(err);
        });
        req.on('error', (err: any) => {
          finish({ status: 0, ok: false, networkError: true, errorText: `${err?.code || 'REQ_ERR'}: ${err?.message || err}` });
        });
        req.end();
      } catch (e: any) {
        finish({ status: 0, ok: false, networkError: true, errorText: `${e?.code || 'SETUP_ERR'}: ${e?.message || e}` });
      }
    });
  }

  private async postTelegram(method: string, payload: any): Promise<{ ok: boolean; status?: number; description?: string; result?: any }> {
    const token = this.token;
    if (!token) {
      this.logger.warn(`Order-intake Telegram ${method} BLOCKED: ORDER_INTAKE_TELEGRAM_BOT_TOKEN is missing/empty on server (botId=${this.botIdLabel}).`);
      return { ok: false, status: 0, description: 'Bot token missing' };
    }

    const url = `https://api.telegram.org/bot${token}/${method}`;
    let lastDescription = '';

    for (let attempt = 1; attempt <= this.maxNetworkAttempts; attempt++) {
      const res = await this.rawPostJson(url, payload, this.apiTimeoutMs);
      if (!res.networkError) {
        if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
          return { ok: true, status: res.status, result: res.data.result };
        }
        const description = String(res.data?.description || res.errorText || `HTTP ${res.status}`).slice(0, 250);
        this.logger.warn(`Order-intake Telegram ${method} API failed: status=${res.status} botId=${this.botIdLabel} description=${description}`);
        return { ok: false, status: res.status, description };
      }

      lastDescription = res.errorText || 'network error';
      this.logger.warn(`Order-intake Telegram ${method} network attempt ${attempt}/${this.maxNetworkAttempts} failed (${this.botIdLabel}): ${lastDescription}`);
      if (attempt < this.maxNetworkAttempts) await this.sleep(this.retryDelayMs);
    }

    return { ok: false, status: 0, description: lastDescription || 'Network error' };
  }

  async sendMessage(chatId: string | number, text: string, extra?: any): Promise<{ ok: boolean; messageId?: number; description?: string }> {
    if (!chatId || (typeof chatId === 'number' && !Number.isFinite(chatId))) {
      this.logger.warn(`Order-intake Telegram sendMessage skipped: invalid chatId (${this.maskChatId(chatId)}) botId=${this.botIdLabel}`);
      return { ok: false, description: 'Invalid chatId' };
    }
    if (!this.token) {
      this.logger.warn(`Order-intake Telegram sendMessage skipped: ORDER_INTAKE_TELEGRAM_BOT_TOKEN missing on server (botId=${this.botIdLabel}, chat=${this.maskChatId(chatId)}).`);
      return { ok: false, description: 'Bot token missing' };
    }

    const res = await this.postTelegram('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(extra || {}),
    });
    if (!res.ok) return { ok: false, description: res.description };
    return { ok: true, messageId: res.result?.message_id };
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    if (!callbackQueryId) return;
    await this.postTelegram('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text: text || undefined,
      show_alert: false,
    });
  }

  async editMessageReplyMarkup(chatId: string | number, messageId: number): Promise<void> {
    if (!chatId || !messageId) return;
    await this.postTelegram('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });
  }

  async getBestPhotoFileId(message: any): Promise<string | null> {
    const photos = message?.photo;
    if (!Array.isArray(photos) || !photos.length) return null;
    const best = photos[photos.length - 1];
    return best?.file_id || null;
  }

  async downloadFileAsBase64(fileId: string): Promise<{ base64: string; mimeType: string } | null> {
    const token = this.token;
    if (!token) {
      this.logger.warn(`Order-intake getFile skipped: ORDER_INTAKE_TELEGRAM_BOT_TOKEN missing (botId=${this.botIdLabel}).`);
      return null;
    }
    if (!fileId) return null;
    try {
      const meta = await this.postTelegram('getFile', { file_id: fileId });
      const path = meta.result?.file_path;
      if (!meta.ok || !path || !/^[A-Za-z0-9_./-]+$/.test(path)) {
        this.logger.warn(`Order-intake getFile failed: ${meta.description || 'no file_path'}`);
        return null;
      }

      let fileRes: Awaited<ReturnType<OrderIntakeTelegramService['rawGetBuffer']>> | null = null;
      for (let attempt = 1; attempt <= this.maxNetworkAttempts; attempt++) {
        fileRes = await this.rawGetBuffer(`https://api.telegram.org/file/bot${token}/${path}`, this.fileDownloadTimeoutMs);
        if (!fileRes.networkError || attempt === this.maxNetworkAttempts) break;
        await this.sleep(this.retryDelayMs);
      }
      if (!fileRes || !fileRes.ok || !fileRes.buffer) {
        this.logger.warn(`Order-intake file download failed: status=${fileRes?.status || 0} err=${fileRes?.errorText || 'empty body'}`);
        return null;
      }
      const base64 = fileRes.buffer.toString('base64');
      const lower = String(path).toLowerCase();
      const mimeType = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      return { base64, mimeType };
    } catch (e: any) {
      this.logger.warn(`Order-intake downloadFileAsBase64 failed: ${e?.code || ''} ${e?.message || e}`);
      return null;
    }
  }
}
