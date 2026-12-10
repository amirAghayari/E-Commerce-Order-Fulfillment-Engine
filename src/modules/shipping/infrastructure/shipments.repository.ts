import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ShipmentEntity } from './shipment.entity.js';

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

      return shipments.save(
        shipments.create({
          orderId,
          trackingCode: `TRK-${randomUUID().replaceAll('-', '').toUpperCase()}`,
        }),
      );
    });
  }
}
