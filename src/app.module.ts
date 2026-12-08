import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { RedisModule } from './shared/redis/redis.module.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { EventsModule } from './shared/events/events.module.js';
import { IdempotencyModule } from './shared/idempotency/idempotency.module.js';
import { CatalogInventoryModule } from './modules/catalog-inventory/catalog-inventory.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsWalletModule } from './modules/payments-wallet/payments-wallet.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'e-commerce-order-fulfillment-engine',
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    DatabaseModule,
    RedisModule,
    EventsModule,
    IdempotencyModule,
    CatalogInventoryModule,
    OrdersModule,
    PaymentsWalletModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
