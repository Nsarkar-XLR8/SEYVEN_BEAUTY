import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PathaoService } from './pathao.service';
import { PathaoApiClient } from './pathao-api.client';
import { PathaoBookingWorker } from '../workers/pathao-booking.worker';
import { PrismaService } from '../../../common/database/prisma.service';
import { RedisService } from '../../../common/redis/redis.service';
import { OutboxPublisher } from '../../../common/database/outbox/outbox.service';
import { OrderStatus } from '@prisma/client';

describe('PathaoService', () => {
  let service: PathaoService;
  let prisma: any;
  let redisService: any;
  let pathaoApiClient: any;
  let pathaoBookingWorker: any;
  let outboxPublisher: any;

  const mockOrder = {
    id: 'ord-123',
    orderNumber: 'SYV-202610-A9F1B2',
    guestName: 'Tasnim Hasan',
    guestPhone: '+8801712345678',
    codDueBdt: 1250,
    status: OrderStatus.CONFIRMED,
    courierBookingId: null,
    trackingCode: null,
    shippingAddress: {
      streetAddress: 'House 14, Road 5, Dhanmondi',
      district: 'Dhaka',
      thanaArea: 'Dhanmondi',
      courierZoneId: 1,
    },
    items: [
      {
        title: 'SEYVEN Niacinamide Serum',
        sku: 'SYV-SRM-001',
        quantity: 1,
      },
    ],
  };

  beforeEach(async () => {
    prisma = {
      order: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      orderAuditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
    };

    redisService = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      lrange: jest.fn().mockResolvedValue([]),
    };

    pathaoApiClient = {
      createConsignment: jest.fn(),
      getTrackingStatus: jest.fn().mockResolvedValue({
        type: 'success',
        data: { consignment_id: 'DB1029384', order_status: 'In_Transit' },
      }),
    };

    pathaoBookingWorker = {
      dispatchWithRetry: jest.fn().mockResolvedValue({
        type: 'success',
        data: {
          consignment_id: 'DB1029384',
          merchant_order_id: 'SYV-202610-A9F1B2',
          order_status: 'Pending',
          delivery_fee: 60,
        },
      }),
      getDlqEntries: jest.fn().mockResolvedValue([]),
    };

    outboxPublisher = {
      publish: jest.fn().mockResolvedValue({ id: 'outbox-1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PathaoService,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redisService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, def: any) => {
              if (key === 'PATHAO_STORE_ID') return 9988;
              return def;
            }),
          },
        },
        { provide: PathaoApiClient, useValue: pathaoApiClient },
        { provide: PathaoBookingWorker, useValue: pathaoBookingWorker },
        { provide: OutboxPublisher, useValue: outboxPublisher },
      ],
    }).compile();

    service = module.get<PathaoService>(PathaoService);
  });

  describe('bookConsignment', () => {
    it('should throw NotFoundException if order does not exist', async () => {
      prisma.order.findUnique.mockResolvedValue(null);

      await expect(
        service.bookConsignment({ orderId: 'non-existent' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if order is in terminal state', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.DELIVERED,
      });

      await expect(
        service.bookConsignment({ orderId: 'ord-123' }),
      ).rejects.toThrow(/terminal state/);
    });

    it('should strictly pass order.codDueBdt to amount_to_collect and transition order to BOOKED', async () => {
      prisma.order.findUnique.mockResolvedValue(mockOrder);

      const result = await service.bookConsignment(
        { orderId: 'ord-123' },
        'staff-operator-1',
      );

      expect(result.data.consignment_id).toBe('DB1029384');

      // Verify strict cod_amount mapping
      expect(pathaoBookingWorker.dispatchWithRetry).toHaveBeenCalledWith(
        'ord-123',
        'SYV-202610-A9F1B2',
        expect.objectContaining({
          merchant_order_id: 'SYV-202610-A9F1B2',
          amount_to_collect: 1250, // Exactly order.codDueBdt
          recipient_name: 'Tasnim Hasan',
          recipient_phone: '01712345678',
        }),
      );

      // Verify database update to BOOKED
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-123' },
          data: expect.objectContaining({
            status: OrderStatus.BOOKED,
            courierBookingId: 'DB1029384',
            trackingCode: 'DB1029384',
          }),
        }),
      );

      // Verify audit log entry
      expect(prisma.orderAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'COURIER_BOOKED',
            newStatus: OrderStatus.BOOKED,
            staffUserId: 'staff-operator-1',
          }),
        }),
      );

      // Verify outbox event
      expect(outboxPublisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregateType: 'Order',
          eventType: 'CourierConsignmentBooked',
        }),
        prisma,
      );
    });

    it('should pass amount_to_collect = 0 for fully prepaid orders', async () => {
      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        codDueBdt: 0,
      });

      await service.bookConsignment({ orderId: 'ord-123' });

      expect(pathaoBookingWorker.dispatchWithRetry).toHaveBeenCalledWith(
        'ord-123',
        'SYV-202610-A9F1B2',
        expect.objectContaining({
          amount_to_collect: 0,
        }),
      );
    });
  });

  describe('handleInboundWebhook', () => {
    it('should handle idempotent duplicate webhook call via Redis guard', async () => {
      redisService.get.mockResolvedValue('PROCESSED');

      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        merchant_order_id: 'SYV-202610-A9F1B2',
        order_status: 'Delivered',
      });

      expect(result.idempotent).toBe(true);
      expect(prisma.order.findFirst).not.toHaveBeenCalled();
    });

    it('should transition order to DELIVERED when Pathao status is Delivered', async () => {
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.SHIPPED,
      });

      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        merchant_order_id: 'SYV-202610-A9F1B2',
        order_status: 'Delivered',
        collected_amount: 1250,
      });

      expect(result.newStatus).toBe(OrderStatus.DELIVERED);
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-123' },
          data: expect.objectContaining({ status: OrderStatus.DELIVERED }),
        }),
      );

      expect(prisma.orderAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'COURIER_WEBHOOK_STATUS_SYNC',
            newStatus: OrderStatus.DELIVERED,
          }),
        }),
      );

      // Verify idempotency cache set (short TTL with event timestamp slot)
      expect(redisService.set).toHaveBeenCalledWith(
        'idempotency:pathao:webhook:DB1029384::delivered::',
        'PROCESSED',
        1800,
      );
    });

    it('should transition order to SHIPPED when Pathao status is In_Transit or Picked', async () => {
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.BOOKED,
      });

      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        merchant_order_id: 'SYV-202610-A9F1B2',
        order_status: 'In_Transit',
      });

      expect(result.newStatus).toBe(OrderStatus.SHIPPED);
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: OrderStatus.SHIPPED }),
        }),
      );
    });

    it('should transition order to RETURNED when Pathao status is Returned', async () => {
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.SHIPPED,
      });

      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        merchant_order_id: 'SYV-202610-A9F1B2',
        order_status: 'Returned',
        reason: 'Customer refused parcel',
      });

      expect(result.newStatus).toBe(OrderStatus.RETURNED);
    });

    it('should gracefully ignore backward status regression without crashing webhook', async () => {
      // Order is already DELIVERED
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.DELIVERED,
      });

      // Webhook sends out-of-order 'In_Transit'
      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        merchant_order_id: 'SYV-202610-A9F1B2',
        order_status: 'In_Transit',
      });

      expect(result.acknowledged).toBe(true);
      expect(result.newStatus).toBe(OrderStatus.DELIVERED);
      expect(prisma.order.update).not.toHaveBeenCalled();
    });

    it('should map real Pathao status formats (spaces, underscores, hyphens, event names) accurately', async () => {
      // 1. 'In Transit' (docs slug with space)
      prisma.order.findFirst.mockResolvedValueOnce({ ...mockOrder, status: OrderStatus.BOOKED });
      let res = await service.handleInboundWebhook({
        consignment_id: 'DS-1',
        event: 'order.in-transit',
        order_status: 'In Transit',
        updated_at: '2026-12-30 10:00:01',
      });
      expect(res.newStatus).toBe(OrderStatus.SHIPPED);

      // 2. 'Assigned_for_Delivery' / 'Assigned for Delivery'
      prisma.order.findFirst.mockResolvedValueOnce({ ...mockOrder, status: OrderStatus.BOOKED });
      res = await service.handleInboundWebhook({
        consignment_id: 'DS-2',
        event: 'order.assigned-for-delivery',
        order_status: 'Assigned_for_Delivery',
        updated_at: '2026-12-30 10:00:02',
      });
      expect(res.newStatus).toBe(OrderStatus.SHIPPED);

      // 3. Event-only payload (no order_status) for 'order.assigned-for-delivery'
      prisma.order.findFirst.mockResolvedValueOnce({ ...mockOrder, status: OrderStatus.BOOKED });
      res = await service.handleInboundWebhook({
        consignment_id: 'DS-3',
        event: 'order.assigned-for-delivery',
        updated_at: '2026-12-30 10:00:03',
      });
      expect(res.newStatus).toBe(OrderStatus.SHIPPED);

      // 4. 'Partial_Delivery' / 'Partial Delivered'
      prisma.order.findFirst.mockResolvedValueOnce({ ...mockOrder, status: OrderStatus.SHIPPED });
      res = await service.handleInboundWebhook({
        consignment_id: 'DS-4',
        event: 'order.partial-delivery',
        order_status: 'Partial_Delivery',
        updated_at: '2026-12-30 10:00:04',
      });
      expect(res.newStatus).toBe(OrderStatus.PARTIALLY_DELIVERED);

      prisma.order.findFirst.mockResolvedValueOnce({ ...mockOrder, status: OrderStatus.SHIPPED });
      res = await service.handleInboundWebhook({
        consignment_id: 'DS-5',
        order_status: 'Partial Delivered',
        updated_at: '2026-12-30 10:00:05',
      });
      expect(res.newStatus).toBe(OrderStatus.PARTIALLY_DELIVERED);
    });

    it('should catch up BOOKED -> SHIPPED -> DELIVERED via valid OrderStateMachine steps without relaxing global rules', async () => {
      // Global OrderStateMachine rule remains untouched for normal transitions
      const { OrderStateMachine } = await import('../../orders/state-machine/order-state-machine');
      expect(OrderStateMachine.canTransition(OrderStatus.BOOKED, OrderStatus.DELIVERED)).toBe(false);

      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.BOOKED,
      });
      pathaoApiClient.getOrderInfo = jest.fn().mockResolvedValue({
        data: { order_status: 'Delivered', payment_status: 'unpaid', invoice_id: null },
      });

      const result = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        event: 'order.delivered',
        order_status: 'Delivered',
        updated_at: '2026-12-30 12:00:00',
      });

      expect(result.newStatus).toBe(OrderStatus.DELIVERED);
      // 1 intermediate update (SHIPPED) + 1 final update (DELIVERED)
      expect(prisma.order.update).toHaveBeenCalledTimes(2);
      expect(prisma.order.update.mock.calls[0][0].data.status).toBe(OrderStatus.SHIPPED);
      expect(prisma.order.update.mock.calls[1][0].data.status).toBe(OrderStatus.DELIVERED);
      expect(prisma.orderAuditLog.create).toHaveBeenCalledTimes(2);
      expect(outboxPublisher.publish).toHaveBeenCalledTimes(2);
      expect(redisService.set).toHaveBeenCalledWith(
        expect.stringContaining('2026-12-30 12:00:00'),
        'PROCESSED',
        1800,
      );
    });

    it('should NOT swallow repeated On Hold delivery attempts at different times', async () => {
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.SHIPPED,
      });

      const first = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        event: 'order.on-hold',
        order_status: 'On Hold',
        reason: 'Customer unreachable',
        updated_at: '2026-12-30 10:00:00',
      });

      const second = await service.handleInboundWebhook({
        consignment_id: 'DB1029384',
        event: 'order.on-hold',
        order_status: 'On Hold',
        reason: 'Customer refused to answer',
        updated_at: '2026-12-30 15:00:00',
      });

      expect(first.idempotent).toBeUndefined();
      expect(second.idempotent).toBeUndefined();
      expect(second.acknowledged).toBe(true);
      // Status remains SHIPPED (On Hold must not mutate fulfillment status; only safe metadata like courierProvider)
      const statusMutated = prisma.order.update.mock.calls.some((c: any[]) => c[0]?.data?.status !== undefined);
      expect(statusMutated).toBe(false);
      // Both hold attempts logged to audit trail with distinct idempotency keys
      expect(prisma.orderAuditLog.create).toHaveBeenCalledTimes(2);
      const keys = redisService.set.mock.calls.map((c: any[]) => c[0]);
      expect(keys[0]).not.toBe(keys[1]);
    });

    it('should settle COD on order.paid / Payment_Invoice event and store invoice_id', async () => {
      prisma.order.findFirst.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.DELIVERED,
      });
      pathaoApiClient.getOrderInfo = jest.fn().mockResolvedValue({
        data: { order_status: 'Delivered', payment_status: 'paid', invoice_id: '301226SRKYUDZ' },
      });

      const result = await service.handleInboundWebhook({
        consignment_id: 'DS281226R8H4JN',
        event: 'order.paid',
        order_status: 'Payment_Invoice',
        payment_status: 'paid',
        updated_at: '2026-12-30 16:00:00',
      });

      expect(result.paymentStatus).toBe('paid');
      expect(result.invoiceId).toBe('301226SRKYUDZ');
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            courierPaymentStatus: 'PAID',
            courierInvoiceId: '301226SRKYUDZ',
          }),
        }),
      );
      expect(prisma.orderAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'COURIER_COD_SETTLED' }),
        }),
      );
    });
  });

  describe('syncActiveConsignments', () => {
    it('should sync BOOKED order to DELIVERED with COD settlement via forward catch-up', async () => {
      prisma.order.findMany = jest.fn().mockResolvedValue([
        {
          ...mockOrder,
          status: OrderStatus.BOOKED,
          courierProvider: 'PATHAO',
          courierBookingId: 'DS281226R8H4JN',
          courierPaymentStatus: null,
          courierInvoiceId: null,
          courierDeliveryFeeBdt: null,
          courierCodFeeBdt: null,
          paymentStatus: 'PENDING',
        },
      ]);
      pathaoApiClient.getOrderInfo = jest.fn().mockResolvedValue({
        data: { order_status: 'Delivered', payment_status: 'paid', invoice_id: '301226SRKYUDZ' },
      });
      pathaoApiClient.getTrackingStatus.mockResolvedValue({
        type: 'success',
        data: { delivery_fee: 110, cod_fee: 7.7 },
      });

      const result = await service.syncActiveConsignments(10);

      expect(result.success).toBe(true);
      expect(result.scanned).toBe(1);
      expect(result.updatedCount).toBe(1);
      expect(result.settledCount).toBe(1);
      const lastUpdate = prisma.order.update.mock.calls[prisma.order.update.mock.calls.length - 1][0];
      expect(lastUpdate.data.status).toBe(OrderStatus.DELIVERED);
      expect(lastUpdate.data.courierPaymentStatus).toBe('PAID');
      expect(lastUpdate.data.courierInvoiceId).toBe('301226SRKYUDZ');
      expect(lastUpdate.data.courierDeliveryFeeBdt).toBe(110);
      expect(lastUpdate.data.courierCodFeeBdt).toBe(7.7);
      expect(prisma.orderAuditLog.create).toHaveBeenCalled();
    });

    it('should include trackingCode-only manual orders in sync query and sync them via trackingCode', async () => {
      const manualOrder = {
        ...mockOrder,
        status: OrderStatus.SHIPPED,
        courierProvider: null,
        courierBookingId: null,
        trackingCode: 'DS141226WMP4MR',
        courierPaymentStatus: null,
        courierInvoiceId: null,
        courierDeliveryFeeBdt: null,
        courierCodFeeBdt: null,
        paymentStatus: 'PENDING',
      };
      prisma.order.findMany = jest.fn().mockResolvedValue([manualOrder]);
      pathaoApiClient.getOrderInfo = jest.fn().mockResolvedValue({
        data: { order_status: 'In Transit', payment_status: 'unpaid', invoice_id: null },
      });
      pathaoApiClient.getTrackingStatus.mockResolvedValue({
        type: 'success',
        data: { delivery_fee: 100, cod_fee: 7 },
      });

      const result = await service.syncActiveConsignments(10);

      const findManyArgs = (prisma.order.findMany as jest.Mock).mock.calls[0][0];
      const providerOr = findManyArgs.where.OR;
      const manualBranch = providerOr.find((b: any) => b.courierProvider === null);
      expect(manualBranch.OR).toEqual(
        expect.arrayContaining([
          { courierBookingId: { startsWith: 'D' } },
          { trackingCode: { startsWith: 'D' } },
        ]),
      );

      expect(pathaoApiClient.getOrderInfo).toHaveBeenCalledWith('DS141226WMP4MR');
      expect(result.success).toBe(true);
      expect(result.scanned).toBe(1);
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            courierProvider: 'PATHAO',
            courierPaymentStatus: 'UNPAID',
          }),
        }),
      );
    });
  });

  describe('getTrackingStatus and DLQ', () => {
    it('should query tracking from API client', async () => {
      const tracking = await service.getTrackingStatus('DB1029384');
      expect(tracking.data.consignment_id).toBe('DB1029384');
      expect(pathaoApiClient.getTrackingStatus).toHaveBeenCalledWith('DB1029384');
    });

    it('should retrieve DLQ entries from worker', async () => {
      pathaoBookingWorker.getDlqEntries.mockResolvedValue([
        { jobId: 'job-1', orderNumber: 'SYV-1' },
      ]);
      const dlq = await service.getDlqEntries();
      expect(dlq.length).toBe(1);
    });
  });
});
