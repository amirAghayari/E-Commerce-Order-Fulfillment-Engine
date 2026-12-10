import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { ShipmentsRepository } from '../infrastructure/shipments.repository.js';

@Injectable()
export class ShippingService {
  constructor(
    private readonly shipments: ShipmentsRepository,
    private readonly eventBus: EventBusService,
  ) {}

  async dispatchForPaidOrder(orderId: string): Promise<void> {
    const requestId = randomUUID();
    const confirmation = await this.eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CONFIRMED,
      {
        eventId: requestId,
        requestId,
        occurredAt: new Date().toISOString(),
        orderId,
      },
    );
    if (!confirmation.eligible) return;

    const shipment = await this.shipments.findOrCreateForOrder(orderId);
    await this.eventBus.emit(EVENT_NAMES.SHIPMENT_DISPATCHED, {
      eventId: `shipment:${shipment.id}:dispatched`,
      occurredAt: shipment.dispatchedAt.toISOString(),
      orderId: shipment.orderId,
      trackingCode: shipment.trackingCode,
    });
  }
}
