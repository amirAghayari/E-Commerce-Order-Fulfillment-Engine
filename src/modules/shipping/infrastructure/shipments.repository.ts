import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ShipmentEntity } from './shipment.entity.js';
import { appendOutboxEvent } from '../../../shared/events/outbox-event.store.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type { ShipmentDispatchedPayload } from '../../../shared/events/event-payloads.js';

@Injectable()
export class ShipmentsRepository {
  constructor(private readonly dataSource: DataSource) {}

  async findOrCreateForOrder(orderId: string): Promise<ShipmentEntity> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`shipment:${orderId}`],
      );

      const shipments = manager.getRepository(ShipmentEntity);
      const existing = await shipments.findOneBy({ orderId });
      if (existing) return existing;

      const shipment = await shipments.save(
        shipments.create({
          orderId,
          trackingCode: `TRK-${randomUUID().replaceAll('-', '').toUpperCase()}`,
        }),
      );
      const event: ShipmentDispatchedPayload = {
        eventId: `shipment:${shipment.id}:dispatched`,
        occurredAt: shipment.dispatchedAt.toISOString(),
        orderId: shipment.orderId,
        trackingCode: shipment.trackingCode,
      };
      await appendOutboxEvent(manager, EVENT_NAMES.SHIPMENT_DISPATCHED, event);
      return shipment;
    });
  }
}
