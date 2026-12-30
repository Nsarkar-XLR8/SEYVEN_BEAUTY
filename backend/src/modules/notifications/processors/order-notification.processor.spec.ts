import { OrderNotificationProcessor } from './order-notification.processor';

describe('OrderNotificationProcessor DLQ safety', () => {
  let processor: OrderNotificationProcessor;
  let dlqQueue: { add: jest.Mock };
  let prisma: {
    order: { findFirst: jest.Mock };
    orderAuditLog: { create: jest.Mock };
    systemAuditLog?: undefined;
  };

  beforeEach(() => {
    dlqQueue = { add: jest.fn().mockResolvedValue({ id: 'dlq-1' }) };
    prisma = {
      order: { findFirst: jest.fn().mockResolvedValue({ id: '11111111-1111-1111-1111-111111111111', status: 'PLACED' }) },
      orderAuditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
      systemAuditLog: undefined,
    };

    processor = new OrderNotificationProcessor(
      dlqQueue as any,
      {} as any,
      {} as any,
      prisma as any,
    );
    jest.spyOn(processor['logger'], 'log').mockImplementation(() => {});
    jest.spyOn(processor['logger'], 'error').mockImplementation(() => {});
    jest.spyOn(processor['logger'], 'warn').mockImplementation(() => {});
  });

  function makeJob(attemptsMade = 3, attempts = 3) {
    return {
      id: 'job-123',
      attemptsMade,
      opts: { attempts },
      data: { orderNumber: 'SYV-20261230-YWYV', _emailSent: true, _telegramSent: false },
    } as any;
  }

  it('does nothing before max attempts are exhausted', async () => {
    await processor.onFailed(makeJob(1, 3), new Error('Telegram alert failed'));
    expect(dlqQueue.add).not.toHaveBeenCalled();
  });

  it('persists to Redis DLQ and OrderAuditLog without crashing on missing systemAuditLog', async () => {
    await expect(
      processor.onFailed(makeJob(3, 3), new Error('Telegram: Telegram alert failed')),
    ).resolves.toBeUndefined();

    expect(dlqQueue.add).toHaveBeenCalledTimes(1);
    expect(prisma.orderAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: '11111111-1111-1111-1111-111111111111',
          action: 'NOTIFICATION_DLQ',
        }),
      }),
    );
  });

  it('still completes Redis DLQ commit when DB audit lookup fails (no unhandled error)', async () => {
    prisma.order.findFirst.mockRejectedValue(new Error('DB timeout'));

    await expect(
      processor.onFailed(makeJob(3, 3), new Error('Telegram alert failed')),
    ).resolves.toBeUndefined();

    expect(dlqQueue.add).toHaveBeenCalledTimes(1);
    expect(prisma.orderAuditLog.create).not.toHaveBeenCalled();
    expect(processor['logger'].log).toHaveBeenCalledWith(
      expect.stringContaining('[DLQ Safely Committed]'),
    );
  });

  it('still completes Redis DLQ commit when order is not found in DB', async () => {
    prisma.order.findFirst.mockResolvedValue(null);

    await expect(
      processor.onFailed(makeJob(3, 3), new Error('Telegram alert failed')),
    ).resolves.toBeUndefined();

    expect(dlqQueue.add).toHaveBeenCalledTimes(1);
    expect(processor['logger'].log).toHaveBeenCalledWith(
      expect.stringContaining('[DLQ Safely Committed]'),
    );
  });
});
