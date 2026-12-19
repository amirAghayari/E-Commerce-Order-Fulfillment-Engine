import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { EventBusService } from './event-bus.service.js';
import { EVENT_NAMES } from './event-names.js';
import type { OrderPlacedPayload } from './event-payloads.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';

describe('EventBusService', () => {
  it('runs a handler only once when the same event is emitted twice', async () => {
    const processed = new Set<string>();
    const query = vi.fn(
      async (
        _sql: string,
        [eventId, eventName, handlerName]: string[],
      ) => {
        const key = `${eventId}:${eventName}:${handlerName}`;
        if (processed.has(key)) {
          return [];
        }

        processed.add(key);
        return [{ event_id: eventId }];
      },
    );
    const transaction = vi.fn(
      async <T>(callback: (manager: { query: typeof query }) => Promise<T>) =>
        callback({ query }),
    );
    const moduleRef = await Test.createTestingModule({
      providers: [
        IdempotencyService,
        { provide: DataSource, useValue: { transaction } },
      ],
    }).compile();
    const idempotency = moduleRef.get(IdempotencyService);
    const emitter = new EventEmitter2();
    const eventBus = new EventBusService(emitter);
    const handler = vi.fn();
    const payload: OrderPlacedPayload = {
      eventId: 'event-1',
      occurredAt: new Date().toISOString(),
      orderId: 'order-1',
      userId: 'user-1',
      items: [{ productId: 'product-1', quantity: 1 }],
      amountMinor: 1250,
    };

    emitter.on(EVENT_NAMES.ORDER_PLACED, (event: OrderPlacedPayload) =>
      idempotency.runOnce(
        event.eventId,
        EVENT_NAMES.ORDER_PLACED,
        'test-handler',
        handler,
      ),
    );

    try {
      await eventBus.emit(EVENT_NAMES.ORDER_PLACED, payload);
      await eventBus.emit(EVENT_NAMES.ORDER_PLACED, payload);

      expect(handler).toHaveBeenCalledOnce();
      expect(transaction).toHaveBeenCalledTimes(2);
    } finally {
      emitter.removeAllListeners();
      await moduleRef.close();
    }
  });
});
