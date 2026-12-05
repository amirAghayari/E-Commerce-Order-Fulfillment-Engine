import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogInventoryService } from './application/catalog-inventory.service.js';
import { CatalogInventoryController } from './presentation/catalog-inventory.controller.js';
import { Product } from './infrastructure/product.entity.js';
import { ProductRepository } from './infrastructure/product.repository.js';
import { StockReservationRepository } from './infrastructure/stock-reservation.repository.js';

@Module({
  imports: [TypeOrmModule.forFeature([Product])],
  controllers: [CatalogInventoryController],
  providers: [
    CatalogInventoryService,
    ProductRepository,
    StockReservationRepository,
  ],
})
export class CatalogInventoryModule {}
