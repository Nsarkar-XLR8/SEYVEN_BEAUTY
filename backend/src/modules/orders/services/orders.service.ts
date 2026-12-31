import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../common/database/prisma.service';
import { OutboxPublisher } from '../../../common/database/outbox/outbox.service';
import { GeoZoneService } from '../../checkout/services/geo-zone.service';
import { PhoneUtils } from '../../../common/utils/phone.utils';
import { OrderStateMachine } from '../state-machine/order-state-machine';
import { CreateManualOrderDto } from '../dto/create-manual-order.dto';
import { UpdateOrderStatusDto } from '../dto/update-order-status.dto';
import { UpdateResellerDispatchDto } from '../dto/update-reseller-dispatch.dto';
import { UpdateOrderReturnDto } from '../dto/update-order-return.dto';
import { LogCallVerificationDto } from '../dto/log-call-verification.dto';
import { ListOrdersQueryDto } from '../dto/list-orders-query.dto';
import { AuthUser } from '../../auth/decorators/current-user.decorator';
import { ResendEmailService } from '../../auth/services/resend-email.service';
import { TelegramNotificationService } from '../../notifications/services/telegram-notification.service';
import { SettingsService } from '../../settings/settings.service';
import { NotificationQueueService } from '../../notifications/services/notification-queue.service';
import { MetaCapiService } from '../../meta-capi/meta-capi.service';
import { FraudDetectionService } from './fraud-detection.service';
import { detectDistrictFromAddress } from '../../../common/utils/district-resolver.util';
// Prisma Generated Entities & Enums
import {
  CallVerificationOutcome,
  OrderSource,
  OrderStatus,
  PaymentGateway,
  PaymentStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outboxPublisher: OutboxPublisher,
    private readonly geoZoneService: GeoZoneService,
    @Optional() private readonly resendEmailService?: ResendEmailService,
    @Optional() private readonly telegramNotificationService?: TelegramNotificationService,
    @Optional() private readonly settingsService?: SettingsService,
    @Optional() private readonly notificationQueueService?: NotificationQueueService,
    @Optional() private readonly metaCapiService?: MetaCapiService,
    @Optional() private readonly fraudDetectionService?: FraudDetectionService,
  ) {}

  async createDirectOrder(dto: any) {
    const platformSettings = this.settingsService?.getSettings();
    const supportPhone = platformSettings?.supportPhone || '';
    const supportWhatsApp = platformSettings?.supportWhatsApp || '';

    const orderId =
      dto.orderId ||
      `SYV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${Math.floor(
        1000 + Math.random() * 9000,
      )}`;

    const rawAddress = (dto.address || dto.shippingAddress || 'Dhaka').trim();
    const currentSettings = this.settingsService?.getSettings();
    const detectedDistrictInfo = detectDistrictFromAddress(rawAddress, {
      insideDhakaFee: currentSettings?.standardDeliveryDhakaBdt,
      outsideDhakaFee: currentSettings?.standardDeliveryOutsideBdt,
    });

    const initialDistrict = (dto.districtName || dto.district || '').trim();
    const isGenericDistrict = !initialDistrict || ['dhaka', 'dhaka city', 'dhaka metro', 'inside dhaka', 'outside dhaka'].includes(initialDistrict.toLowerCase());

    const resolvedDistrict = (!isGenericDistrict && initialDistrict)
      ? initialDistrict
      : (detectedDistrictInfo?.district || (initialDistrict ? initialDistrict : 'Dhaka'));

    const resolvedZone = dto.zone && !['dhaka metro', 'outside dhaka (nationwide)'].includes(dto.zone.toLowerCase())
      ? dto.zone
      : (detectedDistrictInfo?.zone || (resolvedDistrict === 'Dhaka City (Metro)' ? 'Dhaka Metro' : resolvedDistrict));

    const newOrder = {
      id: orderId,
      orderNumber: orderId,
      referenceNo: `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: dto.customerName || 'Online Client',
      guestName: dto.customerName || 'Online Client',
      customerPhone: dto.phone || dto.customerPhone || '01700000000',
      guestPhone: dto.phone || dto.customerPhone || '01700000000',
      customerEmail: dto.email || dto.customerEmail || '',
      shippingAddress: rawAddress,
      zone: resolvedZone,
      district: resolvedDistrict,
      supportPhone,
      supportWhatsApp,
      items: Array.isArray(dto.items)
        ? dto.items.map((it: any, idx: number) => ({
            id: it.id || `it-${idx}`,
            sku: it.sku || `SKU-${idx}`,
            title: it.titleEn || it.title || 'Formulation',
            brand: it.brand || 'SEYVEN',
            variant: it.volume || it.variant || 'Standard',
            quantity: it.quantity || 1,
            unitPrice: it.priceBdt !== undefined ? Number(it.priceBdt) : (it.unitPrice !== undefined ? Number(it.unitPrice) : 2450),
            totalPrice: it.totalPrice !== undefined ? Number(it.totalPrice) : ((it.priceBdt !== undefined ? Number(it.priceBdt) : (it.unitPrice !== undefined ? Number(it.unitPrice) : 2450)) * (it.quantity || 1)),
          }))
        : [],
      subtotal: dto.subtotalBdt !== undefined ? Number(dto.subtotalBdt) : (dto.subtotal !== undefined ? Number(dto.subtotal) : (dto.totalBdt !== undefined ? Number(dto.totalBdt) : 2450)),
      deliveryFee: dto.deliveryFeeBdt !== undefined ? Number(dto.deliveryFeeBdt) : (dto.deliveryFee !== undefined ? Number(dto.deliveryFee) : 70),
      discount: dto.discountBdt !== undefined ? Number(dto.discountBdt) : (dto.discount !== undefined ? Number(dto.discount) : 0),
      totalAmount: dto.totalBdt !== undefined ? Number(dto.totalBdt) : (dto.totalAmount !== undefined ? Number(dto.totalAmount) : 2520),
      paymentMethod: dto.paymentMethod || 'COD',
      status: dto.status || 'PLACED',
      codVerification: (dto.status === 'CONFIRMED' || dto.status === 'PACKED') ? 'VERIFIED' : 'PENDING',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // 1. Direct persistence to Supabase Cloud PostgreSQL
    try {
      const primaryVariant = await this.prisma.productVariant.findFirst({
        include: { product: true },
      }).catch(() => null);

      const orderUuid = uuidv4();
      const isManual = (dto.source && typeof dto.source === 'string' && (dto.source.toLowerCase().includes('manual') || dto.source.toLowerCase().includes('replacement') || dto.source.toLowerCase().includes('warranty'))) || dto.status === 'CONFIRMED' || dto.status === 'PACKED';
      const orderStatusEnum = dto.status === 'PACKED' ? OrderStatus.PACKED : (isManual ? OrderStatus.CONFIRMED : OrderStatus.PLACED);
      const orderSourceEnum = dto.source === 'WHATSAPP' ? OrderSource.WHATSAPP : (dto.source === 'PHONE' ? OrderSource.PHONE : (isManual ? OrderSource.MANUAL_ASSISTED : OrderSource.STOREFRONT));
      const payStatusEnum = (newOrder.paymentMethod === 'COD' && newOrder.totalAmount > 0) ? PaymentStatus.PENDING : PaymentStatus.PAID;

      const isUuidValue = (val?: string) =>
        typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

      const preparedItems = await Promise.all(
        (newOrder.items || []).map(async (it: any) => {
          let variant = null;
          const candidateVariantId = isUuidValue(it.variantId) ? it.variantId : (isUuidValue(it.id) ? it.id : null);
          if (candidateVariantId) {
            variant = await this.prisma.productVariant.findFirst({
              where: { id: candidateVariantId },
              include: { product: true },
            }).catch(() => null);
          }
          if (!variant && it.sku) {
            variant = await this.prisma.productVariant.findFirst({
              where: { sku: it.sku },
              include: { product: true },
            }).catch(() => null);
          }
          const resolvedVariant = variant || primaryVariant;

          return {
            id: uuidv4(),
            productId: resolvedVariant?.productId || uuidv4(),
            variantId: resolvedVariant?.id || uuidv4(),
            title: it.title || 'Curated Formulation',
            sku: it.sku || resolvedVariant?.sku || 'SKU-001',
            quantity: Number(it.quantity) || 1,
            unitPriceBdt: it.unitPrice !== undefined ? Number(it.unitPrice) : (it.priceBdt !== undefined ? Number(it.priceBdt) : 2450),
            lineTotalBdt: it.totalPrice !== undefined ? Number(it.totalPrice) : ((it.unitPrice !== undefined ? Number(it.unitPrice) : (it.priceBdt !== undefined ? Number(it.priceBdt) : 2450)) * (Number(it.quantity) || 1)),
          };
        }),
      );

      await this.prisma.order.create({
        data: {
          id: orderUuid,
          orderNumber: orderId,
          userId: dto.userId || null,
          guestName: newOrder.customerName,
          guestPhone: newOrder.customerPhone,
          shippingAddress: {
            fullName: newOrder.customerName,
            phone: newOrder.customerPhone,
            address: newOrder.shippingAddress,
            district: newOrder.district,
            zone: newOrder.zone,
          },
          subtotalBdt: newOrder.subtotal,
          deliveryFeeBdt: newOrder.deliveryFee,
          discountBdt: newOrder.discount,
          vatBdt: 0,
          totalPayableBdt: newOrder.totalAmount,
          codDueBdt: newOrder.paymentMethod === 'COD' ? Math.max(0, newOrder.totalAmount - (Number(dto.advancePaid) || 0)) : 0,
          advancePaidBdt: Number(dto.advancePaid) || 0,
          status: orderStatusEnum,
          paymentStatus: payStatusEnum,
          source: orderSourceEnum,
          staffNotes: dto.agentNotes || null,
          items: {
            create: preparedItems,
          },
        },
      });
      this.logger.log(`[Supabase Cloud DB] Order ${orderId} (${newOrder.customerName}) committed safely to PostgreSQL!`);
    } catch (err: any) {
      this.logger.error(`[Supabase Order Persist Error] Failed to persist order ${orderId} to PostgreSQL: ${err.message}`);
    }

    this.logger.log(`[Direct Order] Processed live order ${orderId} (${newOrder.customerName})`);

    // 3. Ultra-Fast High-Throughput Notification Dispatch (BullMQ Job Queue with DLQ)
    // Completely non-blocking (0ms delay to customer): Dispatched in background without awaiting Redis.
    if (this.notificationQueueService) {
      this.notificationQueueService.enqueueOrderAlert({
        orderNumber: newOrder.orderNumber,
        customerName: newOrder.customerName,
        customerPhone: newOrder.customerPhone,
        customerEmail: newOrder.customerEmail,
        shippingAddress: newOrder.shippingAddress,
        district: newOrder.district,
        zone: newOrder.zone,
        items: newOrder.items,
        subtotal: newOrder.subtotal,
        deliveryFee: newOrder.deliveryFee,
        discount: newOrder.discount,
        totalAmount: newOrder.totalAmount,
        paymentMethod: newOrder.paymentMethod,
        source: (dto as any)?.source || 'STOREFRONT',
        status: newOrder.status,
        createdAt: newOrder.createdAt,
        supportPhone: newOrder.supportPhone,
        supportWhatsApp: newOrder.supportWhatsApp,
      }).catch((err: any) => {
        this.logger.warn(`[Order Notification Queue Notice] ${err?.message || err}`);
      });
    } else {
      // Direct resilient fallback if queue service was not injected
      Promise.allSettled([
        this.resendEmailService?.sendOrderNotificationEmail(newOrder),
        this.telegramNotificationService?.sendOrderAlert(newOrder as any),
      ]).catch((err: any) => {
        this.logger.warn(`[Order Notification Fallback Notice] ${err?.message || err}`);
      });
    }

    // 4. Meta Conversions API (CAPI) Server-Side Purchase Event Dispatch
    if (this.metaCapiService) {
      this.metaCapiService
        .sendPurchaseEvent({
          eventId: dto.eventId || newOrder.orderNumber,
          orderNumber: newOrder.orderNumber,
          customerPhone: newOrder.customerPhone,
          customerEmail: newOrder.customerEmail,
          customerName: newOrder.customerName,
          district: newOrder.district,
          totalAmount: newOrder.totalAmount,
          currency: 'BDT',
          items: newOrder.items,
          clientIp: dto.clientIp,
          clientUserAgent: dto.clientUserAgent,
        })
        .catch((err) =>
          this.logger.warn(`[Meta CAPI] Dispatch error: ${err.message}`),
        );
    }

    // 5. Asynchronous Background Fraud & IP Geolocation Intelligence (0ms delay to customer)
    if (this.fraudDetectionService) {
      setImmediate(async () => {
        try {
          const fraudResult = await this.fraudDetectionService!.analyzeOrder({
            customerPhone: newOrder.customerPhone,
            customerName: newOrder.customerName,
            shippingAddress: newOrder.shippingAddress,
            district: newOrder.district,
            zone: newOrder.zone,
            totalAmount: newOrder.totalAmount,
            paymentMethod: newOrder.paymentMethod,
            clientIp: (dto.clientIp || '').toString(),
            userAgent: (dto.clientUserAgent || '').toString(),
          });

          const existingOrder = await this.prisma.order
            .findUnique({
              where: { orderNumber: orderId },
              select: { shippingAddress: true },
            })
            .catch(() => null);

          if (existingOrder && existingOrder.shippingAddress && typeof existingOrder.shippingAddress === 'object') {
            const updatedAddr = {
              ...(existingOrder.shippingAddress as object),
              fraudAnalysis: fraudResult,
            };
            await this.prisma.order
              .update({
                where: { orderNumber: orderId },
                data: {
                  shippingAddress: updatedAddr as any,
                },
              })
              .catch(() => null);
          }
          this.logger.log(
            `🛡️ [Fraud Intelligence] Analyzed Order #${orderId} (Risk: ${fraudResult.riskLevel}, Score: ${fraudResult.riskScore})`,
          );
        } catch (err: any) {
          this.logger.debug(`[Fraud Analysis Background Notice] ${err?.message || err}`);
        }
      });
    }

    return newOrder;
  }

  /**
   * Manual assisted order creation for social commerce (Messenger/WhatsApp/Phone)
   */
  async createManualOrder(dto: CreateManualOrderDto, staffUserId?: string) {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one item');
    }

    // 1. Normalize Phone Number
    const normalizedPhone = PhoneUtils.normalize(dto.customerPhone);
    const recipientPhone = PhoneUtils.normalize(dto.shippingAddress.phone || dto.customerPhone);

    // 2. Fetch and Validate Product Variants
    const variantIds = dto.items.map((i) => i.variantId);
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      include: { product: true },
    });

    if (variants.length !== variantIds.length) {
      const foundIds = new Set(variants.map((v) => v.id));
      const missingIds = variantIds.filter((id) => !foundIds.has(id));
      throw new BadRequestException(`Product variants not found: ${missingIds.join(', ')}`);
    }

    const variantMap = new Map(variants.map((v) => [v.id, v]));

    // 3. Compute item lines, subtotal & pricing
    let subtotal = 0;
    const preparedItems: Array<{
      id: string;
      productId: string;
      variantId: string;
      title: string;
      sku: string;
      quantity: number;
      unitPriceBdt: number;
      lineTotalBdt: number;
      isGwp: boolean;
    }> = [];

    for (const item of dto.items) {
      const variant = variantMap.get(item.variantId)!;
      const unitPrice =
        item.unitPriceBdt !== undefined ? Number(item.unitPriceBdt) : Number(variant.priceBdt);
      const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;

      subtotal += lineTotal;
      preparedItems.push({
        id: uuidv4(),
        productId: variant.productId,
        variantId: variant.id,
        title: variant.product.titleEn,
        sku: variant.sku,
        quantity: item.quantity,
        unitPriceBdt: unitPrice,
        lineTotalBdt: lineTotal,
        isGwp: unitPrice === 0,
      });
    }

    subtotal = Math.round(subtotal * 100) / 100;

    // 4. Resolve delivery fee
    let deliveryFee = 0;
    if (dto.deliveryFeeBdt !== undefined) {
      deliveryFee = Math.round(Number(dto.deliveryFeeBdt) * 100) / 100;
    } else {
      const zone = this.geoZoneService.resolveCourierZone(
        dto.shippingAddress.division,
        dto.shippingAddress.district,
        dto.shippingAddress.thanaArea,
      );
      deliveryFee = zone.baseFee;
      // Free delivery on threshold (default ৳3,000)
      if (subtotal >= 3000) {
        deliveryFee = 0;
      }
    }

    // 5. Calculate VAT (5% standard retail beauty rate in BD)
    const vat = Math.round(subtotal * 0.05 * 100) / 100;
    const discount = Math.round((Number(dto.discountBdt) || 0) * 100) / 100;
    const totalPayable = Math.max(0, Math.round((subtotal - discount + deliveryFee) * 100) / 100);
    const advancePaid = Math.round((Number(dto.advancePaidBdt) || 0) * 100) / 100;
    const codDue = Math.max(0, Math.round((totalPayable - advancePaid) * 100) / 100);

    // 6. Generate Human-Readable Sequential Order Number
    const now = new Date();
    const datePrefix = now.toISOString().slice(0, 7).replace('-', '');
    const randomSuffix = uuidv4().slice(0, 6).toUpperCase();
    const orderNumber = `SYV-${datePrefix}-${randomSuffix}`;
    const orderId = uuidv4();

    const shippingAddressJson = {
      fullName: dto.shippingAddress.fullName,
      phone: recipientPhone,
      division: dto.shippingAddress.division,
      district: dto.shippingAddress.district,
      thanaArea: dto.shippingAddress.thanaArea,
      courierZoneId: dto.shippingAddress.courierZoneId || null,
      streetAddress: dto.shippingAddress.streetAddress,
      landmark: dto.shippingAddress.landmark || null,
    };

    // Determine payment status
    let paymentStatus: PaymentStatus = PaymentStatus.PENDING;
    if (advancePaid >= totalPayable && totalPayable > 0) {
      paymentStatus = PaymentStatus.PAID;
    } else if (advancePaid > 0) {
      paymentStatus = PaymentStatus.PARTIALLY_PAID;
    }

    // Assisted manual orders are verified by staff -> Created in CONFIRMED state directly
    const initialStatus = OrderStatus.CONFIRMED;

    // 7. Atomic DB Transaction
    const createdOrder = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          id: orderId,
          orderNumber,
          userId: dto.userId || null,
          guestPhone: normalizedPhone,
          guestName: dto.customerName,
          shippingAddress: shippingAddressJson,
          subtotalBdt: subtotal,
          deliveryFeeBdt: deliveryFee,
          discountBdt: discount,
          vatBdt: vat,
          totalPayableBdt: totalPayable,
          advancePaidBdt: advancePaid,
          codDueBdt: codDue,
          status: initialStatus,
          paymentStatus,
          source: dto.source,
          staffNotes: dto.staffNotes || null,
          channelReference: dto.channelReference || null,
        },
      });

      // Insert Order Items
      for (const item of preparedItems) {
        await tx.orderItem.create({
          data: {
            id: item.id,
            orderId,
            productId: item.productId,
            variantId: item.variantId,
            title: item.title,
            sku: item.sku,
            quantity: item.quantity,
            unitPriceBdt: item.unitPriceBdt,
            lineTotalBdt: item.lineTotalBdt,
            isGwp: item.isGwp,
          },
        });
      }

      // Record Initial Immutable Audit Log
      await tx.orderAuditLog.create({
        data: {
          id: uuidv4(),
          orderId,
          staffUserId: staffUserId || null,
          action: 'MANUAL_ORDER_CREATED',
          previousStatus: null,
          newStatus: initialStatus,
          reason: `Manual assisted order created via ${dto.source}${
            dto.channelReference ? ` (${dto.channelReference})` : ''
          }`,
          metadata: {
            source: dto.source,
            channelReference: dto.channelReference || null,
            itemsCount: preparedItems.length,
            totalPayableBdt: totalPayable,
            codDueBdt: codDue,
            advancePaidBdt: advancePaid,
          },
        },
      });

      // Outbox Domain Event
      await this.outboxPublisher.publish(
        {
          aggregateType: 'Order',
          aggregateId: orderId,
          eventType: 'OrderCreated',
          payload: {
            orderId,
            orderNumber,
            phone: normalizedPhone,
            source: dto.source,
            status: initialStatus,
            totalPayableBdt: totalPayable,
            codDueBdt: codDue,
          },
        },
        tx,
      );

      return {
        ...order,
        items: preparedItems,
      };
    });

    // 8. Dispatch Email Notification to Admin Gmail
    if (this.resendEmailService) {
      try {
        await this.resendEmailService.sendOrderNotificationEmail({
          orderNumber: createdOrder.orderNumber,
          customerName: createdOrder.guestName,
          customerPhone: createdOrder.guestPhone,
          customerEmail: (dto as any).customerEmail || '',
          shippingAddress: typeof createdOrder.shippingAddress === 'object'
            ? (createdOrder.shippingAddress as any)?.streetAddress || 'Address'
            : String(createdOrder.shippingAddress),
          district: typeof createdOrder.shippingAddress === 'object'
            ? (createdOrder.shippingAddress as any)?.district || 'Dhaka'
            : 'Dhaka',
          items: (createdOrder.items || []).map((it: any) => ({
            title: it.title,
            quantity: it.quantity,
            unitPrice: Number(it.unitPriceBdt || 0),
            totalPrice: Number(it.lineTotalBdt || 0),
          })),
          subtotal: Number(createdOrder.subtotalBdt || 0),
          deliveryFee: Number(createdOrder.deliveryFeeBdt || 0),
          discount: Number(createdOrder.discountBdt || 0),
          totalAmount: Number(createdOrder.totalPayableBdt || 0),
          paymentMethod: 'COD',
          status: createdOrder.status,
          createdAt: new Date().toISOString(),
        });
      } catch (err: any) {
        this.logger.warn(`[Manual Order Notification Email Notice] ${err?.message || err}`);
      }
    }

    // 9. Dispatch Telegram Order Alert
    if (this.telegramNotificationService) {
      try {
        await this.telegramNotificationService.sendOrderAlert({
          orderNumber: createdOrder.orderNumber,
          customerName: createdOrder.guestName || dto.customerName,
          customerPhone: createdOrder.guestPhone || dto.customerPhone,
          shippingAddress: typeof createdOrder.shippingAddress === 'object'
            ? (createdOrder.shippingAddress as any)?.address || (createdOrder.shippingAddress as any)?.streetAddress || 'Address'
            : String(createdOrder.shippingAddress),
          district: typeof createdOrder.shippingAddress === 'object'
            ? (createdOrder.shippingAddress as any)?.district || 'Dhaka'
            : 'Dhaka',
          zone: typeof createdOrder.shippingAddress === 'object'
            ? (createdOrder.shippingAddress as any)?.zone || ''
            : '',
          items: (createdOrder.items || []).map((it: any) => ({
            title: it.title,
            quantity: it.quantity,
            unitPrice: Number(it.unitPriceBdt || 0),
            totalPrice: Number(it.lineTotalBdt || 0),
          })),
          subtotal: Number(createdOrder.subtotalBdt || 0),
          deliveryFee: Number(createdOrder.deliveryFeeBdt || 0),
          discount: Number(createdOrder.discountBdt || 0),
          totalAmount: Number(createdOrder.totalPayableBdt || 0),
          paymentMethod: 'COD',
          source: createdOrder.source || dto.source || 'MANUAL',
          status: createdOrder.status,
          createdAt: new Date().toISOString(),
        });
      } catch (tgErr: any) {
        this.logger.warn(`[Manual Order Notification Telegram Notice] ${tgErr?.message || tgErr}`);
      }
    }

    return createdOrder;
  }

  /**
   * Monotonic status update with out-of-order webhook regression guard and audit trail
   */
  async updateOrderStatus(orderId: string, dto: UpdateOrderStatusDto, staffUserId?: string) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
      const order = await this.prisma.order.findFirst({
        where: isUuid ? { id: orderId } : { orderNumber: orderId },
      });

      if (order) {
        // 1. Idempotency Check (Allow tracking code updates even if status matches)
        if (
          order.status === dto.status &&
          !dto.trackingCode &&
          !dto.courierBookingId &&
          !dto.notes &&
          !dto.courierProvider
        ) {
          this.logger.debug(`[Order ${order.orderNumber}] Status is already '${dto.status}'. No-op.`);
          return {
            ...order,
            allowedNextStatuses: OrderStateMachine.getAllowedNextStates(order.status),
          };
        }

        // 2. Validate Monotonic Forward Transition Guard if status is transitioning
        // Staff manual override escape hatch: explicit BOOKED -> DELIVERED is executed as two valid
        // OrderStateMachine steps (BOOKED -> SHIPPED -> DELIVERED) atomically so admin manual edits never fail 400.
        const statusPath: OrderStatus[] = [];
        if (order.status !== dto.status) {
          if (order.status === OrderStatus.BOOKED && dto.status === OrderStatus.DELIVERED) {
            for (const hop of [OrderStatus.SHIPPED, OrderStatus.DELIVERED]) {
              const prev = statusPath.length > 0 ? statusPath[statusPath.length - 1] : order.status;
              OrderStateMachine.validateTransition(prev, hop);
              statusPath.push(hop);
            }
          } else {
            OrderStateMachine.validateTransition(order.status, dto.status);
            statusPath.push(dto.status);
          }
        }

        // 3. Commit Transition or Tracking Code update in DB Transaction
        const steps: OrderStatus[] = statusPath.length > 0 ? statusPath : [order.status];
        return await this.prisma.$transaction(async (tx) => {
          let lastUpdatedOrder: any = order;
          let previousStatusForStep: OrderStatus = order.status;

          for (let i = 0; i < steps.length; i++) {
            const hopStatus = steps[i];
            const isFinalStep = i === steps.length - 1;
            const updateData: Prisma.OrderUpdateInput = {
              status: hopStatus,
            };

            if (i === 0) {
              if (dto.trackingCode) {
                updateData.trackingCode = dto.trackingCode;
                if (!dto.courierBookingId && !order.courierBookingId) {
                  updateData.courierBookingId = dto.trackingCode;
                }
              }
              if (dto.courierBookingId) {
                updateData.courierBookingId = dto.courierBookingId;
              }
              if (dto.courierProvider) {
                updateData.courierProvider = dto.courierProvider.trim().toUpperCase();
              }
            }

            if (hopStatus === OrderStatus.RETURNED) {
              updateData.returnReceiptStatus = (order as any).returnReceiptStatus || 'NOT_RECEIVED';
              if (!(order as any).returnedAt) {
                updateData.returnedAt = new Date();
              }
              if (dto.reason || dto.notes) {
                updateData.returnReason = dto.reason || dto.notes;
              }
            }

            if (order.fulfillmentChannel === 'RESELLER') {
              if (hopStatus === OrderStatus.DELIVERED && order.supplierSettlementStatus !== 'SETTLED') {
                updateData.supplierSettlementStatus = 'RECEIVABLE';
              } else if (hopStatus === OrderStatus.RETURNED || hopStatus === OrderStatus.CANCELLED) {
                updateData.supplierSettlementStatus = 'RTO_LOSS';
                updateData.resellerProfitBdt = 0;
              }
            }

            const updatedOrder = await tx.order.update({
              where: { id: order.id },
              data: updateData,
            });

            // Record Immutable Audit Log
            await tx.orderAuditLog.create({
              data: {
                id: uuidv4(),
                orderId: order.id,
                staffUserId: staffUserId || null,
                action: 'STATUS_CHANGE',
                previousStatus: previousStatusForStep,
                newStatus: hopStatus,
                reason:
                  !isFinalStep && statusPath.length > 1
                    ? `${dto.reason || dto.notes || 'Manual status update'} (forward step via ${hopStatus})`
                    : dto.reason || dto.notes || `Status transitioned to ${hopStatus}`,
                metadata: {
                  trackingCode: dto.trackingCode || null,
                  courierBookingId: dto.courierBookingId || null,
                  courierProvider: dto.courierProvider ? dto.courierProvider.trim().toUpperCase() : null,
                  notes: dto.notes || null,
                  ...(statusPath.length > 1 ? { manualForwardCatchUp: statusPath } : {}),
                },
              },
            });

            previousStatusForStep = hopStatus;
            lastUpdatedOrder = updatedOrder;
          }

          return {
            ...lastUpdatedOrder,
            allowedNextStatuses: OrderStateMachine.getAllowedNextStates(lastUpdatedOrder.status),
          };
        });
      }
      throw new NotFoundException(`Order with ID '${orderId}' not found`);
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) throw err;
      throw new BadRequestException(`Failed to update order status: ${(err as any)?.message}`);
    }
  }

  /**
   * Link or update Reseller / Importer Dropship fulfillment details (e.g. Azan Wholesale)
   * without touching In-House InventoryLots or breaking standard In-House logic.
   */
  async updateResellerDispatch(orderId: string, dto: UpdateResellerDispatchDto, staffUserId?: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    const order = await this.prisma.order.findFirst({
      where: isUuid ? { id: orderId } : { orderNumber: orderId },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID '${orderId}' not found`);
    }

    const productCost = Number(dto.supplierProductCostBdt || 0);
    const deliveryFee = Number(dto.supplierDeliveryFeeBdt || 0);
    const packagingFee = Number(dto.supplierPackagingFeeBdt || 0);
    const totalSupplierCost = productCost + deliveryFee + packagingFee;
    const customerCollectible = Number(order.totalPayableBdt || 0);
    const netProfit = customerCollectible - totalSupplierCost;

    const cleanTracking = dto.trackingCode?.trim() || undefined;
    const canAutoShip =
      cleanTracking &&
      (order.status === OrderStatus.PLACED ||
        order.status === OrderStatus.CONFIRMED ||
        order.status === OrderStatus.PACKED);
    const nextStatus = canAutoShip ? OrderStatus.SHIPPED : order.status;

    const resolvedSettlement =
      dto.supplierSettlementStatus ||
      (nextStatus === OrderStatus.DELIVERED
        ? 'RECEIVABLE'
        : nextStatus === OrderStatus.RETURNED || nextStatus === OrderStatus.CANCELLED
        ? 'RTO_LOSS'
        : 'PENDING');

    return await this.prisma.$transaction(async (tx) => {
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          fulfillmentChannel: 'RESELLER',
          supplierName: dto.supplierName.trim(),
          supplierOrderRef: dto.supplierOrderRef?.trim() || null,
          supplierProductCostBdt: productCost,
          supplierDeliveryFeeBdt: deliveryFee,
          supplierPackagingFeeBdt: packagingFee,
          resellerProfitBdt: resolvedSettlement === 'RTO_LOSS' ? 0 : netProfit,
          supplierSettlementStatus: resolvedSettlement,
          status: nextStatus,
          ...(cleanTracking
            ? {
                trackingCode: cleanTracking,
                courierBookingId: order.courierBookingId || cleanTracking,
              }
            : {}),
        },
      });

      await tx.orderAuditLog.create({
        data: {
          id: uuidv4(),
          orderId: order.id,
          staffUserId: staffUserId || null,
          action: 'RESELLER_DISPATCH',
          previousStatus: order.status,
          newStatus: nextStatus,
          reason: `Reseller dispatch via ${dto.supplierName} (Cost: ${totalSupplierCost} BDT, Profit: ${netProfit} BDT)`,
          metadata: {
            supplierName: dto.supplierName,
            supplierOrderRef: dto.supplierOrderRef || null,
            totalSupplierCost,
            netProfit,
            trackingCode: cleanTracking || null,
          },
        },
      });

      return {
        ...updatedOrder,
        supplierProductCostBdt: Number(updatedOrder.supplierProductCostBdt ?? 0),
        supplierDeliveryFeeBdt: Number(updatedOrder.supplierDeliveryFeeBdt ?? 0),
        supplierPackagingFeeBdt: Number(updatedOrder.supplierPackagingFeeBdt ?? 0),
        resellerProfitBdt: Number(updatedOrder.resellerProfitBdt ?? 0),
      };
    });
  }

  /**
   * Update Reseller settlement status (PENDING -> RECEIVABLE -> SETTLED / RTO_LOSS)
   */
  async updateResellerSettlement(orderId: string, settlementStatus: string, staffUserId?: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    const order = await this.prisma.order.findFirst({
      where: isUuid ? { id: orderId } : { orderNumber: orderId },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID '${orderId}' not found`);
    }

    const allowed = ['PENDING', 'RECEIVABLE', 'SETTLED', 'RTO_LOSS'];
    const normalized = settlementStatus.toUpperCase().trim();
    if (!allowed.includes(normalized)) {
      throw new BadRequestException(`Invalid settlement status: ${settlementStatus}`);
    }

    const updatedOrder = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        supplierSettlementStatus: normalized,
        ...(normalized === 'RTO_LOSS' ? { resellerProfitBdt: 0 } : {}),
      },
    });

    await this.prisma.orderAuditLog.create({
      data: {
        id: uuidv4(),
        orderId: order.id,
        staffUserId: staffUserId || null,
        action: 'RESELLER_SETTLEMENT',
        previousStatus: order.status,
        newStatus: order.status,
        reason: `Supplier settlement marked as ${normalized}`,
      },
    });

    return {
      ...updatedOrder,
      supplierProductCostBdt: Number(updatedOrder.supplierProductCostBdt ?? 0),
      supplierDeliveryFeeBdt: Number(updatedOrder.supplierDeliveryFeeBdt ?? 0),
      supplierPackagingFeeBdt: Number(updatedOrder.supplierPackagingFeeBdt ?? 0),
      resellerProfitBdt: Number(updatedOrder.resellerProfitBdt ?? 0),
    };
  }

  /**
   * Mark an order as RETURNED or update its return receipt status, reason, and 1-field Net Courier Loss (BDT)
   */
  async updateOrderReturn(orderId: string, dto: UpdateOrderReturnDto, staffUserId?: string) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    const order = await this.prisma.order.findFirst({
      where: isUuid ? { id: orderId } : { orderNumber: orderId },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID '${orderId}' not found`);
    }

    const allowedReceipts = ['NOT_RECEIVED', 'RECEIVED', 'CLAIMED'];
    const nextReceipt = dto.returnReceiptStatus
      ? dto.returnReceiptStatus.toUpperCase().trim()
      : ((order as any).returnReceiptStatus || 'NOT_RECEIVED');

    if (!allowedReceipts.includes(nextReceipt)) {
      throw new BadRequestException(`Invalid returnReceiptStatus: ${nextReceipt}`);
    }

    const shouldTransitionToReturned =
      order.status !== OrderStatus.RETURNED &&
      order.status !== OrderStatus.DELIVERED &&
      order.status !== OrderStatus.CANCELLED;

    const parsedReturnedAt = dto.returnedAt
      ? new Date(dto.returnedAt)
      : ((order as any).returnedAt || new Date());

    const updatedOrder = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          ...(shouldTransitionToReturned ? { status: OrderStatus.RETURNED } : {}),
          returnReceiptStatus: nextReceipt,
          returnedAt: isNaN(parsedReturnedAt.getTime()) ? new Date() : parsedReturnedAt,
          ...(dto.returnReason !== undefined ? { returnReason: dto.returnReason.trim() || null } : {}),
          ...(dto.returnNetLossBdt !== undefined ? { returnNetLossBdt: Number(dto.returnNetLossBdt) } : {}),
          ...(dto.returnConsignmentId !== undefined ? { returnConsignmentId: dto.returnConsignmentId.trim() || null } : {}),
          ...(dto.returnCourierStatus !== undefined ? { returnCourierStatus: dto.returnCourierStatus.trim() || null } : {}),
          ...(nextReceipt === 'RECEIVED' && !(order as any).returnReceivedAt
            ? { returnReceivedAt: new Date() }
            : {}),
          ...(order.fulfillmentChannel === 'RESELLER'
            ? { supplierSettlementStatus: 'RTO_LOSS', resellerProfitBdt: 0 }
            : {}),
        },
      });

      await tx.orderAuditLog.create({
        data: {
          id: uuidv4(),
          orderId: order.id,
          staffUserId: staffUserId || null,
          action: 'ORDER_RETURN_UPDATED',
          previousStatus: order.status,
          newStatus: updated.status,
          reason: `Return (${nextReceipt})${dto.returnReason ? `: ${dto.returnReason}` : ''}${dto.returnNetLossBdt !== undefined ? ` | Net Loss: ৳${dto.returnNetLossBdt}` : ''}`,
        },
      });

      return updated;
    });

    return {
      ...updatedOrder,
      returnReceiptStatus: (updatedOrder as any).returnReceiptStatus || 'NOT_RECEIVED',
      returnReason: (updatedOrder as any).returnReason || null,
      returnNetLossBdt: (updatedOrder as any).returnNetLossBdt != null ? Number((updatedOrder as any).returnNetLossBdt) : null,
      returnReceivedAt: (updatedOrder as any).returnReceivedAt || null,
      returnedAt: (updatedOrder as any).returnedAt || null,
      returnConsignmentId: (updatedOrder as any).returnConsignmentId || null,
      returnCourierStatus: (updatedOrder as any).returnCourierStatus || null,
    };
  }

  /**
   * Log COD Verification Call and automatically update status on CONFIRMED or CANCELLED
   */
  async logCallVerification(orderId: string, dto: LogCallVerificationDto, staffUserId?: string) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
      const order = await this.prisma.order.findFirst({
        where: isUuid ? { id: orderId } : { orderNumber: orderId },
      });

      if (!order) {
        throw new NotFoundException(`Order with ID '${orderId}' not found`);
      }

      const previousAttemptCount = await this.prisma.orderCallVerification.count({
        where: { orderId: order.id },
      });
      const attemptNumber = previousAttemptCount + 1;

      return await this.prisma.$transaction(async (tx) => {
        const callEntry = await tx.orderCallVerification.create({
          data: {
            id: uuidv4(),
            orderId: order.id,
            staffUserId: staffUserId || null,
            callOutcome: dto.callOutcome,
            attemptNumber,
            notes: dto.notes || null,
            nextFollowUpAt: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null,
          },
        });

        await tx.orderAuditLog.create({
          data: {
            id: uuidv4(),
            orderId: order.id,
            staffUserId: staffUserId || null,
            action: 'CALL_VERIFICATION',
            previousStatus: order.status,
            newStatus: order.status,
            reason: `COD Phone Verification attempt #${attemptNumber}: ${dto.callOutcome}${
              dto.notes ? ` - ${dto.notes}` : ''
            }`,
            metadata: {
              attemptNumber,
              callOutcome: dto.callOutcome,
              nextFollowUpAt: dto.nextFollowUpAt || null,
            },
          },
        });

        let currentStatus = order.status;

        if (
          dto.callOutcome === CallVerificationOutcome.CONFIRMED &&
          order.status === OrderStatus.PLACED
        ) {
          await tx.order.update({
            where: { id: order.id },
            data: { status: OrderStatus.CONFIRMED },
          });
          currentStatus = OrderStatus.CONFIRMED;
        } else if (
          dto.callOutcome === CallVerificationOutcome.CANCELLED &&
          !OrderStateMachine.isTerminal(order.status)
        ) {
          await tx.order.update({
            where: { id: order.id },
            data: { status: OrderStatus.CANCELLED },
          });
          currentStatus = OrderStatus.CANCELLED;
        }

        return {
          orderId: order.id,
          orderNumber: order.orderNumber,
          currentStatus,
          verificationRecord: callEntry,
          allowedNextStatuses: OrderStateMachine.getAllowedNextStates(currentStatus),
        };
      });
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) throw err;
      throw new BadRequestException(`Failed to log call verification: ${(err as any)?.message}`);
    }
  }

  /**
   * Fetch complete order details including audit timeline, items, and next allowed transitions
   */
  async getOrderById(orderId: string, requestingUser?: AuthUser) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    const order = await this.prisma.order.findFirst({
      where: isUuid ? { id: orderId } : { orderNumber: orderId },
      include: {
        items: true,
        auditLogs: {
          orderBy: { createdAt: 'asc' },
          include: {
            staffUser: {
              select: { id: true, fullName: true, role: true },
            },
          },
        },
        callVerifications: {
          orderBy: { calledAt: 'asc' },
          include: {
            staffUser: {
              select: { id: true, fullName: true, role: true },
            },
          },
        },
        splitLedger: {
          include: {
            entries: { orderBy: { createdAt: 'desc' } },
          },
        },
        paymentTransactions: {
          orderBy: { createdAt: 'desc' },
        },
        user: {
          select: { id: true, fullName: true, phone: true, email: true },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID '${orderId}' not found`);
    }

    // Role-based customer ownership check
    if (requestingUser && requestingUser.role === UserRole.CUSTOMER) {
      const phoneVariants = this.getCustomerPhoneVariants(requestingUser.phone);
      const isOwner =
        order.userId === requestingUser.userId ||
        phoneVariants.includes(order.guestPhone);
      if (!isOwner) {
        throw new ForbiddenException('Access denied: You can only view your own orders');
      }
    }

    return {
      ...order,
      items: await this.enrichOrderItemsForDisplay(order.items || []),
      allowedNextStatuses: OrderStateMachine.getAllowedNextStates(order.status),
      isTerminal: OrderStateMachine.isTerminal(order.status),
    };
  }

  /**
   * Build equivalent phone formats (E.164 and 01XXXXXXXXX) so customer orders
   * placed before/without login still match their account phone safely.
   */
  private getCustomerPhoneVariants(phone?: string): string[] {
    const variants = new Set<string>();
    if (phone) variants.add(phone);
    try {
      const normalized = PhoneUtils.normalize(phone || '');
      variants.add(normalized);
      const local = '0' + normalized.slice(4);
      variants.add(local);
      variants.add(normalized.slice(1));
    } catch {
      const digits = (phone || '').replace(/\D/g, '');
      if (digits.length >= 10) variants.add(digits);
    }
    return Array.from(variants).filter(Boolean);
  }

  /**
   * Read-only enrichment of order line items with variant/product metadata for Reorder.
   * Never mutates persisted orders or affects pricing.
   */
  private async enrichOrderItemsForDisplay(items: any[]) {
    const variantIds = Array.from(
      new Set(
        (items || [])
          .map((it) => it.variantId)
          .filter((id) => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)),
      ),
    );
    const variantMap = new Map<string, any>();
    if (variantIds.length > 0) {
      const variants = await this.prisma.productVariant
        .findMany({
          where: { id: { in: variantIds } },
          include: { product: true },
        })
        .catch(() => []);
      for (const v of variants) variantMap.set(v.id, v);
    }

    return (items || []).map((it: any, idx: number) => {
      const v = variantMap.get(it.variantId);
      const product = v?.product;
      let meta: any = {};
      if (product?.dermalProtocolEn) {
        try {
          meta = JSON.parse(product.dermalProtocolEn);
        } catch {}
      }
      const volume = meta?.volume || (v?.volumeMlG != null ? `${Number(v.volumeMlG)} ml` : '');
      const image = meta?.imageUrl || (Array.isArray(meta?.images) ? meta.images[0] : '') || '';
      const isPublished = product ? product.publicationState === 'PUBLISHED' : false;
      const isAvailable = Boolean(v && v.isActive && isPublished);

      return {
        ...it,
        id: it.id || `it-${idx}`,
        productId: it.productId || product?.id || null,
        variantId: it.variantId || v?.id || null,
        sku: it.sku || v?.sku || 'SKU-001',
        title: it.title || product?.titleEn || 'Formulation',
        titleEn: product?.titleEn || it.title || 'Formulation',
        titleBn: product?.titleBn || it.title || '',
        slug: product?.slug || '',
        brand: 'SEYVEN',
        volume,
        variant: volume || it.variant || 'Standard',
        quantity: it.quantity || 1,
        unitPrice: Number(it.unitPriceBdt ?? it.unitPrice ?? 0),
        priceBdt: Number(it.unitPriceBdt ?? it.priceBdt ?? it.unitPrice ?? 0),
        currentPriceBdt: v?.priceBdt != null ? Number(v.priceBdt) : undefined,
        isBundle: Boolean(v?.isBundle),
        totalPrice: Number(it.lineTotalBdt ?? it.totalPrice ?? 0),
        image,
        isActive: Boolean(v?.isActive),
        isAvailable,
      };
    });
  }

  /**
   * List orders with multi-dimensional filtering, search, and pagination
   */
  async listOrders(query: ListOrdersQueryDto, requestingUser?: AuthUser) {
    const where: Prisma.OrderWhereInput = {};

    // Customer scoping
    if (requestingUser && requestingUser.role === UserRole.CUSTOMER) {
      const phoneVariants = this.getCustomerPhoneVariants(requestingUser.phone);
      where.OR = [
        { userId: requestingUser.userId },
        ...phoneVariants.map((p) => ({ guestPhone: p })),
      ];
    } else {
      // Admin filters
      if (query.status) {
        where.status = query.status;
      }
      if (query.source) {
        where.source = query.source;
      }
      if (query.search) {
        const search = query.search.trim();
        where.OR = [
          { orderNumber: { contains: search, mode: 'insensitive' } },
          { guestPhone: { contains: search } },
          { guestName: { contains: search, mode: 'insensitive' } },
        ];
      }
      if (query.startDate || query.endDate) {
        where.createdAt = {
          gte: query.startDate ? new Date(query.startDate) : undefined,
          lte: query.endDate ? new Date(query.endDate) : undefined,
        };
      }
    }

    try {
      const take = Number(query.limit) || 20;
      const page = Number(query.page) || 1;
      const skip = (page - 1) * take;

      const [total, orders] = await Promise.all([
        this.prisma.order.count({ where }),
        this.prisma.order.findMany({
          where,
          take,
          skip,
          orderBy: { createdAt: 'desc' },
          include: {
            items: true,
            callVerifications: {
              take: 1,
              orderBy: { calledAt: 'desc' },
            },
          },
        }),
      ]);

      const allItems = orders.flatMap((o) => o.items || []);
      const enrichedAllItems = await this.enrichOrderItemsForDisplay(allItems);
      const enrichedByOrder = new Map<string, any[]>();
      for (const enriched of enrichedAllItems) {
        const key = enriched.orderId;
        if (!enrichedByOrder.has(key)) enrichedByOrder.set(key, []);
        enrichedByOrder.get(key)!.push(enriched);
      }

      const formattedDbOrders = orders.map((o) => {
        const addr = typeof o.shippingAddress === 'object' && o.shippingAddress !== null
          ? (o.shippingAddress as any)
          : {};
        return {
          ...o,
          uuid: o.id,
          id: o.orderNumber || o.id,
          orderNumber: o.orderNumber,
          referenceNo: `ORD-${(o.orderNumber || o.id).slice(-4)}`,
          customerName: o.guestName || 'Valued Client',
          guestName: o.guestName || 'Valued Client',
          customerPhone: o.guestPhone || '',
          guestPhone: o.guestPhone || '',
          customerEmail: (o as any).guestEmail || '',
          shippingAddress: addr.address || addr.streetAddress || 'Dhaka',
          district: addr.district || 'Dhaka',
          zone: addr.zone || 'Dhaka Metro',
          totalAmount: Number(o.totalPayableBdt || 0),
          deliveryFee: Number(o.deliveryFeeBdt || 0),
          subtotal: Number(o.subtotalBdt || 0),
          discount: Number(o.discountBdt || 0),
          advancePaid: Number(o.advancePaidBdt || 0),
          fulfillmentChannel: (o as any).fulfillmentChannel || 'IN_HOUSE',
          supplierName: (o as any).supplierName || null,
          supplierOrderRef: (o as any).supplierOrderRef || null,
          supplierProductCostBdt: (o as any).supplierProductCostBdt != null ? Number((o as any).supplierProductCostBdt) : null,
          supplierDeliveryFeeBdt: (o as any).supplierDeliveryFeeBdt != null ? Number((o as any).supplierDeliveryFeeBdt) : null,
          supplierPackagingFeeBdt: (o as any).supplierPackagingFeeBdt != null ? Number((o as any).supplierPackagingFeeBdt) : null,
          resellerProfitBdt: (o as any).resellerProfitBdt != null ? Number((o as any).resellerProfitBdt) : null,
          supplierSettlementStatus: (o as any).supplierSettlementStatus || null,
          returnReceiptStatus: (o as any).returnReceiptStatus || null,
          returnReason: (o as any).returnReason || null,
          returnNetLossBdt: (o as any).returnNetLossBdt != null ? Number((o as any).returnNetLossBdt) : null,
          returnReceivedAt: (o as any).returnReceivedAt || null,
          returnedAt: (o as any).returnedAt || null,
          returnConsignmentId: (o as any).returnConsignmentId || null,
          returnCourierStatus: (o as any).returnCourierStatus || null,
          paymentMethod: 'COD',
          codVerification: (addr?.fraudAnalysis?.riskLevel === 'HIGH_RISK')
            ? 'FLAGGED'
            : (o.status === 'CONFIRMED' || o.status === 'SHIPPED' || o.status === 'DELIVERED' ? 'VERIFIED' : 'PENDING'),
          fraudAnalysis: addr?.fraudAnalysis || null,
          allowedNextStatuses: OrderStateMachine.getAllowedNextStates(o.status),
          items: enrichedByOrder.get(o.id) || (o.items || []).map((it: any, idx: number) => ({
            id: it.id || `it-${idx}`,
            sku: it.sku || 'SKU-001',
            title: it.title || 'Formulation',
            brand: 'SEYVEN',
            variant: 'Standard',
            quantity: it.quantity || 1,
            unitPrice: Number(it.unitPriceBdt || it.unitPrice || 0),
            totalPrice: Number(it.lineTotalBdt || it.totalPrice || (it.unitPriceBdt || 0) * (it.quantity || 1)),
          })),
        };
      });

      return {
        items: formattedDbOrders,
        total,
        page,
        limit: take,
        totalPages: Math.ceil(total / take) || 1,
      };
    } catch (err: any) {
      this.logger.error(`[List Orders DB Error] ${err?.message || err}`);
      return {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      };
    }
  }

  private normalizePhone(phone?: string): string {
    if (!phone) return '';
    const digitsOnly = phone.replace(/\D/g, '');
    if (digitsOnly.startsWith('8801') && digitsOnly.length === 13) {
      return digitsOnly.slice(2);
    }
    if (digitsOnly.length === 10 && digitsOnly.startsWith('1')) {
      return '0' + digitsOnly;
    }
    return digitsOnly;
  }

  /**
   * Returning Client Recognition Desk:
   * Checks BOTH phone number and email against past orders & client registries.
   * Checks phone first; if not found or not provided, systematically verifies email.
   */
  async checkReturningClient(phone?: string, email?: string) {
    const cleanPhone = this.normalizePhone(phone);
    const cleanEmail = email ? email.trim().toLowerCase() : '';

    let matchedBy: 'phone' | 'email' | null = null;
    let customerName: string | null = null;
    let ordersCount = 0;

    // 1. Check Phone First (Highest accuracy for Bangladesh mobile commerce)
    if (cleanPhone && cleanPhone.length >= 10) {
      try {
        const dbOrders = await this.prisma.order.findMany({
          where: {
            OR: [
              { guestPhone: { contains: cleanPhone } },
              { user: { phone: { contains: cleanPhone } } },
            ],
          },
          select: { guestName: true, user: { select: { fullName: true } } },
          take: 10,
        });
        if (dbOrders.length > 0) {
          matchedBy = 'phone';
          ordersCount = dbOrders.length;
          customerName = dbOrders[0].user?.fullName || dbOrders[0].guestName || null;
        }
      } catch {
        // resilient fallback
      }
    }

    // 2. If phone not found or not provided, systematically verify Email
    if (!matchedBy && cleanEmail && cleanEmail.includes('@')) {
      try {
        const dbOrders = await this.prisma.order.findMany({
          where: {
            user: { email: { equals: cleanEmail, mode: 'insensitive' } },
          },
          select: { guestName: true, user: { select: { fullName: true } } },
          take: 10,
        });
        if (dbOrders.length > 0) {
          matchedBy = 'email';
          ordersCount = dbOrders.length;
          customerName = dbOrders[0].user?.fullName || dbOrders[0].guestName || null;
        }
      } catch {
        // resilient fallback
      }
    }

    const isReturningClient = Boolean(matchedBy);

    return {
      success: true,
      isReturningClient,
      matchedBy,
      ordersCount,
      customerName,
      privilegePercent: isReturningClient ? 5 : 0,
      message: isReturningClient
        ? `Esteemed returning client recognized via ${matchedBy}. 5% courtesy privilege honored.`
        : 'Inaugural client. First curation unlocks lifetime 5% returning privilege.',
    };
  }

  /**
   * Permanently delete an order and associated records (Admin Desk)
   */
  async deleteOrder(orderId: string, requestingUser?: AuthUser) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    const order = await this.prisma.order.findFirst({
      where: isUuid ? { id: orderId } : { orderNumber: orderId },
      include: {
        splitLedger: true,
        rmaRequests: { include: { items: true } },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order '${orderId}' not found in database.`);
    }

    await this.prisma.$transaction(async (tx) => {
      // 1. Delete split payment entries & ledger
      if (order.splitLedger) {
        await tx.paymentLedgerEntry.deleteMany({ where: { ledgerId: order.splitLedger.id } });
        await tx.splitPaymentLedger.delete({ where: { id: order.splitLedger.id } });
      }

      // 2. Delete RMA items & requests
      for (const rma of order.rmaRequests || []) {
        await tx.rmaItem.deleteMany({ where: { rmaRequestId: rma.id } });
      }
      await tx.rmaRequest.deleteMany({ where: { orderId: order.id } });

      // 3. Delete financial / logistics / marketing / audit artifacts
      await tx.rtoExpense.deleteMany({ where: { orderId: order.id } });
      await tx.mushakCreditNote.deleteMany({ where: { orderId: order.id } });
      await tx.mushakInvoice.deleteMany({ where: { orderId: order.id } });
      await tx.loyaltyTransaction.deleteMany({ where: { orderId: order.id } });
      await tx.marketingEvent.deleteMany({ where: { orderId: order.id } });
      await tx.paymentTransaction.deleteMany({ where: { orderId: order.id } });
      await tx.orderCallVerification.deleteMany({ where: { orderId: order.id } });
      await tx.orderAuditLog.deleteMany({ where: { orderId: order.id } });
      await tx.orderItem.deleteMany({ where: { orderId: order.id } });

      // 4. Finally delete the order record
      await tx.order.delete({ where: { id: order.id } });
    });

    this.logger.log(`[Order Delete] Order ${order.orderNumber} (${order.id}) permanently purged by ${requestingUser?.phone || requestingUser?.userId || 'admin'}`);

    return {
      success: true,
      message: `Order ${order.orderNumber} permanently purged from system.`,
      orderNumber: order.orderNumber,
    };
  }
}
