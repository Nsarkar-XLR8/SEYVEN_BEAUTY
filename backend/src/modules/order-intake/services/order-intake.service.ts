import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/database/prisma.service';
import { GoogleSheetsService } from './google-sheets.service';
import { OrderIntakeTelegramService } from './order-intake-telegram.service';
import { GeminiOrderExtractorService } from './gemini-order-extractor.service';
import {
  parseOrderText, formatOrderPreview, ParsedOrder, OrderLineItem, normalizePhone,
  normalizePrice, isValidBdPhone, canonicalFieldKey,
  finalizeParsed, sanitizeCell, detectMultipleOrders,
} from '../order-intake.parser';

const DYNAMIC_INTAKE_HINT = 'Order text copy kore pathan — jekono format (template ba free-form), Bangla/Banglish/English sob chalbe.\nSemantic fields: Name, Phone, Address, Product, Qty, Subtotal, Delivery, Total Payable, Order ID.';

type ActionName = 'confirm' | 'edit' | 'cancel' | 'retry' | 'void' | 'status' | 'preview' | 'help' | 'start';

interface ActionRule {
  statuses: string[];
  label?: (status?: string) => string;
  hint: string;
  commands: string[];
}

// Single declarative registry: buttons, commands, help and stale-callback guards all come from here.
const ACTION_RULES: Record<ActionName, ActionRule> = {
  confirm: { statuses: ['PARSED', 'NEEDS_REVIEW', 'FAILED'], label: () => '✅ Confirm', hint: 'Confirm korle Google Sheet e add hobe', commands: ['confirm', '/confirm'] },
  edit: { statuses: ['PARSED', 'NEEDS_REVIEW', 'FAILED', 'APPENDED'], label: (s) => s === 'APPENDED' ? '✏️ Edit Sheet' : '✏️ Edit', hint: 'Reply diye field change korun (Price: 2600 / Qty: 3 / Delivery: 80)', commands: ['edit', '/edit'] },
  cancel: { statuses: ['PARSED', 'NEEDS_REVIEW', 'FAILED'], label: () => '❌ Cancel', hint: 'Draft bad din, Sheet-e jabe na', commands: ['cancel', '/cancel'] },
  retry: { statuses: ['FAILED', 'NEEDS_REVIEW', 'PARSED', 'CONFIRMED'], label: () => '🔄 Retry', hint: 'AI diye order abar porun', commands: ['/retry', 'retry'] },
  void: { statuses: ['APPENDED'], label: () => '⛔ Void', hint: 'Sheet row-ta VOID mark korun', commands: ['void', '/void'] },
  status: { statuses: ['*'], hint: 'Last draft status ar Sheet row dekhen', commands: ['/status', 'status'] },
  preview: { statuses: ['*'], hint: 'Saved draft-er preview ar button abar pathay (AI call chara)', commands: ['/preview', 'preview'] },
  help: { statuses: ['*'], hint: 'Ei bot-er sob action dekhen', commands: ['/help', 'help'] },
  start: { statuses: ['*'], hint: 'Ei bot-er sob action dekhen', commands: ['/start', 'start'] },
};

const BUTTON_ORDER: ActionName[] = ['confirm', 'edit', 'retry', 'cancel', 'void'];

@Injectable()
export class OrderIntakeService {
  private readonly logger = new Logger(OrderIntakeService.name);
  private readonly pendingEdit = new Map<string, { draftId: string; at: number }>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly sheets: GoogleSheetsService,
    private readonly tg: OrderIntakeTelegramService,
    private readonly gemini: GeminiOrderExtractorService,
  ) {}

  private normalizeText(s?: string) { return (s || '').trim(); }
  private maskPhone(p?: string) { const s = (p || '').replace(/\s+/g, ''); return s.length < 6 ? s : s.slice(0, 4) + '****' + s.slice(-2); }
  private allowedActions(status?: string): ActionName[] {
    return BUTTON_ORDER.filter((a) => ACTION_RULES[a].statuses.includes('*') || (status ? ACTION_RULES[a].statuses.includes(status) : a !== 'void'));
  }
  private resolveCommand(text: string): ActionName | undefined {
    const lower = text.toLowerCase().trim();
    return (Object.keys(ACTION_RULES) as ActionName[]).find((a) => ACTION_RULES[a].commands.includes(lower));
  }
  private isEditableStatus(status?: string) {
    return !status || ACTION_RULES.edit.statuses.includes(status);
  }
  private previewKeyboard(draftId: string, disabled = false, status?: string) {
    if (disabled || (status && ['CANCELLED', 'CONFIRMED'].includes(status))) return { inline_keyboard: [] };
    const actions: ActionName[] = status === 'APPENDED' ? ['edit', 'void'] : this.allowedActions(status);
    const buttons = actions
      .filter((a) => ACTION_RULES[a].label)
      .map((a) => ({ text: ACTION_RULES[a].label!(status), callback_data: `${a}:${draftId}` }));
    const inline_keyboard: typeof buttons[] = [];
    for (let i = 0; i < buttons.length; i += 2) inline_keyboard.push(buttons.slice(i, i + 2));
    return { inline_keyboard };
  }
  private helpText(status?: string) {
    const lines = this.allowedActions(status).map((a) => `- ${ACTION_RULES[a].label ? ACTION_RULES[a].label!(status) + ': ' : ''}${ACTION_RULES[a].hint}`);
    const commands = (Object.keys(ACTION_RULES) as ActionName[])
      .flatMap((a) => ACTION_RULES[a].commands.filter((c) => c.startsWith('/')));
    return `Order intake bot (text-only).\n${DYNAMIC_INTAKE_HINT}\nEdit korle preview-e Reply diye likho (Price: 2600 / Qty: 3 / Delivery: 80) ba Edit button chapun.\n\nAvailable actions${status ? ` (draft: ${status})` : ''}:\n${lines.join('\n')}\nCommands: ${commands.join(' ')}`;
  }
  private setPendingEdit(chatId: string, draftId: string) {
    const now = Date.now();
    for (const [k, v] of this.pendingEdit) if (now - v.at > 10 * 60 * 1000) this.pendingEdit.delete(k);
    this.pendingEdit.set(chatId, { draftId, at: now });
  }
  private getPendingEdit(chatId: string): string | undefined {
    const p = this.pendingEdit.get(chatId);
    if (!p) return undefined;
    if (Date.now() - p.at > 10 * 60 * 1000) { this.pendingEdit.delete(chatId); return undefined; }
    return p.draftId;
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

  async handleUpdate(update: any): Promise<Record<string, any>> {
    if (!this.tg.enabled) {
      this.logger.warn('Order-intake ignored update: ORDER_INTAKE_ENABLED is not enabled on this server.');
      return { ok: true, ignored: 'disabled' };
    }

    const callback = update?.callback_query;
    if (callback) {
      const chatId = callback?.message?.chat?.id;
      if (!chatId || !this.tg.isAllowedChat(chatId)) {
        this.logger.warn(`Order-intake callback ignored: chat_not_allowed (chatId suffix=...${String(chatId ?? '').slice(-4)})`);
        return { ok: true, ignored: 'chat_not_allowed' };
      }
      await this.handleCallback(callback).catch((e) => this.logger.warn(`callback error: ${e?.message || e}`));
      return { ok: true };
    }

    const message = update?.message;
    if (!message) return { ok: true, ignored: 'no_message' };
    const chatId = message?.chat?.id;
    if (!chatId || !this.tg.isAllowedChat(chatId)) {
      this.logger.warn(`Order-intake message ignored: chat_not_allowed (chatId suffix=...${String(chatId ?? '').slice(-4)})`);
      return { ok: true, ignored: 'chat_not_allowed' };
    }

    try {
      const text = this.normalizeText(message.text || message.caption || '');
      const hasMedia = (Array.isArray(message.photo) && message.photo.length > 0) || !!message.document?.mime_type?.startsWith('image/');
      if (hasMedia && !text) {
        await this.tg.sendMessage(chatId,
          'Text-only mode: screenshot pathano hoy na.\nScreenshot-er text copy kore ei bot-e pathan.\n' + DYNAMIC_INTAKE_HINT,
          { reply_to_message_id: message.message_id });
        return { ok: true, ignored: 'text_only_media' };
      }
      if (!text) return { ok: true, ignored: 'empty' };

      const isCommand = !!this.resolveCommand(text) || /^\/(status|retry|preview|help|start)\b/i.test(text);
      if (isCommand || message.reply_to_message || this.getPendingEdit(String(chatId))) {
        await this.handleTextCommand(message);
        return { ok: true };
      }

      return await this.handleMessage(message, update.update_id);
    } catch (err: any) {
      return this.handleProcessingError(err, chatId, message.message_id);
    }
  }

  private async handleProcessingError(err: any, chatId: string | number, messageId?: string | number) {
    const reason = String(err?.message || err || 'unknown processing error').slice(0, 300);
    this.logger.error(`Order-intake processing failed for chat ...${String(chatId).slice(-4)} message=${messageId}: ${reason}`);

    if (messageId !== undefined && messageId !== null) {
      try {
        const draft = await this.prisma.orderIntakeDraft.findUnique({
          where: { chatId_messageId: { chatId: String(chatId), messageId: String(messageId) } } as any,
        });
        if (draft && !['APPENDED', 'CANCELLED'].includes(draft.status)) {
          await this.prisma.orderIntakeDraft.update({
            where: { id: draft.id },
            data: { status: 'FAILED' as any, errorMessage: reason },
          });
        }
      } catch (dbErr: any) {
        this.logger.error(`Order-intake failed to persist FAILED draft state: ${dbErr?.message || dbErr}`);
      }
    }

    try {
      await this.tg.sendMessage(chatId,
        `⚠️ Order process korte ekta error hoyeche (${reason.slice(0, 120)}).\nMessage haray ni — /preview diye saved draft dekhun, ba /retry diye abar chalak korun.`,
        { ...(messageId !== undefined ? { reply_to_message_id: Number(messageId) || undefined } : {}) });
    } catch (sendErr: any) {
      this.logger.error(`Order-intake failed to send error notice to operator: ${sendErr?.message || sendErr}`);
    }
    return { ok: false, error: reason };
  }

  /** Resends stored preview + action buttons from DB without calling Gemini. */
  private async sendSavedPreview(draft: any, chatId: string, headerNote?: string): Promise<boolean> {
    const parsed: ParsedOrder = (draft.finalJson && typeof draft.finalJson === 'object')
      ? { ...(draft.finalJson as ParsedOrder) }
      : parseOrderText(draft.rawText || '');
    if (!Array.isArray(parsed.missing)) finalizeParsed(parsed);

    const notes: string[] = [];
    if (headerNote) notes.push(headerNote);
    if (draft.status === 'APPENDED') notes.push('Ei draft already Sheet-e append hoyeche (duplicate add blocked).');
    else if (draft.status === 'CANCELLED') notes.push('Ei draft cancel kora hoyeche (Sheet-e jabe na).');
    else if (parsed.missing.length) notes.push('Missing field ache. Reply diye field add korun (example: Phone: 01...) ba Edit button chapun, tarpor CONFIRM.');
    else notes.push('Sob field pawa geche. Confirm korle Google Sheet e add hobe.');

    const effectiveStatus = draft.status === 'RECEIVED'
      ? (parsed.missing.length ? 'NEEDS_REVIEW' : 'PARSED')
      : draft.status;
    const text = formatOrderPreview(parsed, notes.join('\n'));
    try {
      const res: any = await this.tg.sendMessage(chatId, text, {
        reply_to_message_id: Number(draft.messageId) || undefined,
        reply_markup: this.previewKeyboard(draft.id, false, effectiveStatus),
      });
      return !!(res && res.ok);
    } catch (e: any) {
      this.logger.warn(`Order-intake sendSavedPreview failed draft=${draft.id}: ${e?.message || e}`);
      return false;
    }
  }

  private async handleMessage(message: any, updateId?: number) {
    const chatId = String(message.chat.id);
    const messageId = String(message.message_id);
    const text = this.normalizeText(message.text || message.caption || '');
    const senderId = message.from?.id ? String(message.from.id) : undefined;
    if (!text) return { ok: true, ignored: 'empty' };

    const existing = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any }).catch(() => null);
    if (existing) {
      const previewSent = await this.sendSavedPreview(existing, chatId, 'ℹ️ Ei message er draft agei process hoyeche — draft abar pathano holo:');
      this.logger.log(`order-intake duplicate message=${messageId} draft=${existing.id} previewResent=${previewSent}`);
      return { ok: true, duplicate: true, draftId: existing.id, previewSent };
    }

    const recentDuplicate = await this.prisma.orderIntakeDraft.findFirst({
      where: { chatId, rawText: text, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, status: { notIn: ['CANCELLED', 'FAILED'] as any } },
      orderBy: { createdAt: 'desc' },
    }).catch(() => null);
    if (recentDuplicate) {
      const previewSent = await this.sendSavedPreview(recentDuplicate, chatId, 'ℹ️ Ei order draft agei toiri hoyeche (Sheet-e double entry hobe na):');
      this.logger.log(`order-intake duplicate_text draft=${recentDuplicate.id} previewResent=${previewSent}`);
      return { ok: true, duplicate_text: true, draftId: recentDuplicate.id, previewSent };
    }

    // Pure symbol/dash/emoji lines (., /, ----------) are not orders: skip DB draft & AI cost, give clear hint.
    if (!/[\p{L}\p{N}]/u.test(text)) {
      await this.tg.sendMessage(chatId, 'Eta order text na (shudhu symbol/dash dekha jacche). Full order message copy kore pathan (Name, Phone, Address, Product, Total).');
      return { ok: true, ignored: 'non_order_text' };
    }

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

    let isRaceDuplicate = false;
    const draft = await this.prisma.orderIntakeDraft.create({
      data: {
        updateId: updateId ? BigInt(updateId) : undefined,
        chatId, messageId, senderId,
        rawText: text,
        captionText: message.caption || null,
        status: 'RECEIVED',
      } as any,
    }).catch(async (e: any) => {
      if (String(e?.code) === 'P2002') {
        isRaceDuplicate = true;
        return this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId } } as any });
      }
      throw e;
    });
    if (!draft || isRaceDuplicate) {
      if (draft) {
        const previewSent = await this.sendSavedPreview(draft, chatId, 'ℹ️ Ei message er draft agei process hoyeche — draft abar pathano holo:');
        return { ok: true, duplicate: true, draftId: draft.id, previewSent };
      }
      return { ok: true, duplicate: true };
    }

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
    if (merged.missing.length) notes.push('Missing field ache. Reply diye field add korun (example: Phone: 01...) ba Edit button chapun, tarpor CONFIRM.');
    else notes.push('Sob field pawa geche. Confirm korle Google Sheet e add hobe. Change korle Edit button ba reply diye likho (example: Price: 2600).');

    const preview = formatOrderPreview(merged, notes.join('\n'));
    let sent: any = { ok: false };
    try {
      sent = await this.tg.sendMessage(chatId, preview, { reply_to_message_id: message.message_id, reply_markup: this.previewKeyboard(draft.id, false, status) });
    } catch (e: any) {
      sent = { ok: false, description: e?.message || 'sendMessage threw' };
    }
    if (!sent || !sent.ok) {
      const desc = String(sent?.description || 'unknown send failure').slice(0, 200);
      this.logger.error(`Order-intake PREVIEW DELIVERY FAILED draft=${draft.id} status=${status} reason=${desc} — finalJson is saved in DB; operator can send /preview.`);
      await this.prisma.orderIntakeDraft.update({
        where: { id: draft.id },
        data: { errorMessage: `Preview delivery failed — type /preview (${desc})`.slice(0, 500) },
      }).catch((dbErr: any) => this.logger.error(`Failed to record preview delivery error: ${dbErr?.message || dbErr}`));
      return { ok: true, status, previewSent: false };
    }
    return { ok: true, status, previewSent: true };
  }

  private mergeCaptionAndAi(captionParsed: ParsedOrder, ai: any, rawText: string): ParsedOrder {
    const base: ParsedOrder = { ...captionParsed, rawText: rawText || captionParsed.rawText || '' };
    if (!ai || typeof ai !== 'object') { finalizeParsed(base); return base; }

    const aiItemsRaw = Array.isArray(ai.items) ? ai.items.filter((i: any) => i && String(i.name || '').trim()) : [];
    const aiItems = aiItemsRaw.map((i: any) => ({
      name: String(i.name).trim(),
      qty: this.q(i.qty ?? i.quantity) ?? 1,
      price: this.p(i.price ?? i.line_price ?? i.unit_price ?? i.amount),
    }));

    const aiProduct = aiItems.length > 0
      ? aiItems.map((i: any) => {
          const q = Number(i.qty) || 1;
          return q > 1 ? `${i.name} x${q}` : i.name;
        }).join(', ')
      : this.s(ai.product);

    const aiQtySum = aiItems.length > 0 ? aiItems.reduce((sum: number, i: any) => sum + (Number(i.qty) > 0 ? Number(i.qty) : 1), 0) : undefined;
    const aiQty = aiQtySum ?? this.q(ai.qty ?? ai.quantity ?? ai.qty_total);

    const aiSubtotal = this.p(ai.subtotal);
    const aiDelivery = this.p(ai.delivery_charge ?? ai.delivery ?? ai.shipping_charge);
    const aiTotalPayable = this.p(ai.total_payable ?? ai.total ?? ai.grand_total ?? ai.payable ?? ai.cod_amount ?? ai.amount_to_collect);
    const aiPriceRaw = this.p(ai.price ?? ai.amount);
    // Collectable priority: explicit total_payable > ai.price (if total missing) ; never use subtotal as price.
    const aiCollectable = aiTotalPayable ?? aiPriceRaw;

    const aiParsed: Partial<ParsedOrder> & { items?: any[] } = {
      name: this.s(ai.name),
      phone: this.s(ai.phone),
      address: this.s(ai.address),
      product: aiProduct,
      items: aiItems.length ? aiItems : undefined,
      qty: aiQty,
      price: aiCollectable,
      subtotal: aiSubtotal,
      deliveryCharge: aiDelivery,
      totalPayable: aiTotalPayable ?? aiCollectable,
      orderId: this.s(ai.order_id ?? ai.orderId),
      payment: this.s(ai.payment),
      source: this.s(ai.source),
      note: this.s(ai.note),
    };

    // Dynamic merge: fill missing from AI, but VERIFY money/qty against deterministic signals.
    const merged: ParsedOrder = { ...base, missing: [], confidence: 0, rawText: rawText || base.rawText || '' };

    // identity/product fields: prefer base if valid, else AI
    for (const key of ['name', 'phone', 'address', 'product', 'payment', 'source', 'orderId'] as const) {
      const pv = (base as any)[key];
      const av = (aiParsed as any)[key];
      const hasP = pv !== undefined && pv !== null && String(pv).trim() !== '' && !(key === 'phone' && !/^\+8801[3-9]\d{8}$/.test(String(pv)));
      const hasA = av !== undefined && av !== null && String(av).trim() !== '' && !(key === 'phone' && !/^\+8801[3-9]\d{8}$/.test(String(av)));
      (merged as any)[key] = hasP ? pv : (hasA ? av : pv);
    }

    // items: prefer AI items when they exist, else base items
    const baseItems = Array.isArray((base as any).items) ? (base as any).items : [];
    merged.items = aiItems.length ? aiItems : (baseItems.length ? baseItems : undefined);

    // qty: deterministic sum from items wins; else max of sane values
    const itemQtySum = Array.isArray(merged.items) && merged.items.length > 0
      ? merged.items.reduce((sum: number, i: any) => sum + (Number(i?.qty) > 0 ? Number(i.qty) : 1), 0)
      : undefined;
    const baseQty = Number(base.qty) > 0 ? Number(base.qty) : undefined;
    if (itemQtySum && itemQtySum > 0) {
      merged.qty = itemQtySum;
    } else {
      merged.qty = baseQty ?? (Number(aiParsed.qty) > 0 ? Number(aiParsed.qty) : undefined);
    }

    // money: collectable (total payable) wins. Never let subtotal override a known total payable.
    const baseCollectable = this.p((base as any).totalPayable ?? base.price);
    const baseSubtotal = this.p((base as any).subtotal);
    const baseDelivery = this.p((base as any).deliveryCharge);
    const hasExplicitBaseTotal = this.p((base as any).totalPayable) !== undefined;

    merged.subtotal = baseSubtotal ?? aiSubtotal;
    merged.deliveryCharge = baseDelivery ?? aiDelivery;
    merged.totalPayable = hasExplicitBaseTotal ? baseCollectable : (aiTotalPayable ?? baseCollectable ?? aiCollectable);
    merged.price = merged.totalPayable ?? baseCollectable ?? aiCollectable;

    // Guard: if AI gave a price equal to subtotal but we know a different total payable, keep total payable.
    if (merged.totalPayable && aiPriceRaw && merged.subtotal && aiPriceRaw === merged.subtotal && merged.totalPayable !== aiPriceRaw) {
      merged.price = merged.totalPayable;
    }
    // Guard: if only one money exists and it matches subtotal while delivery exists, total likely subtotal+delivery; prefer AI/explicit total only.
    // (no guess if ambiguous)

    // note merge
    const notes: string[] = [];
    const pushNote = (v: any) => { const s = this.s(v); if (s && !notes.some((n) => n.toLowerCase() === s.toLowerCase())) notes.push(s); };
    pushNote(base.note);
    pushNote(aiParsed.note);
    // auto-correction markers for auditability
    if (aiPriceRaw && merged.price && aiPriceRaw !== merged.price) pushNote(`auto-corrected price ${aiPriceRaw}->${merged.price} (collectable)`);
    if (aiParsed.qty && merged.qty && Number(aiParsed.qty) !== Number(merged.qty)) pushNote(`auto-corrected qty ${aiParsed.qty}->${merged.qty} (total units)`);
    merged.note = notes.join(' | ') || undefined;

    if (!merged.source) merged.source = 'Meta';
    if (merged.phone) merged.phone = merged.phone; // normalized in finalize
    if (!merged.rawText && ai.raw_text) merged.rawText = String(ai.raw_text).slice(0, 1000);

    finalizeParsed(merged);
    // if AI was unreliable, keep confidence conservative
    const aiConf = Math.max(0, Math.min(1, Number(ai.confidence) || 0));
    const aiMissing = Array.isArray(ai.missing_fields) ? ai.missing_fields.length : 0;
    if ((aiConf > 0 && aiConf < 0.7) || aiMissing > 0) {
      merged.confidence = Number(Math.min(merged.confidence, aiConf || merged.confidence).toFixed(2));
    }
    return merged;
  }

  private s(v: any) { return (v === undefined || v === null) ? undefined : String(v).trim() || undefined; }
  private q(v: any) { if (v === undefined || v === null || v === '') return undefined; const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined; }
  private p(v: any) { if (v === undefined || v === null || v === '') return undefined; const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : undefined; }

  private parseExplicitEdit(text: string): Record<string, any> {
    const out: Record<string, any> = {};
    const editable = ['name', 'phone', 'address', 'product', 'qty', 'price', 'subtotal', 'deliveryCharge', 'orderId', 'payment', 'source', 'note'];
    for (const raw of text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      const m = raw.match(/^\s*[\u2022\u00B7\u25CF\u25AA\u25E6*\-.\s\d)]*([A-Za-z][A-Za-z \/#()._-]{1,40})\s*:\s*(.+)$/);
      if (!m) continue;
      const field = canonicalFieldKey(m[1]);
      if (editable.includes(field)) out[field] = m[2].trim();
    }
    if (Object.keys(out).length) return out;
    // free-form deterministic fallback (only when no labeled line exists)
    const phone = text.match(/(?:\+?88)?01[3-9]\d{8}/);
    if (phone) out.phone = phone[0];
    const money = text.match(/(?:total\s*payable|cod|payable|total|amount|price|bdt|tk|taka|\u09F3)\s*[:\-]?\s*(?:bdt|tk|taka|\u09F3)?\s*([\d,]+(?:\.\d+)?)/i)
      || text.match(/([\d,]+(?:\.\d+)?)\s*(?:bdt|tk|taka|\u09F3|\/-)/i);
    if (money) out.price = money[1];
    const qty = text.match(/\b(?:qty|quantity|total)\s*(?:to\s*)?(\d{1,3})\b/i) || text.match(/\b(\d{1,3})\s*(?:pcs|pieces?|units?)\b/i);
    if (qty) out.qty = qty[1];
    return out;
  }

  private normalizePatchSet(set: any): Partial<ParsedOrder> & { items?: OrderLineItem[] } {
    const out: any = {};
    for (const [k, v] of Object.entries(set || {})) {
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const field = canonicalFieldKey(k);
      switch (field) {
        case 'name': out.name = sanitizeCell(String(v), 100); break;
        case 'phone': { const p = normalizePhone(String(v)); if (isValidBdPhone(p)) out.phone = p; break; }
        case 'address': out.address = sanitizeCell(String(v), 500); break;
        case 'product': out.product = sanitizeCell(String(v), 300); break;
        case 'qty': { const n = this.q(v); if (n) { out.qty = n; out.qtyOverride = true; } break; }
        case 'price': { const p = this.p(v) ?? normalizePrice(v as any); if (p) { out.price = p; out.totalPayable = p; } break; }
        case 'subtotal': { const p = this.p(v) ?? normalizePrice(v as any); if (p) out.subtotal = p; break; }
        case 'deliveryCharge': { const p = this.p(v) ?? normalizePrice(v as any); if (p) out.deliveryCharge = p; break; }
        case 'orderId': out.orderId = sanitizeCell(String(v), 80); break;
        case 'payment': out.payment = sanitizeCell(String(v), 60); break;
        case 'source': out.source = sanitizeCell(String(v), 60); break;
        case 'note': out.note = sanitizeCell(String(v), 500); break;
        case 'items': {
          if (Array.isArray(v)) {
            const items = v
              .filter((i: any) => i && String(i.name || '').trim())
              .map((i: any) => ({
                name: sanitizeCell(String(i.name), 200),
                qty: this.q(i.qty ?? i.quantity) ?? 1,
                price: this.p(i.price ?? i.line_price ?? i.unit_price ?? i.amount),
              }))
              .filter((i: OrderLineItem) => i.name.length > 1);
            if (items.length) out.items = items;
          }
          break;
        }
      }
    }
    return out;
  }

  private async applySemanticPatch(existing: ParsedOrder, patchText: string) {
    let rawSet: any = {};
    let unset: string[] = [];
    let patchAiError: string | null = null;
    try {
      if (typeof (this.gemini as any).extractPatch === 'function') {
        const aiPatch = await (this.gemini as any).extractPatch(patchText);
        if (aiPatch && typeof aiPatch === 'object') {
          rawSet = aiPatch.set && typeof aiPatch.set === 'object' ? aiPatch.set : {};
          unset = Array.isArray(aiPatch.unset) ? aiPatch.unset.map((x: any) => canonicalFieldKey(String(x))) : [];
        }
      }
    } catch (e: any) {
      patchAiError = e?.message || 'gemini_patch_error';
      this.logger.warn(`gemini extractPatch failed, using deterministic edit fallback: ${patchAiError}`);
    }
    if (Object.keys(rawSet).length === 0 && unset.length === 0) {
      rawSet = this.parseExplicitEdit(patchText);
    }

    const set = this.normalizePatchSet(rawSet);
    const effectiveUnset = unset.filter((f) => f !== 'rawText' && f !== 'missing' && f !== 'confidence');
    if (Object.keys(set).length === 0 && effectiveUnset.length === 0) return null;

    const next: ParsedOrder = {
      ...existing,
      items: Array.isArray(existing.items) ? existing.items.map((i) => ({ ...i })) : undefined,
    };
    const changes: string[] = [];
    for (const [k, v] of Object.entries(set)) {
      const key = k as keyof ParsedOrder;
      const before = (next as any)[key];
      const after = (v as any);
      if (key === 'qtyOverride') { (next as any)[key] = after; continue; }
      if (JSON.stringify(before) !== JSON.stringify(after)) changes.push(`${k}: ${before ?? '-'} -> ${after}`);
      (next as any)[key] = after;
    }
    for (const field of effectiveUnset) {
      if ((next as any)[field] !== undefined) changes.push(`${field}: removed`);
      delete (next as any)[field];
      if (field === 'qty') delete next.qtyOverride;
    }

    // qty consistency: explicit qty override wins; otherwise items define total qty
    if (!set.qty && !effectiveUnset.includes('qty')) {
      if (set.items) delete next.qtyOverride;
      else if (next.qtyOverride && !existing.qtyOverride) delete next.qtyOverride;
    }
    // money consistency: delivery/subtotal edit recalculates total payable unless operator set price explicitly
    if (next.subtotal !== undefined && next.deliveryCharge !== undefined) {
      const expected = Number(next.subtotal) + Number(next.deliveryCharge);
      if (!set.price && next.price !== undefined && Math.abs(expected - Number(next.price)) > 0.01) {
        const beforePrice = next.price;
        next.price = expected;
        next.totalPayable = expected;
        changes.push(`price: ${beforePrice} -> ${expected} (auto-recalculated)`);
      } else if (set.price && Math.abs(expected - Number(next.price)) > 0.01) {
        const audit = `price override (subtotal+delivery=${expected})`;
        next.note = next.note ? `${next.note} | ${audit}` : audit;
      }
    }
    // refresh stale meta note segments when their source field changed
    const metaByKey: Record<string, string> = {
      orderId: 'Order ID:', deliveryCharge: 'Delivery:', subtotal: 'Subtotal:', price: 'Total Payable:',
    };
    const changedMetaKeys = Array.from(new Set([...Object.keys(set), ...effectiveUnset])).filter((k) => metaByKey[k]);
    if (changedMetaKeys.length && next.note) {
      const prefixes = changedMetaKeys.map((k) => metaByKey[k].toLowerCase());
      next.note = next.note.split('|').map((s) => s.trim())
        .filter((s) => !prefixes.some((p) => s.toLowerCase().startsWith(p)))
        .join(' | ') || undefined;
      const freshMeta: string[] = [];
      if (changedMetaKeys.includes('orderId') && next.orderId) freshMeta.push(`Order ID: ${next.orderId}`);
      if (changedMetaKeys.includes('deliveryCharge') && next.deliveryCharge !== undefined) freshMeta.push(`Delivery: ${next.deliveryCharge}`);
      if (changedMetaKeys.includes('subtotal') && next.subtotal !== undefined) freshMeta.push(`Subtotal: ${next.subtotal}`);
      if (freshMeta.length) next.note = next.note ? `${next.note} | ${freshMeta.join(' | ')}` : freshMeta.join(' | ');
    }
    if (changes.length) {
      const audit = `edited: ${changes.join(', ')}`.slice(0, 300);
      next.note = next.note ? `${next.note} | ${audit}` : audit;
    }
    const auditText = `${(existing.rawText || '').slice(0, 5000)}\n[edit ${new Date().toISOString()}] ${patchText.slice(0, 1000)}`;
    next.rawText = auditText;
    return { next: this.cleanFields(next), changes, set, auditText };
  }

  private async applyEdit(draft: any, patchText: string, chatId: string, replyToMessageId?: number) {
    const existing = (draft.finalJson as ParsedOrder) || parseOrderText(draft.rawText || '');
    const applied = await this.applySemanticPatch(existing, patchText);
    const final = applied ? applied.next : this.cleanFields(existing);
    const status = final.missing.length ? 'NEEDS_REVIEW' : 'PARSED';
    await this.prisma.orderIntakeDraft.update({
      where: { id: draft.id },
      data: {
        rawText: applied?.auditText ?? (draft.rawText || ''),
        extractedJson: { ...(draft.extractedJson || {}), edited: true, lastPatchText: patchText, lastPatch: applied?.set ?? {} } as any,
        finalJson: final as any,
        confidence: new Prisma.Decimal(Number.isFinite(final.confidence) ? final.confidence : 0),
        status: status as any,
        errorMessage: final.missing.length ? `Missing: ${final.missing.join(', ')}` : null,
      },
    });
    this.pendingEdit.delete(chatId);
    const header = applied
      ? `Draft updated.${applied.changes.length ? `\nChanged: ${applied.changes.join(' | ')}` : ''}`
      : 'Kono change pawa gailo na. Reply diye likho (example: Price: 2600 / Qty: 3 / Address: ...).';
    const preview = formatOrderPreview(final, final.missing.length
      ? 'Missing field ache. Reply diye field add korun ba Edit button chapun, tarpor CONFIRM.'
      : 'Sob field pawa geche. Confirm korle Google Sheet e add hobe.');
    await this.tg.sendMessage(chatId, `${header}\n\n${preview}`, {
      reply_to_message_id: replyToMessageId || Number(draft.messageId),
      reply_markup: this.previewKeyboard(draft.id, false, status),
    });
    return { ok: !!applied, status };
  }

  private async applySheetEdit(draft: any, patchText: string, chatId: string, replyToMessageId?: number) {
    const range = String(draft.sheetRowHash || '');
    if (!/^[A-Za-z0-9_ ]+![A-Z]+\d+:[A-Z]+\d+$/.test(range)) {
      await this.tg.sendMessage(chatId, 'Sheet row reference pawa jay ni; /status dekhe check korun.');
      return { ok: false };
    }
    const existing = (draft.finalJson as ParsedOrder) || parseOrderText(draft.rawText || '');
    const applied = await this.applySemanticPatch(existing, patchText);
    if (!applied) {
      await this.tg.sendMessage(chatId, 'Kono change pawa gailo na. Likho (example: Price: 2600 / Qty: 3 / Delivery: 80 / Address: ...).', {
        reply_markup: this.previewKeyboard(draft.id, false, 'APPENDED'),
      });
      return { ok: false };
    }
    const history = Array.isArray((draft.extractedJson as any)?.sheetEditHistory)
      ? (draft.extractedJson as any).sheetEditHistory : [];
    try {
      const ref = await this.sheets.updateRow(range, applied.next, {
        status: 'CONFIRMED',
        confidence: Number(draft.confidence || applied.next.confidence || 0),
        editCount: history.length + 1,
        lastEditedAt: new Date().toISOString(),
      });
      await this.prisma.orderIntakeDraft.update({
        where: { id: draft.id },
        data: {
          rawText: applied.auditText,
          extractedJson: {
            ...(draft.extractedJson || {}),
            sheetEdited: true,
            sheetEditHistory: [...history, { at: new Date().toISOString(), patchText, changes: applied.changes }],
          } as any,
          finalJson: applied.next as any,
          confidence: new Prisma.Decimal(Number.isFinite(applied.next.confidence) ? applied.next.confidence : 0),
          sheetRowHash: String(ref).slice(0, 100),
          errorMessage: null,
        },
      });
      this.pendingEdit.delete(chatId);
      const preview = formatOrderPreview(applied.next, `Sheet row ${ref} updated. Confirm korar dorkar nai.`);
      await this.tg.sendMessage(chatId, `✅ Sheet row ${ref} updated.\nChanged: ${applied.changes.join(' | ')}\n\n${preview}`, {
        reply_to_message_id: replyToMessageId || Number(draft.messageId),
        reply_markup: this.previewKeyboard(draft.id, false, 'APPENDED'),
      });
      return { ok: true, ref };
    } catch (e: any) {
      this.logger.warn(`sheet row update failed draft=${draft.id}: ${e?.message || e}`);
      await this.tg.sendMessage(chatId, `❌ Sheet update fail: ${e?.message || 'unknown error'}. Again likho ba Void korun.`, {
        reply_markup: this.previewKeyboard(draft.id, false, 'APPENDED'),
      });
      return { ok: false };
    }
  }

  private async voidDraft(draft: any, chatId: string) {
    const range = String(draft.sheetRowHash || '');
    if (!/^[A-Za-z0-9_ ]+![A-Z]+\d+:[A-Z]+\d+$/.test(range)) {
      await this.tg.sendMessage(chatId, 'Sheet row reference pawa jay ni; /status dekhe check korun.');
      return;
    }
    if (String((draft.extractedJson as any)?.voided || '').length) {
      await this.tg.sendMessage(chatId, 'Ei row already VOID hoyeche.');
      return;
    }
    try {
      const ref = await this.sheets.voidRow(range, 'operator void from Telegram');
      await this.prisma.orderIntakeDraft.update({
        where: { id: draft.id },
        data: { status: 'CANCELLED', errorMessage: `VOIDED ${ref}`, extractedJson: { ...(draft.extractedJson || {}), voided: ref } as any },
      });
      this.pendingEdit.delete(chatId);
      await this.tg.sendMessage(chatId, `⛔ Sheet row ${ref}-e VOID mark hoyeche. Ekhon ekhi Order ID abar pathale notun row add hobe.`);
    } catch (e: any) {
      this.logger.warn(`sheet void failed draft=${draft.id}: ${e?.message || e}`);
      await this.tg.sendMessage(chatId, `❌ Void fail: ${e?.message || 'unknown error'}`);
    }
  }

  async handleTextCommand(message: any) {
    const chatId = String(message.chat?.id);
    if (!this.tg.isAllowedChat(chatId)) return;
    const text = this.normalizeText(message.text || '');
    if (!text) return;
    const lower = text.toLowerCase();
    const command = this.resolveCommand(text);
    if (command || lower.startsWith('/')) this.pendingEdit.delete(chatId);

    if (lower.startsWith('/status')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (!last) { await this.tg.sendMessage(chatId, 'No draft found.'); return; }
      const row = last.sheetRowHash ? `\nSheet Row: ${last.sheetRowHash}` : '';
      const actions = this.allowedActions(last.status).map((a) => ACTION_RULES[a].label ? ACTION_RULES[a].label!(last.status) : a).join(' ');
      await this.tg.sendMessage(chatId, `Last draft\nID: ${last.id}\nStatus: ${last.status}${row}\nMissing: ${((last.finalJson as any)?.missing || []).join(', ') || 'none'}\nActions: ${actions || 'none'}\nError: ${last.errorMessage || '-'}\n\nPreview abar pathate /preview likho.`);
      return;
    }

    if (/^\/preview\b/i.test(text) || lower === 'preview' || command === 'preview') {
      const arg = text.replace(/^\/preview\b/i, '').replace(/^preview\b/i, '').trim();
      let draft: any = null;
      if (arg) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(arg)) {
          draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: arg } } as any).catch(() => null);
          if (draft && String(draft.chatId) !== chatId) draft = null;
        } else if (/^[A-Za-z0-9-]{3,36}$/.test(arg)) {
          draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, id: { startsWith: arg } as any } as any, orderBy: { createdAt: 'desc' } }).catch(() => null);
          if (draft && String(draft.chatId) !== chatId) draft = null;
        }
      }
      if (!draft && message.reply_to_message?.message_id) {
        draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(message.reply_to_message.message_id) } } as any }).catch(() => null);
      }
      if (!draft && !arg) {
        draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      }
      if (!draft) {
        await this.tg.sendMessage(chatId, 'Draft khuje paini. Order text pathan, ba /preview diye last draft dekho, ba /status dekho.');
        return;
      }
      await this.sendSavedPreview(draft, chatId, 'Preview resend (AI call chara, DB theke):');
      return;
    }

    if (lower.startsWith('/retry')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ACTION_RULES.retry.statuses as any } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (!last) { await this.tg.sendMessage(chatId, 'Retry korar moto draft nai.'); return; }
      if (last.status === 'FAILED') { await this.confirmDraft(last.id, chatId); return; }
      if (last.status === 'CONFIRMED') { await this.confirmDraft(last.id, chatId, true); return; }
      await this.reextractDraft(last, chatId);
      return;
    }

    if (command === 'confirm' || command === 'cancel') {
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

    if (command === 'void') {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: 'APPENDED' as any }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      if (!last) { await this.tg.sendMessage(chatId, 'Void korar moto appended order nai.'); return; }
      await this.voidDraft(last, chatId);
      return;
    }

    const pendingId = this.getPendingEdit(chatId);
    const replyTo = message.reply_to_message?.message_id;
    const isEditContext = !!pendingId || (replyTo !== undefined && !lower.startsWith('/'));
    if (isEditContext) {
      let draft: any = pendingId
        ? await this.prisma.orderIntakeDraft.findUnique({ where: { id: pendingId } } as any).catch(() => null)
        : null;
      if (!draft && replyTo) {
        draft = await this.prisma.orderIntakeDraft.findUnique({ where: { chatId_messageId: { chatId, messageId: String(replyTo) } } as any }).catch(() => null);
      }
      if (!draft) {
        draft = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId, status: { in: ['PARSED', 'NEEDS_REVIEW', 'FAILED', 'APPENDED'] as any } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      }
      if (draft) {
        if (draft.status === 'APPENDED') {
          await this.applySheetEdit(draft, text, chatId, replyTo ? Number(replyTo) : undefined);
        } else if (this.isEditableStatus(draft.status)) {
          await this.applyEdit(draft, text, chatId, replyTo ? Number(replyTo) : undefined);
        } else {
          await this.tg.sendMessage(chatId, 'Ei draft edit kora jabe na.');
        }
        return;
      }
    }

    if (/name\s*:|phone\s*:|address\s*:|product\s*:|price\s*:/i.test(text)) {
      await this.handleMessage(message, undefined);
      return;
    }

    if (command === 'help' || command === 'start' || lower.startsWith('/help') || lower.startsWith('/start')) {
      const last = await this.prisma.orderIntakeDraft.findFirst({ where: { chatId }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      await this.tg.sendMessage(chatId, this.helpText(last?.status));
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
    await this.tg.sendMessage(chatId, 'Re-extract complete.\n\n' + preview, { reply_markup: this.previewKeyboard(draft.id, false, status) });
  }

  async confirmDraft(draftId: string, chatId: string, allowStuck = false) {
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
    const claim = await this.prisma.orderIntakeDraft.updateMany({
      where: {
        id: draft.id,
        ...(allowStuck
          ? { OR: [
              { status: { notIn: ['APPENDED', 'CANCELLED', 'CONFIRMED'] } as any },
              { status: 'CONFIRMED', updatedAt: { lt: new Date(Date.now() - 120000) } },
            ] }
          : { status: { notIn: ['APPENDED', 'CANCELLED', 'CONFIRMED'] } as any }),
      },
      data: { status: 'CONFIRMED' } as any,
    });
    if (claim.count === 0) {
      const fresh = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draft.id } }).catch(() => null);
      await this.tg.sendMessage(chatId, fresh?.status === 'APPENDED' ? 'Already appended (duplicate blocked).' : 'Confirm already in progress. Please wait.');
      return;
    }
    try {
      const ref = await this.sheets.appendOrder(parsed, { messageId: draft.messageId, chatId: draft.chatId, status: 'CONFIRMED', confidence: Number(draft.confidence || parsed.confidence || 0) });
      if (ref && typeof ref === 'object' && (ref as any).duplicate) {
        await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'CANCELLED', errorMessage: String((ref as any).reason) } });
        await this.tg.sendMessage(chatId, `⚠️ ${(ref as any).reason}`);
        return;
      }
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'APPENDED', sheetRowHash: String(ref).slice(0, 100), errorMessage: null } });
      await this.tg.sendMessage(chatId, `✅ Google Sheet e append hoyeche. (${String(ref)})`, { reply_markup: this.previewKeyboard(draft.id, false, 'APPENDED') });
    } catch (e: any) {
      this.logger.warn(`sheet append failed draft=${draft.id}: ${e?.message || e}`);
      await this.prisma.orderIntakeDraft.update({ where: { id: draft.id }, data: { status: 'FAILED', errorMessage: e?.message || 'Sheet append failed' } });
      await this.tg.sendMessage(chatId, `❌ Sheet append failed: ${e?.message || 'unknown error'}. Reply CONFIRM ba /retry korun.`, { reply_markup: this.previewKeyboard(draft.id) });
    }
  }

  async cancelDraft(draftId: string, chatId: string) {
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(() => null);
    if (draft?.status === 'APPENDED') { await this.tg.sendMessage(chatId, 'Already appended, cancel kora jabe na. Sheet row bad dite Void chapun ba `void` likho.'); return; }
    await this.prisma.orderIntakeDraft.update({ where: { id: draftId }, data: { status: 'CANCELLED' } }).catch(() => null);
    await this.tg.sendMessage(chatId, 'Draft cancelled. No row added.');
  }

  private async handleCallback(callback: any) {
    const chatId = String(callback.message?.chat?.id);
    if (!this.tg.isAllowedChat(chatId)) return;
    const data = String(callback.data || '');
    const id = callback.id;
    const [action, draftId] = data.split(':');
    if (!draftId || !(action in ACTION_RULES) || !ACTION_RULES[action as ActionName].label) {
      await this.tg.answerCallbackQuery(id, 'Unknown action');
      return;
    }
    const draft = await this.prisma.orderIntakeDraft.findUnique({ where: { id: draftId } }).catch(() => null);
    if (!draft || String(draft.chatId) !== String(chatId)) {
      await this.tg.answerCallbackQuery(id, 'Draft not found');
      return;
    }
    if (!this.allowedActions(draft.status).includes(action as ActionName)) {
      await this.tg.answerCallbackQuery(id, 'Action not available for this status');
      return;
    }
    const msgId = callback.message?.message_id;
    if (msgId) await this.tg.editMessageReplyMarkup(chatId, Number(msgId));
    if (action === 'cancel') {
      this.pendingEdit.delete(chatId);
      await this.tg.answerCallbackQuery(id, 'Cancelling...');
      await this.cancelDraft(draftId, chatId);
    } else if (action === 'void') {
      await this.tg.answerCallbackQuery(id, 'Voiding sheet row...');
      await this.voidDraft(draft, chatId);
    } else if (action === 'edit') {
      this.setPendingEdit(chatId, draftId);
      await this.tg.answerCallbackQuery(id, 'Edit mode on');
      await this.tg.sendMessage(chatId,
        draft.status === 'APPENDED'
          ? 'Edit mode (Sheet row update): ki change korbo likho (example: Price: 2600 / Qty: 3 / Delivery: 80 / Address: ...). Reply diye-o change korte paro.'
          : 'Edit mode: ki change korbo likho (example: Price: 2600 / Qty: 3 / Qty: 3 pcs / Address: ... / Blue Serum x2). Reply diye-o change korte paro.',
        { reply_to_message_id: msgId ? Number(msgId) : undefined });
    } else if (action === 'retry') {
      await this.tg.answerCallbackQuery(id, 'Re-extracting...');
      await this.reextractDraft(draft, chatId);
    } else {
      this.pendingEdit.delete(chatId);
      await this.tg.answerCallbackQuery(id, 'Confirming...');
      await this.confirmDraft(draftId, chatId);
    }
  }
}
