import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { RedisModule } from './shared/redis/redis.module.js';
import { REDIS_CLIENT } from './shared/redis/redis.provider.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { EventsModule } from './shared/events/events.module.js';
import { IdempotencyModule } from './shared/idempotency/idempotency.module.js';
import { CatalogInventoryModule } from './modules/catalog-inventory/catalog-inventory.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsWalletModule } from './modules/payments-wallet/payments-wallet.module.js';
import { ExpirationsModule } from './modules/expirations/expirations.module.js';
import { ShippingModule } from './modules/shipping/shipping.module.js';
import { EngagementModule } from './modules/engagement/engagement.module.js';
import { HealthModule } from './modules/health/health.module.js';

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
    BullModule.forRootAsync({
      imports: [RedisModule],
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis) => ({
        connection: redis,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 }, // backoff used for retries, in milliseconds
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      }),
    }),
    EventsModule,
    IdempotencyModule,
    CatalogInventoryModule,
    OrdersModule,
    PaymentsWalletModule,
    ExpirationsModule,
    ShippingModule,
    EngagementModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
