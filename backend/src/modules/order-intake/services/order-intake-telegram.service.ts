import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class OrderIntakeTelegramService {
  private readonly logger = new Logger(OrderIntakeTelegramService.name);
  constructor(private readonly config: ConfigService) {}

  private get token() { return this.config.get<string>('ORDER_INTAKE_TELEGRAM_BOT_TOKEN') || ''; }
  get chatId() { return this.config.get<string>('ORDER_INTAKE_TELEGRAM_CHAT_ID') || ''; }
  get webhookSecret() { return this.config.get<string>('ORDER_INTAKE_TELEGRAM_WEBHOOK_SECRET') || ''; }
  get enabled() { return this.config.get<boolean>('ORDER_INTAKE_ENABLED') === true; }

  isAllowedChat(chatId?: string | number) {
    const allowed = this.chatId.trim();
    if (!allowed) return false;
    return String(chatId) === String(allowed);
  }

  async sendMessage(chatId: string | number, text: string, extra?: any): Promise<{ ok: boolean; messageId?: number }> {
    const token = this.token;
    if (!token) return { ok: false };
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...extra }),
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      this.logger.warn(`Telegram sendMessage failed: ${res.status} ${JSON.stringify(data)}`);
      return { ok: false };
    }
    return { ok: true, messageId: data?.result?.message_id };
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    const token = this.token;
    if (!token || !callbackQueryId) return;
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackQueryId, text: text || undefined, show_alert: false }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
  }

  async editMessageReplyMarkup(chatId: string | number, messageId: number): Promise<void> {
    const token = this.token;
    if (!token) return;
    await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
  }

  async getBestPhotoFileId(message: any): Promise<string | null> {
    const photos = message?.photo;
    if (!Array.isArray(photos) || !photos.length) return null;
    const best = photos[photos.length - 1];
    return best?.file_id || null;
  }

  async downloadFileAsBase64(fileId: string): Promise<{ base64: string; mimeType: string } | null> {
    const token = this.token;
    if (!token || !fileId) return null;
    try {
      const metaRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: fileId }),
        signal: AbortSignal.timeout(15000),
      });
      const meta: any = await metaRes.json().catch(() => ({}));
      const path = meta?.result?.file_path;
      if (!metaRes.ok || !path) { this.logger.warn(`getFile failed: ${JSON.stringify(meta)}`); return null; }
      const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, { signal: AbortSignal.timeout(20000) });
      if (!fileRes.ok) return null;
      const arr = await fileRes.arrayBuffer();
      const base64 = Buffer.from(arr).toString('base64');
      const lower = String(path).toLowerCase();
      const mimeType = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      return { base64, mimeType };
    } catch (e: any) {
      this.logger.warn(`downloadFileAsBase64 failed: ${e?.message || e}`);
      return null;
    }
  }
}
