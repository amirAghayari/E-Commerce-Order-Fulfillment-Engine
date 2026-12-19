import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogInventoryModule } from '../catalog-inventory/catalog-inventory.module.js';
import { Product } from '../catalog-inventory/infrastructure/product.entity.js';
import { OrderStatus } from '../orders/domain/order.js';
import { OrderEntity } from '../orders/infrastructure/order.entity.js';
import { OrderItemEntity } from '../orders/infrastructure/order-item.entity.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OrdersService } from '../orders/application/orders.service.js';
import { CreateCatalogInventory1764970000000 } from '../../shared/database/migrations/1764970000000-CreateCatalogInventory.js';
import { CreateOrders1764980000000 } from '../../shared/database/migrations/1764980000000-CreateOrders.js';
import { RedisModule } from '../../shared/redis/redis.module.js';
import { REDIS_CLIENT } from '../../shared/redis/redis.provider.js';
import { EventBusService } from '../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../shared/events/event-names.js';
import { ExpirationsModule } from './expirations.module.js';
import { HardenOrderProcessing1765020000000 } from '../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { CreateProcessedEvents1764960000000 } from '../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { CreateOrderIdempotency1765030000000 } from '../../shared/database/migrations/1765030000000-CreateOrderIdempotency.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { HardenEventDelivery1765060000000 } from '../../shared/database/migrations/1765060000000-HardenEventDelivery.js';
import {
  getOrderExpirationJobId,
  ORDER_EXPIRATIONS_QUEUE,
  type OrderExpirationJobData,
} from './expiration-queue.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const describeWithServices = databaseUrl && redisUrl ? describe : describe.skip;
const expirationDelayMs = 2000;

describeWithServices('Expirations integration (PostgreSQL and Redis)', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let orders: OrdersService;
  let eventBus: EventBusService;
  let queue: Queue<OrderExpirationJobData>;
  let redis: Redis;
  let schemaName: string;

  const productId = 'c2dc70ac-fdd9-4c7a-8c43-4efb72ffb126';

  beforeAll(async () => {
    schemaName = `expiration_test_${randomUUID().replaceAll('-', '')}`;

    const adminDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
    });
    await adminDataSource.initialize();
    try {
      await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);
    } finally {
      await adminDataSource.destroy();
    }

    const entities = [Product, OrderEntity, OrderItemEntity];
    const migrationDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities,
      migrations: [
        CreateProcessedEvents1764960000000,
        CreateCatalogInventory1764970000000,
        CreateOrders1764980000000,
        HardenOrderProcessing1765020000000,
        CreateOrderIdempotency1765030000000,
        HardenFulfillmentConcurrency1765040000000,
        HardenEventDelivery1765060000000,
      ],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await migrationDataSource.initialize();
    try {
      await migrationDataSource.runMigrations();
    } finally {
      await migrationDataSource.destroy();
    }

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              REDIS_URL: redisUrl,
              ORDER_EXPIRATION_MS: expirationDelayMs,
            }),
          ],
        }),
        TypeOrmModule.forRoot({
          type: 'postgres',
          url: databaseUrl,
          entities,
          extra: { options: `-c search_path=${schemaName}` },
          synchronize: false,
          migrationsRun: false,
        }),
        RedisModule,
        BullModule.forRootAsync({
          imports: [RedisModule],
          inject: [REDIS_CLIENT],
          useFactory: (client: Redis) => ({ connection: client }),
        }),
        CatalogInventoryModule,
        OrdersModule,
        ExpirationsModule,
      ],
    }).compile();
    await moduleRef.init();

    dataSource = moduleRef.get(DataSource);
    orders = moduleRef.get(OrdersService);
    eventBus = moduleRef.get(EventBusService);
    queue = moduleRef.get(getQueueToken(ORDER_EXPIRATIONS_QUEUE));
    redis = moduleRef.get(REDIS_CLIENT);
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE order_items, orders, stock_reservations, products CASCADE',
    );
    await dataSource.getRepository(Product).save({
      id: productId,
      name: 'Expiration integration product',
      priceMinor: 1250,
      availableStock: 5,
      reservedStock: 0,
    });
  });

  afterAll(async () => {
    if (moduleRef) await moduleRef.close();
    if (redis && redis.status !== 'end') await redis.quit();
    if (!schemaName) return;

    const cleanupDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
    });
    await cleanupDataSource.initialize();
    try {
      await cleanupDataSource.query(
        `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`,
      );
    } finally {
      await cleanupDataSource.destroy();
    }
  });

  it('expires unpaid orders after the configured delay and releases stock', async () => {
    const order = await orders.createOrder(
      {
        userId: 'expiration-unpaid',
        items: [{ productId, quantity: 2 }],
      },
      randomUUID(),
    );

    await waitFor(async () => {
      const currentOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: order.id });
      const product = await dataSource
        .getRepository(Product)
        .findOneByOrFail({ id: productId });

      return (
        currentOrder.status === OrderStatus.EXPIRED &&
        product.availableStock === 5 &&
        product.reservedStock === 0
      );
    });

    await waitFor(async () => {
      const completedJob = await queue.getJob(
        getOrderExpirationJobId(order.id),
      );
      return (
        completedJob === undefined ||
        (await completedJob.getState()) === 'completed'
      );
    });
  });

  it('removes the job for paid orders and leaves their reservation unchanged', async () => {
    const order = await orders.createOrder(
      {
        userId: 'expiration-paid',
        items: [{ productId, quantity: 2 }],
      },
      randomUUID(),
    );
    await waitFor(async () => {
      const currentOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: order.id });
      return currentOrder.status === OrderStatus.AWAITING_PAYMENT;
    });
    await eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      orderId: order.id,
      userId: 'expiration-paid',
      amountMinor: order.totalMinor,
    });

    expect(
      await queue.getJob(getOrderExpirationJobId(order.id)),
    ).toBeUndefined();
    await new Promise((resolve) =>
      setTimeout(resolve, expirationDelayMs + 500),
    );

    const currentOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });
    const product = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: productId });
    expect(currentOrder.status).toBe(OrderStatus.PAID);
    expect(product.availableStock).toBe(3);
    expect(product.reservedStock).toBe(2);
  });

  async function waitFor(
    condition: () => Promise<boolean>,
    timeoutMs = expirationDelayMs + 5000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error(`Condition was not met within ${timeoutMs}ms`);
  }
});
