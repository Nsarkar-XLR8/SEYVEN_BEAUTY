import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/database/prisma.service';
import { GoogleSheetsService } from './google-sheets.service';
import { OrderIntakeTelegramService } from './order-intake-telegram.service';
import { GeminiOrderExtractorService } from './gemini-order-extractor.service';
import { parseOrderText, formatOrderPreview, ParsedOrder, normalizePhone, mergeParsedOrders, finalizeParsed } from '../order-intake.parser';

@Injectable()
export class OrderIntakeService {
  private readonly logger = new Logger(OrderIntakeService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly sheets: GoogleSheetsService,
    private readonly tg: OrderIntakeTelegramService,
    private readonly gemini: GeminiOrderExtractorService,
  ) {}

  private normalizeText(s?: string) { return (s || '').trim(); }
  private maskPhone(p?: string) { const s=(p||'').replace(/\s+/g,''); return s.length<6?s : s.slice(0,4)+'****'+s.slice(-2); }
  private previewKeyboard(draftId: string, disabled = false) {
    if (disabled) return { inline_keyboard: [] };
    return { inline_keyboard: [[
      { text: '✅ Confirm', callback_data: `confirm:${draftId}` },
      { text: '❌ Cancel', callback_data: `cancel:${draftId}` },
    ]] };
  }

  async handleUpdate(update: any) {
    if (!this.tg.enabled) return { ok: true, ignored: 'disabled' };

    const callback = update?.callback_query;
    if (callback) {
      const chatId = callback?.message?.chat?.id;
      if (!chatId || !this.tg.isAllowedChat(chatId)) return { ok: true, ignored: 'chat_not_allowed' };
      await this.handleCallback(callback).catch((e) => this.logger.warn(`callback error: ${e?.message || e}`));
      return { ok: true };
    }

    const message = update?.message;
    if (!message) {
      // ignore edited_message/channel_post etc for safety
      return { ok: true, ignored: 'no_message' };
    }
    const chatId = message?.chat?.id;
    if (!chatId || !this.tg.isAllowedChat(chatId)) return { ok: true, ignored: 'chat_not_allowed' };

    const text = this.normalizeText(message.text || message.caption || '');
    const lower = text.toLowerCase();
    const isCommand = lower === 'confirm' || lower === 'cancel' || lower.startsWith('/start') || lower.startsWith('/help') || lower.startsWith('/status') || lower.startsWith('/retry') || !!message.reply_to_message;
    const looksLikeOrder = /name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text);
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;

    if (message.text && (isCommand || (!looksLikeOrder && !hasPhoto))) {
      await this.handleTextCommand(message);
      if (lower === 'confirm' || lower === 'cancel' || lower.startsWith('/start') || lower.startsWith('/help') || lower.startsWith('/status') || lower.startsWith('/retry') || message.reply_to_message) return { ok: true };
      if (!looksLikeOrder) return { ok: true };
    }

    if (looksLikeOrder || hasPhoto || message.caption) {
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
    const mediaGroupId = message.media_group_id ? String(message.media_group_id) : null;

    const existing = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any }).catch(() => null);
    if (existing) return { ok: true, duplicate: true };

    // media group dedupe: if same media_group already has a draft, skip creating another
    if (mediaGroupId) {
      const groupExisting = await this.prisma.orderIntakeDraft.findFirst({
        where: { chatId, mediaGroupId, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } },
        orderBy: { createdAt: 'desc' },
      }).catch(() => null);
      if (groupExisting) {
        // merge caption/text if this message has new info and draft not appended
        if (text && !['APPENDED', 'CANCELLED'].includes(groupExisting.status)) {
          const mergedText = this.mergeEdit(groupExisting, text);
          await this.prisma.orderIntakeDraft.update({ where: { id: groupExisting.id }, data: { rawText: mergedText, captionText: text } }).catch(() => null);
          await this.processParsedDraft(groupExisting.id, chatId, Number(groupExisting.messageId), mergedText, true);
        }
        return { ok: true, duplicate_media_group: true, draftId: groupExisting.id };
      }
    }

    const draft = await this.prisma.orderIntakeDraft.create({
      data: {
        updateId: updateId ? BigInt(updateId) : undefined,
        chatId, messageId, senderId,
        rawText: text || null,
        captionText: message.caption || null,
        status: 'RECEIVED',
        mediaGroupId,
        extractedJson: hasPhoto ? ({ hasPhoto: true, ai: 'pending' } as any) : undefined,
      } as any,
    }).catch(async (e: any) => {
      if (String(e?.code) === 'P2002') return this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any });
      throw e;
    });
    if (!draft) return { ok: true, duplicate: true };

    const captionParsed = parseOrderText(text);
    let aiExtract: any = null;
    let aiError: string | null = null;

    if (hasPhoto) {
      const fileId = await this.tg.getBestPhotoFileId(message);
      if (fileId) {
        const file = await this.tg.downloadFileAsBase64(fileId);
        if (file) {
          aiExtract = await this.gemini.extractFromImage({ base64: file.base64, mimeType: file.mimeType, caption: text || undefined }).catch((e) => {
            aiError = e?.message || 'gemini_error';
            return null;
          });
          if (!aiExtract) aiError = aiError || 'gemini_no_result';
        } else {
          aiError = 'photo_download_failed';
        }
      } else {
        aiError = 'photo_file_id_missing';
      }
    } else if (text && captionParsed.missing.length > 0) {
      aiExtract = await this.gemini.extractFromText(text).catch((e) => {
        aiError = e?.message || 'gemini_error';
        return null;
      });
      if (!aiExtract) aiError = aiError || 'gemini_no_result';
    }

    if (!text && !aiExtract) {
      await this.prisma.orderIntakeDraft.update({
        where: { id: draft.id },
        data: { status: 'NEEDS_REVIEW', errorMessage: aiError || 'No text/caption found', extractedJson: { hasPhoto, aiError } as any },
      });
      await this.tg.sendMessage(chatId,
        `Screenshot paichi, kintu auto-extract hoyni${aiError ? ` (${aiError})` : ''}.\nCaption/template diye pathan:\nName:\nPhone:\nAddress:\nProduct:\nQty:\nPrice:\nSource: Meta`,
        { reply_to_message_id: message.message_id });
      return { ok: true, needsReview: true };
    }

    const merged = this.mergeCaptionAndAi(captionParsed, aiExtract, text);
    const status = merged.missing.length ? 'NEEDS_REVIEW' : 'PARSED';

    await this.prisma.orderIntakeDraft.update({
      where: { id: draft.id },
      data: {
        rawText: text || merged.rawText || null,
        extractedJson: { captionParsed, aiExtract, aiError, hasPhoto } as any,
        finalJson: merged as any,
        confidence: new Prisma.Decimal(Number.isFinite(merged.confidence) ? merged.confidence : 0),
        status: status as any,
        errorMessage: merged.missing.length ? `Missing: ${merged.missing.join(', ')}` : (aiError || null),
      },
    });

    this.logger.log(`order-intake draft=${draft.id} status=${status} phone=${this.maskPhone(merged.phone)} missing=${merged.missing.join('|') || 'none'}`);

    const notes: string[] = [];
    if (hasPhoto && aiExtract) notes.push('Screenshot AI extract kora hoyeche; caption/text primary.');
    if (hasPhoto && !aiExtract) notes.push(`Screenshot AI extract fail (${aiError || 'unknown'}); caption/text use kora hoyeche.`);
    if (merged.missing.length) notes.push('Missing field ache. Reply diye field add korun (example: Phone: 01...) tarpor CONFIRM.');
    else notes.push('Sob field pawa geche. Confirm korle Google Sheet e add hobe.');

    const preview = formatOrderPreview(merged, notes.join('\n'));
    await this.tg.sendMessage(chatId, preview, { reply_to_message_id: message.message_id, reply_markup: this.previewKeyboard(draft.id) });
    return { ok: true, status };
  }

  private mergeCaptionAndAi(captionParsed: ParsedOrder, ai: any, rawText: string): ParsedOrder {
    const base: ParsedOrder = { ...captionParsed, rawText: rawText || captionParsed.rawText || '' };
    if (!ai || typeof ai !== 'object') { finalizeParsed(base); return base; }
    const aiParsed: Partial<ParsedOrder> = {
      name: this.s(ai.name), phone: this.s(ai.phone), address: this.s(ai.address), product: this.s(ai.product),
      qty: this.n(ai.qty), price: this.n(ai.price), payment: this.s(ai.payment), source: this.s(ai.source),
      note: this.s(ai.note), confidence: typeof ai.confidence === 'number' ? ai.confidence : undefined,
    };
    const merged = mergeParsedOrders(base, aiParsed);
    if (!merged.source) merged.source = 'Meta';
    if (!merged.rawText && ai.raw_text) merged.rawText = String(ai.raw_text).slice(0, 4000);
    finalizeParsed(merged);
    return merged;
  }

  private s(v: any) { const t = (v === undefined || v === null) ? '' : String(v).trim(); return t || undefined; }
  private n(v: any) { if (v === undefined || v === null || v === '') return undefined; const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : undefined; }

  private mergeEdit(existing: any, text: string): string {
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

    if (lower.startsWith('/status')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId }, orderBy: { createdAt: 'desc' } }).catch(()=>null);
      if (!last) { await this.tg.sendMessage(chatId, 'No draft found.'); return; }
      await this.tg.sendMessage(chatId, `Last draft\nID: ${last.id}\nStatus: ${last.status}\nMissing: ${((last.finalJson as any)?.missing || []).join(', ') || 'none'}\nError: ${last.errorMessage || '-'}`);
      return;
    }

    if (lower.startsWith('/retry')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['FAILED','NEEDS_REVIEW','PARSED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(()=>null);
      if (!last) { await this.tg.sendMessage(chatId, 'Retry korar moto draft nai.'); return; }
      await this.confirmDraft(last.id, chatId);
      return;
    }

    if (lower === 'confirm' || lower === 'cancel') {
      let draft: any = null;
      const replyTo = message.reply_to_message?.message_id;
      if (replyTo) draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(()=>null);
      if (!draft) {
        draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(()=>null);
      }
      if (!draft) { await this.tg.sendMessage(chatId, 'Draft khuje paini. Age order text/screenshot pathan.'); return; }
      if (lower === 'cancel') { await this.cancelDraft(draft.id, chatId); return; }
      await this.confirmDraft(draft.id, chatId); return;
    }

    const replyTo = message.reply_to_message?.message_id;
    if (/^[a-zA-Z _\/-]{2,30}\s*:\s*.+/.test(text)) {
      let draft: any = null;
      if (replyTo) draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(()=>null);
      if (!draft) draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['PARSED','NEEDS_REVIEW','FAILED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(()=>null);
      if (draft && !['APPENDED','CANCELLED'].includes(draft.status)) {
        const merged = this.mergeEdit(draft, text);
        await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { rawText: merged, status: 'RECEIVED', errorMessage: null } });
        await this.processParsedDraft(draft.id, chatId, Number(draft.messageId), merged, true);
        return;
      }
    }

    if (/name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text)) {
      await this.handleMessage(message, undefined);
      return;
    }

    if (lower.startsWith('/start') || lower.startsWith('/help')) {
      await this.tg.sendMessage(chatId, 'Order intake bot (P3). Send Meta screenshot + caption/text, ba shudhu text.\nTemplate:\nName:\nPhone:\nAddress:\nProduct:\nQty:\nPrice:\nSource: Meta\nThen press Confirm (or reply CONFIRM). Edit: Phone: 01... Commands: /status /retry');
    }
  }

  private async processParsedDraft(draftId: string, chatId: string, replyToMessageId: number, text: string, isEdit=false) {
    const parsed = parseOrderText(text);
    parsed.phone = normalizePhone(parsed.phone);
    finalizeParsed(parsed);
    const status = parsed.missing.length ? 'NEEDS_REVIEW' : 'PARSED';
    await this.prisma.orderIntakeDraft.update({
      where: { id: draftId },
      data: {
        rawText: text,
        extractedJson: { captionParsed: parsed, edited: true } as any,
        finalJson: parsed as any,
        confidence: new Prisma.Decimal(parsed.confidence),
        status: status as any,
        errorMessage: parsed.missing.length ? `Missing: ${parsed.missing.join(', ')}` : null,
      },
    });
    const preview = formatOrderPreview(parsed, parsed.missing.length
      ? 'Missing field ache. Reply diye field add korun (example: Phone: 01...) tarpor CONFIRM.'
      : 'Sob field pawa geche. Confirm korle Google Sheet e add hobe.');
    await this.tg.sendMessage(chatId, (isEdit ? 'Draft updated.\n\n' : '') + preview, { reply_to_message_id: replyToMessageId, reply_markup: this.previewKeyboard(draftId) });
    return { ok: true, status };
  }

  async confirmDraft(draftId: string, chatId: string) {
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } });
    if (!draft) { await this.tg.sendMessage(chatId, 'Draft not found.'); return; }
    if (draft.status === 'APPENDED') { await this.tg.sendMessage(chatId, 'Already appended (duplicate blocked).'); return; }
    if (draft.status === 'CANCELLED') { await this.tg.sendMessage(chatId, 'Draft cancelled.'); return; }
    const parsed = (draft.finalJson as any as ParsedOrder) || parseOrderText(draft.rawText || '');
    finalizeParsed(parsed);
    const missing = parsed.missing;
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
      this.logger.warn(`sheet append failed draft=${draft.id}: ${e?.message || e}`);
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'FAILED', errorMessage: e?.message || 'Sheet append failed' } });
      await this.tg.sendMessage(chatId, `❌ Sheet append failed: ${e?.message || 'unknown error'}. Reply CONFIRM ba /retry korun.`, { reply_markup: this.previewKeyboard(draft.id) });
    }
  }

  async cancelDraft(draftId: string, chatId: string) {
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(()=>null);
    if (draft?.status === 'APPENDED') { await this.tg.sendMessage(chatId, 'Already appended, cancel kora jabe na.'); return; }
    await this.prisma.orderIntakeDraft.update({ where: { id: draftId }, data: { status: 'CANCELLED' } }).catch(()=>null);
    await this.tg.sendMessage(chatId, 'Draft cancelled. No row added.');
  }

  private async handleCallback(callback: any) {
    const chatId = String(callback.message?.chat?.id);
    if (!this.tg.isAllowedChat(chatId)) return;
    const data = String(callback.data || '');
    const id = callback.id;
    const [action, draftId] = data.split(':');
    if (!draftId || !['confirm', 'cancel'].includes(action)) {
      await this.tg.answerCallbackQuery(id, 'Unknown action');
      return;
    }
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(()=>null);
    if (!draft || String(draft.chatId) !== String(chatId)) {
      await this.tg.answerCallbackQuery(id, 'Draft not found');
      return;
    }
    if (action === 'cancel') {
      await this.tg.answerCallbackQuery(id, 'Cancelling...');
      await this.cancelDraft(draftId, chatId);
    } else {
      await this.tg.answerCallbackQuery(id, 'Confirming...');
      await this.confirmDraft(draftId, chatId);
    }
    const msgId = callback.message?.message_id;
    if (msgId) await this.tg.editMessageReplyMarkup(chatId, Number(msgId));
  }
}
