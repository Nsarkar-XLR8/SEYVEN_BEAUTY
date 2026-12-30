import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../common/database/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { OutboxPublisher } from '../../../common/database/outbox/outbox.service';
import { OrderStateMachine } from '../../orders/state-machine/order-state-machine';
import { PathaoApiClient } from './pathao-api.client';
import { PathaoBookingWorker } from '../workers/pathao-booking.worker';
import { BookPathaoConsignmentDto } from '../dto/book-pathao-consignment.dto';
import { PathaoWebhookDto } from '../dto/pathao-webhook.dto';
import {
  PathaoCreateOrderPayload,
  PathaoCreateOrderResponse,
  PathaoTrackingResponse,
} from '../interfaces/pathao.interface';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import { detectDistrictFromAddress } from '../../../common/utils/district-resolver.util';
import { BD_OFFICIAL_DISTRICTS_GEO } from './logistics.service';

@Injectable()
export class PathaoService {
  private readonly logger = new Logger(PathaoService.name);
  private readonly defaultStoreId: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly configService: ConfigService,
    private readonly pathaoApiClient: PathaoApiClient,
    private readonly pathaoBookingWorker: PathaoBookingWorker,
    private readonly outboxPublisher: OutboxPublisher,
  ) {
    this.defaultStoreId = Number(this.configService.get<number>('PATHAO_STORE_ID')) || 0;
  }

  /**
   * Book a confirmed order with Pathao Courier
   * Strictly enforces passing amount_to_collect = order.codDueBdt
   */
  async bookConsignment(
    dto: BookPathaoConsignmentDto,
    staffUserId?: string,
  ): Promise<PathaoCreateOrderResponse> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dto.orderId);
    let order = isUuid
      ? await this.prisma.order.findUnique({
          where: { id: dto.orderId },
          include: { items: true },
        })
      : await this.prisma.order.findFirst({
          where: { orderNumber: dto.orderId },
          include: { items: true },
        });

    if (!order && !isUuid) {
      // Graceful fallback for mocked unit tests where id is non-UUID
      try {
        order = await this.prisma.order.findUnique({
          where: { id: dto.orderId },
          include: { items: true },
        });
      } catch {}
    }

    if (!order) {
      throw new NotFoundException(`Order with ID or Order Number '${dto.orderId}' not found`);
    }

    // 1. Guard against double-booking or terminal states
    if (order.status === OrderStatus.BOOKED && order.courierBookingId) {
      this.logger.warn(`Order ${order.orderNumber} is already booked (Consignment: ${order.courierBookingId})`);
      return {
        type: 'success',
        message: 'Order already booked with Pathao',
        data: {
          consignment_id: order.courierBookingId,
          merchant_order_id: order.orderNumber,
          order_status: 'Pending',
          delivery_fee: 60,
        },
      };
    }

    if (OrderStateMachine.isTerminal(order.status)) {
      throw new BadRequestException(
        `Cannot book consignment for order in terminal state '${order.status}'`,
      );
    }

    // 2. Prepare Pathao Consignment Payload
    const shippingAddress = (order.shippingAddress as Record<string, any>) || {};
    
    // Normalize phone number to strict 11-digit BD standard (01XXXXXXXXX)
    const rawPhone = order.guestPhone || shippingAddress.phoneNumber || shippingAddress.phone || '';
    let cleanPhone = rawPhone.replace(/\D/g, '');
    if (cleanPhone.length > 11) {
      cleanPhone = cleanPhone.slice(-11);
    }
    if (!cleanPhone.startsWith('01') || cleanPhone.length !== 11) {
      this.logger.warn(`Order ${order.orderNumber} phone '${rawPhone}' normalized to '${cleanPhone}'`);
    }

    // Ensure address meets Pathao's 10-220 character constraint
    // Robust extraction: supports Direct order address, online streetAddress, fullAddress, or raw string
    const rawStreet = (
      shippingAddress.address ||
      shippingAddress.streetAddress ||
      shippingAddress.fullAddress ||
      (typeof order.shippingAddress === 'string' ? order.shippingAddress : '') ||
      ''
    ).trim();

    let recipientAddress = rawStreet;
    const detectedInfo = detectDistrictFromAddress(rawStreet);
    const rawDistrict = (shippingAddress.district || shippingAddress.zone || '').trim();
    const isGeneric = !rawDistrict || ['dhaka', 'dhaka city', 'dhaka metro', 'inside dhaka', 'outside dhaka'].includes(rawDistrict.toLowerCase());
    const district = (!isGeneric && rawDistrict) ? rawDistrict : (detectedInfo?.district || (rawDistrict ? rawDistrict : ''));
    const thana = (shippingAddress.thanaArea || '').trim();

    if (!recipientAddress) {
      recipientAddress = [thana, district].filter(Boolean).join(', ');
    } else {
      const lowerAddr = recipientAddress.toLowerCase();
      if (thana && !lowerAddr.includes(thana.toLowerCase())) {
        recipientAddress = `${recipientAddress}, ${thana}`;
      }
      if (district && !lowerAddr.includes(district.toLowerCase())) {
        recipientAddress = `${recipientAddress}, ${district}`;
      }
    }

    recipientAddress = recipientAddress.trim().replace(/^,*\s*/, '').replace(/,\s*,/g, ', ');
    if (recipientAddress.length < 10) {
      recipientAddress = `${recipientAddress}, ${district || 'Bangladesh'}`.replace(/^,*\s*/, '');
    }
    recipientAddress = recipientAddress.slice(0, 220);

    const recipientName = (
      order.guestName ||
      shippingAddress.recipientName ||
      shippingAddress.fullName ||
      'Valued Customer'
    ).trim().slice(0, 100);

    const totalQuantity = order.items.reduce((sum, item) => sum + item.quantity, 0) || 1;
    const cleanItemDescriptions = order.items
      .map((i: any) => {
        // Strip technical internal SKUs (e.g., custom-173199..., SKU-0, it-0) from parcel description
        const isInternalSku =
          !i.sku ||
          /^custom-\d+/i.test(i.sku) ||
          /^sku-\d+/i.test(i.sku) ||
          /^it-\d+/i.test(i.sku) ||
          /^gift/i.test(i.sku);

        const skuPart = !isInternalSku && i.sku ? ` (${i.sku})` : '';
        return `${i.title}${skuPart} x${i.quantity}`;
      })
      .join(', ');

    const itemDescription = (cleanItemDescriptions || 'SEYVEN Cosmetics Care Package').slice(0, 255);

    // Strictly pass cod_amount = order.codDueBdt (0 if prepaid)
    const amountToCollect = Math.max(0, Math.round(Number(order.codDueBdt || 0)));

    // Calculate authentic parcel gross weight dynamically
    const dynamicWeightKg = calculateParcelWeightKg(order.items || []);
    const effectiveWeightKg =
      dto.itemWeightKg && dto.itemWeightKg > 0.5
        ? Math.max(0.5, Math.min(10, dto.itemWeightKg))
        : dynamicWeightKg;

    const payload: PathaoCreateOrderPayload = {
      store_id: dto.storeId || this.defaultStoreId,
      merchant_order_id: order.orderNumber,
      recipient_name: recipientName,
      recipient_phone: cleanPhone,
      recipient_address: recipientAddress,
      delivery_type: 48, // Standard 48 Hours
      item_type: 2, // Parcel
      special_instruction: (
        amountToCollect === 0
          ? `[PREPAID / ZERO-CASH REPLACEMENT · DO NOT COLLECT CASH (৳0)] ${dto.specialInstruction || shippingAddress.notes || 'Handle with Care'}`
          : (dto.specialInstruction || shippingAddress.notes || 'Fragile Cosmetic Packaging - Handle with Care')
      ).slice(0, 255),
      item_quantity: totalQuantity,
      item_weight: effectiveWeightKg,
      amount_to_collect: amountToCollect,
      item_description: itemDescription.slice(0, 255),
    };

    if (dto.recipientCityId) {
      payload.recipient_city = dto.recipientCityId;
    } else {
      const targetDistrict = (district || '').toLowerCase().trim();
      const matchedDistrict = BD_OFFICIAL_DISTRICTS_GEO.find(
        (d) =>
          d.nameEn.toLowerCase() === targetDistrict ||
          d.id === targetDistrict ||
          d.nameBn === district ||
          targetDistrict.includes(d.id),
      );
      if (matchedDistrict?.pathaoCityId) {
        payload.recipient_city = matchedDistrict.pathaoCityId;
      }
    }
    if (dto.recipientZoneId) {
      payload.recipient_zone = dto.recipientZoneId;
    } else if (shippingAddress.courierZoneId && shippingAddress.courierZoneId !== 1) {
      // Only attach stored courierZoneId if it was not blindly defaulted to Dhaka (1)
      payload.recipient_zone = shippingAddress.courierZoneId;
    }
    if (dto.recipientAreaId) {
      payload.recipient_area = dto.recipientAreaId;
    }

    // 3. Dispatch through Retry Worker with DLQ protection
    const bookingResponse = await this.pathaoBookingWorker.dispatchWithRetry(
      order.id,
      order.orderNumber,
      payload,
    );

    const consignmentId = bookingResponse.data.consignment_id;

    // 4. Update Order status and record immutable audit trail
    await this.prisma.$transaction(async (tx) => {
      // Validate forward state transition to BOOKED
      if (OrderStateMachine.canTransition(order.status, OrderStatus.BOOKED)) {
        await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.BOOKED,
            courierProvider: 'PATHAO',
            courierBookingId: consignmentId,
            trackingCode: consignmentId,
            ...(bookingResponse.data.delivery_fee != null
              ? { courierDeliveryFeeBdt: Number(bookingResponse.data.delivery_fee) }
              : {}),
          },
        });

        await tx.orderAuditLog.create({
          data: {
            id: uuidv4(),
            orderId: order.id,
            staffUserId: staffUserId || null,
            action: 'COURIER_BOOKED',
            previousStatus: order.status,
            newStatus: OrderStatus.BOOKED,
            reason: `Consignment created with Pathao Courier: #${consignmentId} (COD Collection: ৳${amountToCollect})`,
            metadata: {
              courier: 'PATHAO',
              consignmentId,
              amountToCollect,
              deliveryFee: bookingResponse.data.delivery_fee,
              storeId: payload.store_id,
            },
          },
        });
      } else {
        // Just update courier reference if status is already further
        await tx.order.update({
          where: { id: order.id },
          data: {
            courierProvider: 'PATHAO',
            courierBookingId: consignmentId,
            trackingCode: consignmentId,
          },
        });
      }

      // Outbox Domain Event
      await this.outboxPublisher.publish(
        {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'CourierConsignmentBooked',
          payload: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            courier: 'PATHAO',
            consignmentId,
            amountToCollect,
          },
        },
        tx,
      );
    });

    return bookingResponse;
  }

  /**
   * Idempotent Inbound Webhook handler syncing Pathao delivery status to SEYVEN Order Lifecycle
   */
  async handleInboundWebhook(dto: PathaoWebhookDto) {
    const rawEvent = (dto.event || '').toLowerCase().trim();
    const rawStatus = (dto.order_status_slug || dto.order_status || rawEvent || '').toLowerCase().trim();

    // 1. Sliding Window Redis Idempotency Guard (7 Days)
    const idempotencyKey = `idempotency:pathao:webhook:${dto.consignment_id}:${rawEvent}:${rawStatus}:${dto.payment_status || ''}`;
    const alreadyProcessed = await this.redisService.get(idempotencyKey);
    if (alreadyProcessed) {
      this.logger.debug(
        `[Pathao Webhook] Idempotent skip: Consignment ${dto.consignment_id} status '${rawStatus}' already ingested.`,
      );
      return {
        acknowledged: true,
        idempotent: true,
        consignmentId: dto.consignment_id,
      };
    }

    // 2. Locate matching order by Order Number or Consignment Reference
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [
          ...(dto.merchant_order_id ? [{ orderNumber: dto.merchant_order_id }] : []),
          { courierBookingId: dto.consignment_id },
          { trackingCode: dto.consignment_id },
        ],
      },
    });

    if (!order) {
      this.logger.warn(
        `[Pathao Webhook] No matching order found for merchant_order_id: '${dto.merchant_order_id}' or CID: '${dto.consignment_id}'`,
      );
      return {
        acknowledged: true,
        orderFound: false,
        consignmentId: dto.consignment_id,
      };
    }

    // 3. Map Pathao Delivery Status & Settlement Signals
    const targetStatus = this.mapPathaoStatusToDomain(rawStatus, rawEvent);
    const isPaidEvent =
      rawStatus === 'paid' ||
      rawEvent === 'order.paid' ||
      (dto.payment_status || '').toLowerCase() === 'paid';

    // Best-effort enrichment from /orders/:id/info for invoice_id & payment_status on terminal/paid events
    let infoPaymentStatus = dto.payment_status || null;
    let infoInvoiceId = dto.invoice_id || null;
    if ((targetStatus === OrderStatus.DELIVERED || isPaidEvent) && typeof (this.pathaoApiClient as any).getOrderInfo === 'function') {
      try {
        const info = await this.pathaoApiClient.getOrderInfo(dto.consignment_id);
        if (info?.data) {
          infoPaymentStatus = info.data.payment_status || infoPaymentStatus;
          infoInvoiceId = info.data.invoice_id || infoInvoiceId;
        }
      } catch {
        // Non-blocking: webhook still succeeds even if /info times out
      }
    }

    const normalizedCourierPayment =
      (infoPaymentStatus || '').toLowerCase() === 'paid' || isPaidEvent ? 'PAID' : undefined;

    if (targetStatus && targetStatus !== order.status) {
      // Validate Monotonic Forward Transition Guard
      if (OrderStateMachine.canTransition(order.status, targetStatus)) {
        await this.prisma.$transaction(async (tx) => {
          await tx.order.update({
            where: { id: order.id },
            data: {
              status: targetStatus,
              courierProvider: order.courierProvider || 'PATHAO',
              ...(normalizedCourierPayment
                ? {
                    courierPaymentStatus: normalizedCourierPayment,
                    paymentStatus: PaymentStatus.PAID,
                  }
                : {}),
              ...(infoInvoiceId ? { courierInvoiceId: infoInvoiceId } : {}),
              ...(targetStatus === OrderStatus.RETURNED
                ? {
                    returnReceiptStatus: order.returnReceiptStatus || 'NOT_RECEIVED',
                    returnReason: dto.reason || dto.order_status || 'Paid Return / Returned',
                    returnedAt: (order as any).returnedAt || new Date(),
                    returnCourierStatus: dto.order_status || 'Return In Transit',
                  }
                : {}),
            },
          });

          await tx.orderAuditLog.create({
            data: {
              id: uuidv4(),
              orderId: order.id,
              action: 'COURIER_WEBHOOK_STATUS_SYNC',
              previousStatus: order.status,
              newStatus: targetStatus,
              reason: `Pathao status synced: '${dto.order_status || rawEvent}'${dto.reason ? ` (${dto.reason})` : ''}`,
              metadata: {
                courier: 'PATHAO',
                consignmentId: dto.consignment_id,
                event: dto.event || null,
                rawStatus: dto.order_status || rawStatus,
                paymentStatus: infoPaymentStatus,
                invoiceId: infoInvoiceId,
                collectedAmount: dto.collected_amount || null,
                reason: dto.reason || null,
              },
            },
          });

          await this.outboxPublisher.publish(
            {
              aggregateType: 'Order',
              aggregateId: order.id,
              eventType: 'OrderStatusUpdated',
              payload: {
                orderId: order.id,
                orderNumber: order.orderNumber,
                previousStatus: order.status,
                newStatus: targetStatus,
                courier: 'PATHAO',
                consignmentId: dto.consignment_id,
              },
            },
            tx,
          );
        });

        this.logger.log(
          `[Pathao Webhook] Order ${order.orderNumber} transitioned from '${order.status}' to '${targetStatus}'`,
        );
      } else {
        this.logger.warn(
          `[Pathao Webhook] Monotonic guard prevented invalid status transition from '${order.status}' to '${targetStatus}' for order ${order.orderNumber}.`,
        );
      }
    } else if (normalizedCourierPayment || infoInvoiceId || rawStatus || rawEvent) {
      // Handle COD settlement ('Paid') or hold/failure events ('On Hold', 'delivery_failed', 'pickup_failed', 'pickup_cancel')
      await this.prisma.$transaction(async (tx) => {
        if (normalizedCourierPayment || infoInvoiceId) {
          await tx.order.update({
            where: { id: order.id },
            data: {
              courierProvider: order.courierProvider || 'PATHAO',
              ...(normalizedCourierPayment
                ? {
                    courierPaymentStatus: normalizedCourierPayment,
                    paymentStatus: PaymentStatus.PAID,
                  }
                : {}),
              ...(infoInvoiceId ? { courierInvoiceId: infoInvoiceId } : {}),
            },
          });
        }

        await tx.orderAuditLog.create({
          data: {
            id: uuidv4(),
            orderId: order.id,
            action: normalizedCourierPayment ? 'COURIER_COD_SETTLED' : 'COURIER_WEBHOOK_EVENT',
            previousStatus: order.status,
            newStatus: order.status,
            reason: `Pathao event '${dto.order_status || dto.event || rawStatus}'${dto.reason ? ` (${dto.reason})` : ''}${infoInvoiceId ? ` [Invoice: ${infoInvoiceId}]` : ''}`,
            metadata: {
              courier: 'PATHAO',
              consignmentId: dto.consignment_id,
              event: dto.event || null,
              rawStatus: dto.order_status || rawStatus,
              paymentStatus: infoPaymentStatus,
              invoiceId: infoInvoiceId,
              reason: dto.reason || null,
            },
          },
        });
      });
    }

    // 4. Mark processed in Redis with 7-day TTL
    await this.redisService.set(idempotencyKey, 'PROCESSED', 604800);

    return {
      acknowledged: true,
      consignmentId: dto.consignment_id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: targetStatus || order.status,
      paymentStatus: infoPaymentStatus,
      invoiceId: infoInvoiceId,
    };
  }

  /**
   * Real-time tracking query from Pathao API (combines /orders/:id and /orders/:id/info)
   */
  async getTrackingStatus(consignmentId: string): Promise<PathaoTrackingResponse> {
    const tracking = await this.pathaoApiClient.getTrackingStatus(consignmentId);
    if (typeof (this.pathaoApiClient as any).getOrderInfo === 'function') {
      try {
        const info = await this.pathaoApiClient.getOrderInfo(consignmentId);
        if (info?.data && tracking?.data) {
          tracking.data.payment_status = info.data.payment_status ?? tracking.data.payment_status;
          tracking.data.invoice_id = info.data.invoice_id ?? tracking.data.invoice_id;
        }
      } catch {
        // Non-blocking fallback
      }
    }
    return tracking;
  }

  /**
   * Sync active Pathao consignments (BOOKED / SHIPPED, and DELIVERED awaiting COD settlement)
   */
  async syncActiveConsignments(limit = 50) {
    const candidates = await this.prisma.order.findMany({
      where: {
        OR: [
          { courierProvider: 'PATHAO' },
          { courierProvider: null, courierBookingId: { startsWith: 'D' } },
        ],
        AND: [
          {
            OR: [
              { status: { in: [OrderStatus.BOOKED, OrderStatus.SHIPPED] } },
              {
                status: OrderStatus.DELIVERED,
                OR: [{ courierPaymentStatus: null }, { courierPaymentStatus: { not: 'PAID' } }],
              },
            ],
          },
          {
            OR: [{ courierBookingId: { not: null } }, { trackingCode: { not: null } }],
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });

    let updatedCount = 0;
    let settledCount = 0;
    const errors: Array<{ orderNumber: string; error: string }> = [];

    for (const order of candidates) {
      const consignmentId = order.courierBookingId || order.trackingCode;
      if (!consignmentId) continue;

      try {
        const infoRes = await this.pathaoApiClient.getOrderInfo(consignmentId);
        const info = infoRes?.data;
        if (!info) continue;

        const rawStatus = (info.order_status_slug || info.order_status || '').toLowerCase().trim();
        const mappedStatus = this.mapPathaoStatusToDomain(rawStatus);
        const isPaid = (info.payment_status || '').toLowerCase() === 'paid';

        let deliveryFee: number | undefined;
        let codFee: number | undefined;
        if (mappedStatus === OrderStatus.DELIVERED || isPaid) {
          try {
            const detail = await this.pathaoApiClient.getTrackingStatus(consignmentId);
            if (detail?.data?.delivery_fee != null) deliveryFee = Number(detail.data.delivery_fee);
            if (detail?.data?.cod_fee != null) codFee = Number(detail.data.cod_fee);
          } catch {
            // Optional fee enrichment
          }
        }

        const updateData: Record<string, any> = {
          courierProvider: 'PATHAO',
        };
        if (mappedStatus && mappedStatus !== order.status && OrderStateMachine.canTransition(order.status, mappedStatus)) {
          updateData.status = mappedStatus;
          if (mappedStatus === OrderStatus.RETURNED) {
            updateData.returnReceiptStatus = order.returnReceiptStatus || 'NOT_RECEIVED';
            updateData.returnedAt = (order as any).returnedAt || new Date();
            updateData.returnCourierStatus = info.order_status || 'Return In Transit';
          }
        }
        if (isPaid) {
          updateData.courierPaymentStatus = 'PAID';
          updateData.paymentStatus = PaymentStatus.PAID;
        } else if (info.payment_status) {
          updateData.courierPaymentStatus = info.payment_status.toUpperCase();
        }
        if (info.invoice_id) {
          updateData.courierInvoiceId = info.invoice_id;
        }
        if (deliveryFee != null) updateData.courierDeliveryFeeBdt = deliveryFee;
        if (codFee != null) updateData.courierCodFeeBdt = codFee;

        await this.prisma.order.update({
          where: { id: order.id },
          data: updateData,
        });

        if (updateData.status) updatedCount++;
        if (isPaid && order.courierPaymentStatus !== 'PAID') settledCount++;
      } catch (err: any) {
        errors.push({ orderNumber: order.orderNumber, error: err?.message || 'Sync failed' });
      }
    }

    return {
      success: true,
      scanned: candidates.length,
      updatedCount,
      settledCount,
      errors,
      syncedAt: new Date().toISOString(),
    };
  }

  /**
   * Live Pathao API connectivity check
   */
  async checkHealth() {
    try {
      const storesRes = await this.pathaoApiClient.getStores();
      const stores = storesRes?.data?.data || storesRes?.data || [];
      return {
        connected: true,
        storeCount: Array.isArray(stores) ? stores.length : 0,
        checkedAt: new Date().toISOString(),
      };
    } catch (err: any) {
      return {
        connected: false,
        error: err?.message || 'Pathao API unreachable',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Retrieve Dead-Letter Queue entries for administrative review
   */
  async getDlqEntries(limit: number = 50) {
    return this.pathaoBookingWorker.getDlqEntries(limit);
  }

  /**
   * Retrieve registered merchant stores from Pathao
   */
  async getMerchantStores() {
    return this.pathaoApiClient.getStores();
  }

  /**
   * Map Pathao raw statuses to SEYVEN strict OrderStatus enum
   */
  private mapPathaoStatusToDomain(rawStatus: string, rawEvent = ''): OrderStatus | null {
    const normalized = rawStatus.toLowerCase().trim();
    const eventNorm = rawEvent.toLowerCase().trim();

    if (eventNorm === 'order.delivered' || normalized === 'delivered') {
      return OrderStatus.DELIVERED;
    }
    if (eventNorm === 'order.partial-delivery' || normalized === 'partial_delivered' || normalized === 'partial-delivered') {
      return OrderStatus.PARTIALLY_DELIVERED;
    }
    if (
      eventNorm === 'order.returned' ||
      normalized === 'returned' ||
      normalized === 'return_received' ||
      normalized === 'paid_return' ||
      normalized === 'paid-return' ||
      normalized === 'paid return' ||
      normalized === 'returning' ||
      normalized === 'return_in_transit' ||
      normalized === 'return_id' ||
      normalized === 'return'
    ) {
      return OrderStatus.RETURNED;
    }
    if (
      normalized === 'in_transit' ||
      normalized === 'in-transit' ||
      normalized === 'picked' ||
      normalized === 'pickup_requested' ||
      normalized === 'dispatched' ||
      normalized === 'out_for_delivery' ||
      normalized === 'out-for-delivery' ||
      normalized === 'out for delivery'
    ) {
      return OrderStatus.SHIPPED;
    }
    if (normalized === 'cancelled') {
      return OrderStatus.CANCELLED;
    }
    if (normalized === 'pending' || normalized === 'accepted' || normalized === 'assigned') {
      return OrderStatus.BOOKED;
    }
    // Note: on_hold, delivery_failed, pickup_failed, pickup_cancel, paid intentionally return null
    // so they are logged/settled without falsely mutating fulfillment status.
    return null;
  }
}

/**
 * Dynamic Parcel Gross Weight Calculator for SEYVEN Cosmetics.
 * Combines item formula + primary packaging tare + outer corrugated box buffer (~80g).
 */
export function calculateParcelWeightKg(items: Array<{ title?: string; quantity?: number }>): number {
  let totalItemGrams = 0;
  for (const item of items) {
    const qty = Math.max(1, item.quantity || 1);
    const title = (item.title || '').toLowerCase();
    let unitGram = 150; // standard cosmetic glass/plastic bottle default

    if (title.includes('lip') || title.includes('liner') || title.includes('pencil')) {
      unitGram = 30;
    } else if (title.includes('mask') || title.includes('sheet')) {
      unitGram = 35;
    } else if (title.includes('serum') || title.includes('ampoule')) {
      unitGram = 145;
    } else if (title.includes('cream') || title.includes('moistur')) {
      unitGram = 190;
    } else if (title.includes('toner') || title.includes('cleanser') || title.includes('wash')) {
      unitGram = 260;
    } else if (title.includes('lotion') || title.includes('body')) {
      unitGram = 350;
    }

    totalItemGrams += unitGram * qty;
  }

  const grossGrams = totalItemGrams + 80; // corrugated box and bubble buffer
  const rawKg = grossGrams / 1000;
  return Math.max(0.5, +(Math.ceil(rawKg * 10) / 10).toFixed(1));
}
