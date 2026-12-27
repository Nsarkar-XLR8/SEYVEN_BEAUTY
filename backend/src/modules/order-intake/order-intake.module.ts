import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../common/database/database.module';
import { OrderIntakeController } from './order-intake.controller';
import { OrderIntakeService } from './services/order-intake.service';
import { OrderIntakeTelegramService } from './services/order-intake-telegram.service';
import { GoogleSheetsService } from './services/google-sheets.service';
import { GeminiOrderExtractorService } from './services/gemini-order-extractor.service';

@Module({
  imports: [ConfigModule, DatabaseModule],
  controllers: [OrderIntakeController],
  providers: [OrderIntakeService, OrderIntakeTelegramService, GoogleSheetsService, GeminiOrderExtractorService],
})
export class OrderIntakeModule {}
