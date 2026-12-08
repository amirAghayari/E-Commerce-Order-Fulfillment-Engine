import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsModule } from '../../shared/events/events.module.js';
import { OrdersService } from './application/orders.service.js';
import { OrdersController } from './presentation/orders.controller.js';
import { OrderEntity } from './infrastructure/order.entity.js';
import { OrderItemEntity } from './infrastructure/order-item.entity.js';
import { OrdersRepository } from './infrastructure/orders.repository.js';
import { CatalogPricingAdapter } from './infrastructure/catalog-pricing.adapter.js';
import { PRODUCT_PRICING_PORT } from './application/ports/product-pricing.port.js';
import { OrdersInventoryListener } from './listeners/orders-inventory.listener.js';
import { OrdersPaymentListener } from './listeners/orders-payment.listener.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrderEntity, OrderItemEntity]),
    EventsModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrdersRepository,
    OrdersInventoryListener,
    OrdersPaymentListener,
    CatalogPricingAdapter,
    {
      provide: PRODUCT_PRICING_PORT,
      useExisting: CatalogPricingAdapter,
    },
  ],
})
export class OrdersModule {}
