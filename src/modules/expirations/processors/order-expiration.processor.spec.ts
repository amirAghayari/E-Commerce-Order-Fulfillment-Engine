import { Test } from '@nestjs/testing';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { OrderExpirationProcessor } from './order-expiration.processor.js';

describe('OrderExpirationProcessor', () => {
  const eventBus = {
    request: vi.fn(),
    emit: vi.fn().mockResolvedValue(undefined),
  };
  let processor: OrderExpirationProcessor;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrderExpirationProcessor,
        { provide: EventBusService, useValue: eventBus },
      ],
    }).compile();
    processor = moduleRef.get(OrderExpirationProcessor);
  });

  it('emits order.expired only when Orders confirms the order expired', async () => {
    eventBus.request.mockResolvedValue({
      requestId: 'request-1',
      expiredEvent: {
        eventId: 'order-expired:order-123',
        occurredAt: '2026-12-10T12:00:00.000Z',
        orderId: 'order-123',
      },
    });

    await processor.expireOrder('order-123');

    expect(eventBus.request).toHaveBeenCalledWith(
      EVENT_NAMES.ORDER_EXPIRATION_REQUESTED,
      expect.objectContaining({ orderId: 'order-123' }),
    );
    expect(eventBus.emit).toHaveBeenCalledWith(
      EVENT_NAMES.ORDER_EXPIRED,
      expect.objectContaining({
        eventId: 'order-expired:order-123',
        orderId: 'order-123',
      }),
    );
  });

  it('does not expire an order that is no longer awaiting payment', async () => {
    eventBus.request.mockResolvedValue({
      requestId: 'request-1',
      expiredEvent: null,
    });

    await processor.expireOrder('order-123');

    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  it('expires an abandoned payment claim after its lease ends', async () => {
    const expiredEvent = {
      eventId: 'order-expired:order-123',
      occurredAt: '2026-12-10T12:00:00.000Z',
      orderId: 'order-123',
    };
    eventBus.request.mockResolvedValue({
      requestId: 'request-2',
      expiredEvent,
    });

    await processor.recoverPayment('order-123');

    expect(eventBus.request).toHaveBeenCalledWith(
      EVENT_NAMES.ORDER_PAYMENT_RECOVERY_REQUESTED,
      expect.objectContaining({ orderId: 'order-123' }),
    );
    expect(eventBus.emit).toHaveBeenCalledWith(
      EVENT_NAMES.ORDER_EXPIRED,
      expiredEvent,
    );
  });
});
