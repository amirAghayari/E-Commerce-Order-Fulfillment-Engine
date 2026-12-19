import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventsModule } from '../../../shared/events/events.module.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { EngagementListener } from './engagement.listener.js';
import { EngagementService } from '../application/engagement.service.js';

describe('EngagementListener', () => {
  it('propagates engagement failures so the outbox can retry them', async () => {
    const engagement = {
      handlePaymentCompleted: vi
        .fn()
        .mockRejectedValue(new Error('simulated payment engagement failure')),
      handleOrderExpired: vi
        .fn()
        .mockRejectedValue(new Error('simulated expiry engagement failure')),
      handleShipmentDispatched: vi
        .fn()
        .mockRejectedValue(new Error('simulated shipment engagement failure')),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [EventsModule],
      providers: [
        EngagementListener,
        { provide: EngagementService, useValue: engagement },
      ],
    }).compile();
    await moduleRef.init();

    const eventBus = moduleRef.get(EventBusService);
    const emitter = moduleRef.get(EventEmitter2);
    const otherHandlers = {
      payment: vi.fn(),
      expiry: vi.fn(),
      shipment: vi.fn(),
    };
    emitter.on(EVENT_NAMES.PAYMENT_COMPLETED, otherHandlers.payment);
    emitter.on(EVENT_NAMES.ORDER_EXPIRED, otherHandlers.expiry);
    emitter.on(EVENT_NAMES.SHIPMENT_DISPATCHED, otherHandlers.shipment);

    try {
      await expect(
        eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, {
          eventId: 'payment-event',
          occurredAt: new Date().toISOString(),
          orderId: 'order-1',
          userId: 'user-1',
          amountMinor: 1250,
        }),
      ).rejects.toThrow('simulated payment engagement failure');
      await expect(
        eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, {
          eventId: 'expiry-event',
          occurredAt: new Date().toISOString(),
          orderId: 'order-2',
        }),
      ).rejects.toThrow('simulated expiry engagement failure');
      await expect(
        eventBus.emit(EVENT_NAMES.SHIPMENT_DISPATCHED, {
          eventId: 'shipment-event',
          occurredAt: new Date().toISOString(),
          orderId: 'order-3',
          trackingCode: 'TRK-123',
        }),
      ).rejects.toThrow('simulated shipment engagement failure');

      expect(engagement.handlePaymentCompleted).toHaveBeenCalledOnce();
      expect(engagement.handleOrderExpired).toHaveBeenCalledOnce();
      expect(engagement.handleShipmentDispatched).toHaveBeenCalledOnce();
      expect(otherHandlers.payment).toHaveBeenCalledOnce();
      expect(otherHandlers.expiry).toHaveBeenCalledOnce();
      expect(otherHandlers.shipment).toHaveBeenCalledOnce();
    } finally {
      emitter.removeListener(
        EVENT_NAMES.PAYMENT_COMPLETED,
        otherHandlers.payment,
      );
      emitter.removeListener(EVENT_NAMES.ORDER_EXPIRED, otherHandlers.expiry);
      emitter.removeListener(
        EVENT_NAMES.SHIPMENT_DISPATCHED,
        otherHandlers.shipment,
      );
      await moduleRef.close();
    }
  });
});
