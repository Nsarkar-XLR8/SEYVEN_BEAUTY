import { Controller, Post, Body, Headers, HttpCode, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderIntakeService } from './services/order-intake.service';

@Controller('integrations/telegram/order-intake')
export class OrderIntakeController {
  private readonly logger = new Logger(OrderIntakeController.name);
  constructor(private readonly service: OrderIntakeService, private readonly config: ConfigService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Body() body: any, @Headers() headers: Record<string, string>) {
    const secret = this.config.get<string>('ORDER_INTAKE_TELEGRAM_WEBHOOK_SECRET') || '';
    if (secret) {
      const got = headers['x-telegram-bot-api-secret-token'] || headers['X-Telegram-Bot-Api-Secret-Token'];
      if (got !== secret) {
        this.logger.warn('Order intake webhook rejected: bad secret');
        throw new UnauthorizedException('Invalid webhook secret');
      }
    }

    // Await processing so background completion is guaranteed before response ends,
    // while still acking HTTP 200 { ok: true } to Telegram to prevent retry storms.
    try {
      await this.service.handleUpdate(body);
    } catch (err: any) {
      this.logger.error(`Order intake handleUpdate error: ${err?.message || err}`);
    }
    return { ok: true };
  }
}
