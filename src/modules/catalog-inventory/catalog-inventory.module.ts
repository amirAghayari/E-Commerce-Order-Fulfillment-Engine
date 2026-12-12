import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogInventoryService } from './application/catalog-inventory.service.js';
import { CatalogInventoryController } from './presentation/catalog-inventory.controller.js';
import { Product } from './infrastructure/product.entity.js';
import { ProductRepository } from './infrastructure/product.repository.js';
import { StockReservationRepository } from './infrastructure/stock-reservation.repository.js';
import { CatalogPricingListener } from './listeners/catalog-pricing.listener.js';
import { CatalogInventoryListener } from './listeners/catalog-inventory.listener.js';
import { EventsModule } from '../../shared/events/events.module.js';
import { IdempotencyModule } from '../../shared/idempotency/idempotency.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product]),
    EventsModule,
    IdempotencyModule,
  ],
  controllers: [CatalogInventoryController],
  providers: [
    CatalogInventoryService,
    ProductRepository,
    StockReservationRepository,
    CatalogPricingListener,
    CatalogInventoryListener,
  ],
})
export class CatalogInventoryModule {}
