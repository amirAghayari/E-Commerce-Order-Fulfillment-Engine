import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsModule } from '../../shared/events/events.module.js';
import { ShippingService } from './application/shipping.service.js';
import { ShippingListener } from './listeners/shipping.listener.js';
import { ShipmentEntity } from './infrastructure/shipment.entity.js';
import { ShipmentsRepository } from './infrastructure/shipments.repository.js';

@Module({
  imports: [TypeOrmModule.forFeature([ShipmentEntity]), EventsModule],
  providers: [ShippingService, ShippingListener, ShipmentsRepository],
})
export class ShippingModule {}
