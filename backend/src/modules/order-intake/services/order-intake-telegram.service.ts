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

  async sendMessage(chatId: string | number, text: string, extra?: any): Promise<boolean> {
    const token = this.token;
    if (!token) return false;
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...extra }),
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      this.logger.warn(`Telegram sendMessage failed: ${res.status} ${JSON.stringify(data)}`);
      return false;
    }
    return true;
  }
}
