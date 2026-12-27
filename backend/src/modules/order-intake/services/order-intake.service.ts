import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/database/prisma.service';
import { GoogleSheetsService } from './google-sheets.service';
import { OrderIntakeTelegramService } from './order-intake-telegram.service';
import { parseOrderText, formatOrderPreview, ParsedOrder, normalizePhone } from '../order-intake.parser';

@Injectable()
export class OrderIntakeService {
  private readonly logger = new Logger(OrderIntakeService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly sheets: GoogleSheetsService,
    private readonly tg: OrderIntakeTelegramService,
  ) {}

  private normalizeText(s?: string) { return (s || '').trim(); }

  async handleUpdate(update: any) {
    if (!this.tg.enabled) return { ok: true, ignored: 'disabled' };
    const msg = update?.message || update?.edited_message || update?.callback_query?.message;
    const callback = update?.callback_query;
    const chatId = msg?.chat?.id;
    if (!chatId || !this.tg.isAllowedChat(chatId)) return { ok: true, ignored: 'chat_not_allowed' };

    if (callback) {
      await this.handleCallback(callback).catch((e) => this.logger.warn(e?.message || e));
      return { ok: true };
    }

    const message = update?.message;
    if (!message) return { ok: true, ignored: 'no_message' };

    const text = this.normalizeText(message.text || message.caption || '');
    const lower = text.toLowerCase();
    const isCommand = lower === 'confirm' || lower === 'cancel' || lower === '/start' || lower === '/help' || !!message.reply_to_message;
    const looksLikeOrder = /name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text);

    if (message.text && (isCommand || (!looksLikeOrder && !message.photo))) {
      await this.handleTextCommand(message);
      if (lower === 'confirm' || lower === 'cancel' || lower === '/start' || lower === '/help' || message.reply_to_message) return { ok: true };
      // fallthrough if it was just random text; handleTextCommand may have replied
      if (!looksLikeOrder) return { ok: true };
    }

    if (looksLikeOrder || Array.isArray(message.photo) || message.caption) {
      return this.handleMessage(message, update.update_id);
    }

    return { ok: true, ignored: 'unsupported' };
  }

  private async handleMessage(message: any, updateId?: number) {
    const chatId = String(message.chat.id);
    const messageId = String(message.message_id);
    const text = this.normalizeText(message.text || message.caption || '');
    const senderId = message.from?.id ? String(message.from.id) : undefined;
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;

    // idempotency
    const existing = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any }).catch(() => null);
    if (existing) return { ok: true, duplicate: true };

    const base: any = {
      updateId: updateId ? BigInt(updateId) : undefined,
      chatId, messageId, senderId,
      rawText: text || null,
      captionText: message.caption || null,
      status: 'RECEIVED',
      mediaGroupId: message.media_group_id ? String(message.media_group_id) : null,
      extractedJson: hasPhoto ? ({ hasPhoto: true, note: 'photo received; P1 uses caption/text only' } as any) : undefined,
    };

    const draft = await this.prisma.orderIntakeDraft.create({ data: base }).catch(async (e: any) => {
      if (String(e?.code) === 'P2002') return this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any });
      throw e;
    });
    if (!draft) return { ok: true, duplicate: true };

    if (!text) {
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'NEEDS_REVIEW', errorMessage: 'No text/caption found' } });
      await this.tg.sendMessage(chatId, 'Screenshot paichi. P1 e text/caption lagbe.\nTemplate:\nName:\nPhone:\nAddress:\nProduct:\nQty:\nPrice:\nSource: Meta', { reply_to_message_id: message.message_id });
      return { ok: true, needsReview: true };
    }

    return this.processParsedDraft(draft.id, chatId, message.message_id, text);
  }

  private mergeEdit(existing: any, text: string): string {
    // allow "field: value" lines to update existing raw text
    const lines = (existing.rawText || '').split(/\r?\n/).filter(Boolean);
    const map = new Map<string, string>();
    for (const l of lines) { const m=l.match(/^([^:]{2,30}):\s*(.+)$/); if(m) map.set(m[1].trim().toLowerCase(), l); else map.set(`__${map.size}`, l); }
    for (const l of text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) {
      const m=l.match(/^([^:]{2,30}):\s*(.+)$/);
      if (m) map.set(m[1].trim().toLowerCase(), `${m[1].trim()}: ${m[2].trim()}`);
    }
    return Array.from(map.values()).join('\n');
  }

  async handleTextCommand(message: any) {
    const chatId = String(message.chat?.id);
    if (!this.tg.isAllowedChat(chatId)) return;
    const text = this.normalizeText(message.text || '');
    if (!text) return;
    const lower = text.toLowerCase();

    // confirm/cancel by reply
    const replyTo = message.reply_to_message?.message_id;
    if (lower === 'confirm' || lower === 'cancel') {
      let draft: any = null;
      if (replyTo) {
        draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(()=>null);
      }
      if (!draft) {
        draft = await this.prisma.orderIntakeDraft.findFirst({
          where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED'] as any } },
          orderBy: { createdAt: 'desc' },
        }).catch(()=>null);
      }
      if (!draft) { await this.tg.sendMessage(chatId, 'Draft khuje paini. Age order text pathan.'); return; }
      if (lower === 'cancel') { await this.cancelDraft(draft.id, chatId); return; }
      await this.confirmDraft(draft.id, chatId); return;
    }

    // edit by reply: "Phone: 01..." etc
    if (replyTo && /^[a-zA-Z _\/-]{2,30}\s*:\s*.+/.test(text)) {
      const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(()=>null);
      if (draft && !['APPENDED','CANCELLED'].includes(draft.status)) {
        const merged = this.mergeEdit(draft, text);
        await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { rawText: merged, status: 'RECEIVED', errorMessage: null } });
        await this.processParsedDraft(draft.id, chatId, Number(replyTo), merged, true);
        return;
      }
    }

    // edit latest draft without reply: "Phone: 01..." etc
    if (!replyTo && /^[a-zA-Z _\/-]{2,30}\s*:\s*.+/.test(text) && !/name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text)) {
      const draft = await this.prisma.orderIntakeDraft.findFirst({
        where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED'] as any } },
        orderBy: { createdAt: 'desc' },
      }).catch(()=>null);
      if (draft) {
        const merged = this.mergeEdit(draft, text);
        await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { rawText: merged, status: 'RECEIVED', errorMessage: null } });
        await this.processParsedDraft(draft.id, chatId, Number(draft.messageId), merged, true);
        return;
      }
    }

    // new text order
    if (/name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text)) {
      await this.handleMessage(message, undefined);
      return;
    }

    if (lower === '/start' || lower === '/help') {
      await this.tg.sendMessage(chatId, 'Order intake bot (P1). Send text/caption in this format:\nName:\nPhone:\nAddress:\nProduct:\nQty:\nPrice:\nSource: Meta\nThen reply CONFIRM to save to Google Sheet, or CANCEL.');
    }
  }

  private async processParsedDraft(draftId: string, chatId: string, replyToMessageId: number, text: string, isEdit=false) {
    const parsed = parseOrderText(text);
    parsed.phone = normalizePhone(parsed.phone);
    const status = parsed.missing.length ? 'NEEDS_REVIEW' : 'PARSED';
    await this.prisma.orderIntakeDraft.update({
      where: { id: draftId },
      data: {
        rawText: text,
        extractedJson: parsed as any,
        finalJson: parsed as any,
        confidence: new Prisma.Decimal(parsed.confidence),
        status: status as any,
        errorMessage: parsed.missing.length ? `Missing: ${parsed.missing.join(', ')}` : null,
      },
    });
    const preview = formatOrderPreview(parsed, parsed.missing.length
      ? 'Missing field ache. Reply diye field add korun (example: Phone: 01...) tarpor CONFIRM.'
      : 'Sob field pawa geche. Confirm korle Google Sheet e add hobe.');
    await this.tg.sendMessage(chatId, (isEdit ? 'Draft updated.\n\n' : '') + preview, { reply_to_message_id: replyToMessageId });
    return { ok: true, status };
  }

  async confirmDraft(draftId: string, chatId: string) {
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } });
    if (!draft) { await this.tg.sendMessage(chatId, 'Draft not found.'); return; }
    if (draft.status === 'APPENDED') { await this.tg.sendMessage(chatId, 'Already appended (duplicate confirm blocked).'); return; }
    if (draft.status === 'CANCELLED') { await this.tg.sendMessage(chatId, 'Draft cancelled.'); return; }
    const parsed = (draft.finalJson as any as ParsedOrder) || parseOrderText(draft.rawText || '');
    const missing = ['name','phone','address','product','price'].filter(k => !(parsed as any)[k]);
    if (missing.length) {
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'NEEDS_REVIEW', errorMessage: `Missing: ${missing.join(', ')}` } });
      await this.tg.sendMessage(chatId, `Confirm blocked. Missing: ${missing.join(', ')}`);
      return;
    }
    await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'CONFIRMED' } });
    try {
      const ref = await this.sheets.appendOrder(parsed, { messageId: draft.messageId, chatId: draft.chatId, status: 'CONFIRMED', confidence: Number(draft.confidence || parsed.confidence || 0) });
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'APPENDED', sheetRowHash: String(ref).slice(0, 100), errorMessage: null } });
      await this.tg.sendMessage(chatId, `✅ Google Sheet e append hoyeche. (${String(ref)})`);
    } catch (e: any) {
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'FAILED', errorMessage: e?.message || 'Sheet append failed' } });
      await this.tg.sendMessage(chatId, `❌ Sheet append failed: ${e?.message || 'unknown error'}. Reply CONFIRM to retry.`);
    }
  }

  async cancelDraft(draftId: string, chatId: string) {
    await this.prisma.orderIntakeDraft.update({ where: { id: draftId }, data: { status: 'CANCELLED' } }).catch(()=>null);
    await this.tg.sendMessage(chatId, 'Draft cancelled. No row added.');
  }

  private async handleCallback(callback: any) {
    const chatId = String(callback.message?.chat?.id);
    if (!this.tg.isAllowedChat(chatId)) return;
    // P1 uses text confirm/cancel; callbacks reserved for P2 buttons.
    await this.tg.sendMessage(chatId, 'P1: reply CONFIRM or CANCEL.');
  }
}
