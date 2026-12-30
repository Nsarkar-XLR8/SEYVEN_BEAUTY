import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';

export interface TelegramOrderPayload {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  district?: string;
  zone?: string;
  items?: Array<{
    title: string;
    variant?: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }>;
  subtotal?: number;
  deliveryFee?: number;
  discount?: number;
  totalAmount: number;
  paymentMethod?: string;
  source?: string;
  status?: string;
  createdAt?: string;
}

@Injectable()
export class TelegramNotificationService {
  private readonly logger = new Logger(TelegramNotificationService.name);

  private static readonly MAX_NETWORK_ATTEMPTS = 2;
  private static readonly REQUEST_TIMEOUT_MS = 12000;

  constructor(private readonly configService: ConfigService) {}

  /**
   * Strips accidental surrounding quotes/whitespace from env values without
   * touching any other env variable (notification bot stays isolated from intake bot).
   */
  private cleanEnvValue(raw?: string | null): string | undefined {
    if (!raw) return undefined;
    const cleaned = String(raw).trim().replace(/^['"]+|['"]+$/g, '').trim();
    return cleaned.length > 0 ? cleaned : undefined;
  }

  private get botToken(): string | undefined {
    return this.cleanEnvValue(
      this.configService.get<string>('TELEGRAM_BOT_TOKEN') ||
        process.env.TELEGRAM_BOT_TOKEN,
    );
  }

  private get chatId(): string | undefined {
    return this.cleanEnvValue(
      this.configService.get<string>('TELEGRAM_CHAT_ID') ||
        process.env.TELEGRAM_CHAT_ID,
    );
  }

  private escapeHtml(text?: string | null): string {
    if (!text) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Dispatches instant order alert to Telegram bot with rich formatting and sound notification.
   * Completely non-blocking and safe: failures will be logged but never throw exceptions.
   */
  async sendOrderAlert(order: TelegramOrderPayload): Promise<boolean> {
    const token = this.botToken;
    const chat = this.chatId;

    if (!token || !chat) {
      this.logger.warn(
        '[TelegramNotificationService] Bot token (TELEGRAM_BOT_TOKEN) or chat ID (TELEGRAM_CHAT_ID) not configured. Skipping alert.',
      );
      return false;
    }

    try {
      const items = order.items || [];
      const itemsListHtml = items.length > 0
        ? items
            .map(
              (item, idx) =>
                `  ${idx + 1}. <b>${this.escapeHtml(item.title)}</b> × ${item.quantity} — ৳${Number(item.totalPrice || item.unitPrice * item.quantity || 0).toLocaleString()}`,
            )
            .join('\n')
        : '  <i>No item details available</i>';

      const now = order.createdAt ? new Date(order.createdAt) : new Date();
      const timeStr = now.toLocaleString('en-US', {
        timeZone: 'Asia/Dhaka',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });

      const locationParts = Array.from(new Set([order.zone, order.district].filter(Boolean)));
      const locationStr = locationParts.length > 0 ? this.escapeHtml(locationParts.join(' — ')) : 'Dhaka';

      const message = [
        `🎉 <b>NEW ORDER RECEIVED!</b> 🛍️`,
        `━━━━━━━━━━━━━━━━━━━━━`,
        `🆔 <b>Order ID:</b> <code>#${this.escapeHtml(order.orderNumber)}</code>`,
        `👤 <b>Customer:</b> ${this.escapeHtml(order.customerName)}`,
        `📞 <b>Phone:</b> <code>${this.escapeHtml(order.customerPhone)}</code>`,
        `📍 <b>Location:</b> ${locationStr}`,
        `🏠 <b>Address:</b> ${this.escapeHtml(order.shippingAddress || 'Not provided')}`,
        `━━━━━━━━━━━━━━━━━━━━━`,
        `💰 <b>Total Payable:</b> <b>৳${Number(order.totalAmount || 0).toLocaleString()}</b> (${this.escapeHtml(order.paymentMethod || 'COD')})`,
        order.deliveryFee ? `🚚 <b>Delivery Fee:</b> ৳${Number(order.deliveryFee).toLocaleString()}` : null,
        order.discount ? `🏷️ <b>Discount:</b> -৳${Number(order.discount).toLocaleString()}` : null,
        order.source ? `🛒 <b>Source:</b> ${this.escapeHtml(order.source)}` : null,
        `━━━━━━━━━━━━━━━━━━━━━`,
        `📦 <b>Ordered Items (${items.length}):</b>`,
        itemsListHtml,
        `━━━━━━━━━━━━━━━━━━━━━`,
        `⏰ <b>Order Time:</b> ${timeStr} (BST)`,
      ]
        .filter(Boolean)
        .join('\n');

      return await this.dispatchTelegramMessage(token, chat, message);
    } catch (err: any) {
      this.logger.error(`[TelegramNotificationService] Failed to format or dispatch order alert: ${err?.message || err}`);
      return false;
    }
  }

  /**
   * HTTP request to Telegram Bot API sendMessage endpoint using Node https.request
   * with forced IPv4 (family: 4). Avoids Node native fetch/undici IPv6/socket failures
   * ("fetch failed") observed on Render containers when api.telegram.org resolves to IPv6.
   */
  private async dispatchTelegramMessage(
    token: string,
    chatId: string,
    htmlText: string,
  ): Promise<boolean> {
    const cleanToken = this.cleanEnvValue(token);
    const cleanChatId = this.cleanEnvValue(chatId);

    if (!cleanToken || !cleanChatId) {
      this.logger.warn(
        '[TelegramNotificationService] Invalid empty bot token or chat ID after cleaning. Skipping alert.',
      );
      return false;
    }

    const payload = JSON.stringify({
      chat_id: cleanChatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });

    for (let attempt = 1; attempt <= TelegramNotificationService.MAX_NETWORK_ATTEMPTS; attempt++) {
      const result = await this.postToTelegram(cleanToken, payload);

      if (result.networkOk) {
        if (result.httpStatus >= 200 && result.httpStatus < 300 && result.data?.ok) {
          this.logger.log(`[TelegramNotificationService] 🔔 Order alert successfully sent to Telegram chat ${cleanChatId}`);
          return true;
        }

        this.logger.warn(
          `[TelegramNotificationService] Telegram API error (${result.httpStatus}): ${JSON.stringify(result.data || {})}`,
        );
        return false;
      }

      this.logger.warn(
        `[TelegramNotificationService] Network error dispatching Telegram alert (attempt ${attempt}/${TelegramNotificationService.MAX_NETWORK_ATTEMPTS}): ${result.errorDetail}`,
      );

      if (attempt < TelegramNotificationService.MAX_NETWORK_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    return false;
  }

  private postToTelegram(
    token: string,
    payload: string,
  ): Promise<{ networkOk: boolean; httpStatus: number; data: any; errorDetail?: string }> {
    return new Promise((resolve) => {
      const bodyBuffer = Buffer.from(payload, 'utf8');
      let settled = false;
      const finish = (result: { networkOk: boolean; httpStatus: number; data: any; errorDetail?: string }) => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };

      const formatErr = (err: any): string => {
        const cause = err?.cause;
        const causeCode = cause?.code ? ` (cause: ${cause.code})` : '';
        const code = err?.code ? `${err.code} ` : '';
        return `${code}${err?.message || String(err)}${causeCode}`.trim();
      };

      const req = https.request(
        {
          hostname: 'api.telegram.org',
          port: 443,
          path: `/bot${token}/sendMessage`,
          method: 'POST',
          family: 4,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': bodyBuffer.length,
          },
          timeout: TelegramNotificationService.REQUEST_TIMEOUT_MS,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          });
          res.on('end', () => {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            let data: any = null;
            try {
              data = JSON.parse(rawBody);
            } catch {
              data = { raw: rawBody.slice(0, 300) };
            }
            finish({
              networkOk: true,
              httpStatus: res.statusCode || 0,
              data,
            });
          });
          res.on('error', (err: any) => {
            finish({
              networkOk: false,
              httpStatus: res.statusCode || 0,
              data: null,
              errorDetail: formatErr(err),
            });
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Telegram request timed out after ${TelegramNotificationService.REQUEST_TIMEOUT_MS}ms`));
      });

      req.on('error', (err: any) => {
        finish({
          networkOk: false,
          httpStatus: 0,
          data: null,
          errorDetail: formatErr(err),
        });
      });

      req.write(bodyBuffer);
      req.end();
    });
  }
}
