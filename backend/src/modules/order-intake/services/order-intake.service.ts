import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/database/prisma.service';
import { GoogleSheetsService } from './google-sheets.service';
import { OrderIntakeTelegramService } from './order-intake-telegram.service';
import { GeminiOrderExtractorService } from './gemini-order-extractor.service';
import {
  parseOrderText, formatOrderPreview, ParsedOrder, normalizePhone,
  mergeParsedOrders, finalizeParsed, sanitizeCell, detectMultipleOrders,
} from '../order-intake.parser';

const TEMPLATE_HINT = 'Caption/template diye pathan:\nName:\nPhone:\nAddress:\nProduct:\nQty:\nPrice:\nSource: Meta';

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
  private maskPhone(p?: string) { const s = (p || '').replace(/\s+/g, ''); return s.length < 6 ? s : s.slice(0, 4) + '****' + s.slice(-2); }
  private previewKeyboard(draftId: string, disabled = false) {
    if (disabled) return { inline_keyboard: [] };
    return { inline_keyboard: [[
      { text: '✅ Confirm', callback_data: `confirm:${draftId}` },
      { text: '❌ Cancel', callback_data: `cancel:${draftId}` },
    ]] };
  }

  private fieldLineCount(text: string) {
    return (text.match(/^[^\d:=]{2,40}\s*[:\-]\s*.+$/gim) || []).length;
  }

  private cleanFields(o: ParsedOrder): ParsedOrder {
    const out: ParsedOrder = { ...o };
    if (out.name) out.name = sanitizeCell(out.name, 100);
    if (out.address) out.address = sanitizeCell(out.address, 500);
    if (out.product) out.product = sanitizeCell(out.product, 300);
    if (out.payment) out.payment = sanitizeCell(out.payment, 60);
    if (out.source) out.source = sanitizeCell(out.source, 60);
    if (out.note) out.note = sanitizeCell(out.note, 500);
    if (out.phone) out.phone = normalizePhone(out.phone);
    finalizeParsed(out);
    return out;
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
    if (!message) return { ok: true, ignored: 'no_message' };
    const chatId = message?.chat?.id;
    if (!chatId || !this.tg.isAllowedChat(chatId)) return { ok: true, ignored: 'chat_not_allowed' };

    const text = this.normalizeText(message.text || message.caption || '');
    const hasMedia = (Array.isArray(message.photo) && message.photo.length > 0) || !!message.document?.mime_type?.startsWith('image/');
    if (hasMedia && !text) {
      await this.tg.sendMessage(chatId,
        'Text-only mode: screenshot pathano hoy na.\nScreenshot-er text copy kore ei bot-e pathan.\n' + TEMPLATE_HINT,
        { reply_to_message_id: message.message_id });
      return { ok: true, ignored: 'text_only_media' };
    }
    if (!text) return { ok: true, ignored: 'empty' };

    const lower = text.toLowerCase();
    const isCommand = lower === 'confirm' || lower === 'cancel' || lower.startsWith('/start') ||
      lower.startsWith('/help') || lower.startsWith('/status') || lower.startsWith('/retry');
    if (isCommand || message.reply_to_message) {
      await this.handleTextCommand(message);
      return { ok: true };
    }

    return this.handleMessage(message, update.update_id);
  }

  private async handleMessage(message: any, updateId?: number) {
    const chatId = String(message.chat.id);
    const messageId = String(message.message_id);
    const text = this.normalizeText(message.text || message.caption || '');
    const senderId = message.from?.id ? String(message.from.id) : undefined;
    if (!text) return { ok: true, ignored: 'empty' };

    const existing = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any }).catch(() => null);
    if (existing) return { ok: true, duplicate: true };

    const recentDuplicate = await this.prisma.orderIntakeDraft.findFirst({
      where: { chatId, rawText: text, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, status: { notIn: ['CANCELLED', 'FAILED'] as any } },
      orderBy: { createdAt: 'desc' },
    }).catch(() => null);
    if (recentDuplicate) return { ok: true, duplicate_text: true, draftId: recentDuplicate.id };

    const multi = detectMultipleOrders(text);
    if (multi.isMultiple) {
      const draft = await this.prisma.orderIntakeDraft.create({
        data: {
          updateId: updateId ? BigInt(updateId) : undefined,
          chatId, messageId, senderId, rawText: text, captionText: null,
          status: 'NEEDS_REVIEW', errorMessage: `MULTIPLE_ORDERS (${multi.phoneCount} phones)`,
          extractedJson: { multipleOrders: true, phoneCount: multi.phoneCount } as any,
        } as any,
      }).catch(() => null);
      await this.tg.sendMessage(chatId,
        `Ekadhik order/phone pawa geche (${multi.phoneCount}). Ekta ekta kore pathan, tahole sahajey Sheet-e uthbe.`,
        { reply_to_message_id: message.message_id, reply_markup: this.previewKeyboard(draft?.id || '', true) });
      return { ok: true, needsReview: true, multipleOrders: true };
    }

    const draft = await this.prisma.orderIntakeDraft.create({
      data: {
        updateId: updateId ? BigInt(updateId) : undefined,
        chatId, messageId, senderId,
        rawText: text,
        captionText: message.caption || null,
        status: 'RECEIVED',
      } as any,
    }).catch(async (e: any) => {
      if (String(e?.code) === 'P2002') return this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any });
      throw e;
    });
    if (!draft) return { ok: true, duplicate: true };

    const captionParsed = parseOrderText(text);
    const fieldLines = this.fieldLineCount(text);
    let aiExtract: any = null;
    let aiError: string | null = null;

    if (captionParsed.missing.length > 0 || fieldLines < 4) {
      aiExtract = await this.gemini.extractFromText(text).catch((e) => {
        aiError = e?.message || 'gemini_error';
        return null;
      });
      if (!aiExtract) aiError = aiError || 'gemini_no_result';
    }

    const merged = this.cleanFields(this.mergeCaptionAndAi(captionParsed, aiExtract, text));
    const status = merged.missing.length ? 'NEEDS_REVIEW' : 'PARSED';

    await this.prisma.orderIntakeDraft.update({
      where: { id: draft.id },
      data: {
        rawText: text,
        extractedJson: { captionParsed, aiExtract, aiError, textOnly: true } as any,
        finalJson: merged as any,
        confidence: new Prisma.Decimal(Number.isFinite(merged.confidence) ? merged.confidence : 0),
        status: status as any,
        errorMessage: merged.missing.length
          ? `Missing: ${merged.missing.join(', ')}${aiError ? ` | ${aiError}` : ''}`
          : (aiError || null),
      },
    });

    this.logger.log(`order-intake draft=${draft.id} status=${status} phone=${this.maskPhone(merged.phone)} missing=${merged.missing.join('|') || 'none'} aiError=${aiError || '-'}`);

    const notes: string[] = [];
    if (aiError) notes.push(`Gemini fallback fail (${aiError}); regex/base parse use kora hoyeche.`);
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
      qty: this.q(ai.qty), price: this.p(ai.price), payment: this.s(ai.payment), source: this.s(ai.source),
      note: this.s(ai.note), confidence: typeof ai.confidence === 'number' ? ai.confidence : undefined,
    };
    const merged = mergeParsedOrders(base, aiParsed);
    if (!merged.source) merged.source = 'Meta';
    if (!merged.rawText && ai.raw_text) merged.rawText = String(ai.raw_text).slice(0, 1000);
    finalizeParsed(merged);
    return merged;
  }

  private s(v: any) { return (v === undefined || v === null) ? undefined : String(v).trim() || undefined; }
  private q(v: any) { if (v === undefined || v === null || v === '') return undefined; const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined; }
  private p(v: any) { if (v === undefined || v === null || v === '') return undefined; const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : undefined; }

  private mergeEdit(existing: any, text: string): string {
    const ALIASES: Record<string, string> = {
      'full name': 'name', customer: 'name', recipient: 'name', buyer: 'name',
      mobile: 'phone', 'mobile number': 'phone', number: 'phone', contact: 'phone', 'contact no': 'phone', mob: 'phone',
      'delivery address': 'address', 'shipping address': 'address', location: 'address', area: 'address', thana: 'address', district: 'address',
      item: 'product', items: 'product', 'product name': 'product', sku: 'product',
      quantity: 'qty', pcs: 'qty',
      'cod amount': 'price', cod: 'price', total: 'price', amount: 'price', payable: 'price', 'grand total': 'price',
      'payment method': 'payment', method: 'payment',
      page: 'source', platform: 'source', channel: 'source',
      comment: 'note', landmark: 'note', zone: 'note',
    };
    const canon = (k: string) => ALIASES[k.toLowerCase().trim()] || k.toLowerCase().trim();
    const lines = (existing.rawText || '').split(/\r?\n/).filter(Boolean);
    const map = new Map<string, string>();
    for (const l of lines) {
      const m = l.match(/^([^:]{2,30}):\s*(.+)$/);
      if (m) map.set(canon(m[1]), l); else map.set(`__${map.size}`, l);
    }
    for (const l of text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      const m = l.match(/^([^:]{2,30}):\s*(.+)$/);
      if (m) map.set(canon(m[1]), `${m[1].trim()}: ${m[2].trim()}`);
      else map.set(`__${map.size}`, l);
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
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (!last) { await this.tg.sendMessage(chatId, 'No draft found.'); return; }
      await this.tg.sendMessage(chatId, `Last draft\nID: ${last.id}\nStatus: ${last.status}\nMissing: ${((last.finalJson as any)?.missing || []).join(', ') || 'none'}\nError: ${last.errorMessage || '-'}`);
      return;
    }

    if (lower.startsWith('/retry')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['FAILED', 'NEEDS_REVIEW', 'PARSED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (!last) { await this.tg.sendMessage(chatId, 'Retry korar moto draft nai.'); return; }
      if (last.status === 'FAILED') { await this.confirmDraft(last.id, chatId); return; }
      await this.reextractDraft(last, chatId);
      return;
    }

    if (lower === 'confirm' || lower === 'cancel') {
      let draft: any = null;
      const replyTo = message.reply_to_message?.message_id;
      if (replyTo) draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(() => null);
      if (!draft) {
        draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      }
      if (!draft) { await this.tg.sendMessage(chatId, 'Draft khuje paini. Age order text pathan.'); return; }
      if (lower === 'cancel') { await this.cancelDraft(draft.id, chatId); return; }
      await this.confirmDraft(draft.id, chatId);
      return;
    }

    const replyTo = message.reply_to_message?.message_id;
    if (replyTo && /^[^\d:=]{2,30}\s*:\s*.+/.test(text)) {
      let draft: any = null;
      if (replyTo) draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(() => null);
      if (!draft) draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (draft && !['APPENDED', 'CANCELLED'].includes(draft.status)) {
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
      await this.tg.sendMessage(chatId, 'Order intake bot (text-only). Order text copy kore pathan — template ba free-form, bangla/banglish/english sob chalbe.\n' + TEMPLATE_HINT + '\nThen press Confirm (or reply CONFIRM). Edit: Phone: 01... Commands: /status /retry');
    }
  }

  private async reextractDraft(draft: any, chatId: string) {
    const text = this.normalizeText(draft.rawText || '');
    if (!text) { await this.tg.sendMessage(chatId, 'Re-extract korar moto text nai. Order text again pathan.'); return; }
    const parsed = parseOrderText(text);
    let aiExtract: any = null;
    let aiError: string | null = null;
    if (parsed.missing.length > 0 || this.fieldLineCount(text) < 4) {
      aiExtract = await this.gemini.extractFromText(text).catch((e) => { aiError = e?.message || 'gemini_error'; return null; });
      if (!aiExtract) aiError = aiError || 'gemini_no_result';
    }
    const merged = this.cleanFields(this.mergeCaptionAndAi(parsed, aiExtract, text));
    const status = merged.missing.length ? 'NEEDS_REVIEW' : 'PARSED';
    await this.prisma.orderIntakeDraft.update({
      where: { id: draft.id },
      data: {
        extractedJson: { captionParsed: parsed, aiExtract, aiError, retried: true } as any,
        finalJson: merged as any,
        confidence: new Prisma.Decimal(Number.isFinite(merged.confidence) ? merged.confidence : 0),
        status: status as any,
        errorMessage: merged.missing.length
          ? `Missing: ${merged.missing.join(', ')}${aiError ? ` | ${aiError}` : ''}`
          : (aiError || null),
      },
    });
    const preview = formatOrderPreview(merged, merged.missing.length
      ? 'Missing field ache. Reply diye field add korun (example: Phone: 01...) tarpor CONFIRM.'
      : 'Sob field pawa geche. Confirm korle Google Sheet e add hobe.');
    await this.tg.sendMessage(chatId, 'Re-extract complete.\n\n' + preview, { reply_markup: this.previewKeyboard(draft.id) });
  }

  private async processParsedDraft(draftId: string, chatId: string, replyToMessageId: number, text: string, isEdit = false) {
    const parsed = this.cleanFields(parseOrderText(text));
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
    const parsed = this.cleanFields((draft.finalJson as any as ParsedOrder) || parseOrderText(draft.rawText || ''));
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
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(() => null);
    if (draft?.status === 'APPENDED') { await this.tg.sendMessage(chatId, 'Already appended, cancel kora jabe na.'); return; }
    await this.prisma.orderIntakeDraft.update({ where: { id: draftId }, data: { status: 'CANCELLED' } }).catch(() => null);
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
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(() => null);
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
