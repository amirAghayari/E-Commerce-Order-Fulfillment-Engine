import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogInventoryModule } from '../../catalog-inventory/catalog-inventory.module.js';
import { Product } from '../../catalog-inventory/infrastructure/product.entity.js';
import { CreateCatalogInventory1764970000000 } from '../../../shared/database/migrations/1764970000000-CreateCatalogInventory.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { OrdersModule } from '../orders.module.js';
import { OrdersService } from './orders.service.js';
import { OrderStatus } from '../domain/order.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OrderEntity } from '../infrastructure/order.entity.js';
import { OrderItemEntity } from '../infrastructure/order-item.entity.js';
import { OrderExpirationProcessor } from '../../expirations/processors/order-expiration.processor.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { CreateProcessedEvents1764960000000 } from '../../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { CreateOrderIdempotency1765030000000 } from '../../../shared/database/migrations/1765030000000-CreateOrderIdempotency.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { HardenEventDelivery1765060000000 } from '../../../shared/database/migrations/1765060000000-HardenEventDelivery.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase(
  'Orders and Catalog inventory integration (PostgreSQL)',
  () => {
    let moduleRef: TestingModule;
    let dataSource: DataSource;
    let schemaName: string;
    let orders: OrdersService;

    const productWithStock = '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01';
    const productWithoutStock = '539cf40d-2f63-4a2d-97e6-134efda1c702';

    beforeAll(async () => {
      schemaName = `orders_inventory_${randomUUID().replaceAll('-', '')}`;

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

      const migrationDataSource = new DataSource({
        type: 'postgres',
        url: databaseUrl,
        entities: [Product, OrderEntity, OrderItemEntity],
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
          TypeOrmModule.forRoot({
            type: 'postgres',
            url: databaseUrl,
            entities: [Product, OrderEntity, OrderItemEntity],
            extra: { options: `-c search_path=${schemaName}` },
            synchronize: false,
            migrationsRun: false,
          }),
          CatalogInventoryModule,
          OrdersModule,
        ],
      }).compile();
      await moduleRef.init();

      dataSource = moduleRef.get(DataSource);
      orders = moduleRef.get(OrdersService);
    });

    beforeEach(async () => {
      await dataSource.query(
        'TRUNCATE order_items, orders, stock_reservations, products CASCADE',
      );
      await dataSource.getRepository(Product).save([
        {
          id: productWithStock,
          name: 'Available product',
          priceMinor: 1250,
          availableStock: 5,
          reservedStock: 0,
        },
        {
          id: productWithoutStock,
          name: 'Out of stock product',
          priceMinor: 2000,
          availableStock: 0,
          reservedStock: 0,
        },
      ]);
    });

    afterAll(async () => {
      if (moduleRef) {
        await moduleRef.close();
      }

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

    it('moves an order with available stock to AWAITING_PAYMENT', async () => {
      const order = await orders.createOrder(
        {
          userId: 'user-1',
          items: [{ productId: productWithStock, quantity: 2 }],
        },
        randomUUID(),
      );

      const storedOrder = await waitForOrderStatus(
        order.id,
        OrderStatus.AWAITING_PAYMENT,
      );
      const product = await dataSource
        .getRepository(Product)
        .findOneByOrFail({ id: productWithStock });
      const reservations: Array<{ quantity: number }> = await dataSource.query(
        'SELECT quantity FROM stock_reservations WHERE order_id = $1',
        [order.id],
      );

      expect(storedOrder.status).toBe(OrderStatus.AWAITING_PAYMENT);
      expect(product.availableStock).toBe(3);
      expect(product.reservedStock).toBe(2);
      expect(reservations).toEqual([{ quantity: 2 }]);
    });

    it('moves an order with insufficient stock to FAILED without partial reservation', async () => {
      const order = await orders.createOrder(
        {
          userId: 'user-1',
          items: [
            { productId: productWithStock, quantity: 2 },
            { productId: productWithoutStock, quantity: 1 },
          ],
        },
        randomUUID(),
      );

      const storedOrder = await waitForOrderStatus(
        order.id,
        OrderStatus.FAILED,
      );
      const product = await dataSource
        .getRepository(Product)
        .findOneByOrFail({ id: productWithStock });
      const reservations: Array<{ count: number }> = await dataSource.query(
        'SELECT count(*)::integer AS count FROM stock_reservations WHERE order_id = $1',
        [order.id],
      );

      expect(storedOrder.status).toBe(OrderStatus.FAILED);
      expect(product.availableStock).toBe(5);
      expect(product.reservedStock).toBe(0);
      expect(reservations[0]?.count).toBe(0);
    });

    it('releases reserved stock and publishes inventory.released on order expiry', async () => {
      const order = await orders.createOrder(
        {
          userId: 'user-1',
          items: [{ productId: productWithStock, quantity: 2 }],
        },
        randomUUID(),
      );
      await waitForOrderStatus(order.id, OrderStatus.AWAITING_PAYMENT);

      const emitter = moduleRef.get(EventEmitter2);
      const released = vi.fn();
      emitter.on(EVENT_NAMES.INVENTORY_RELEASED, released);

      try {
        await moduleRef.get(EventBusService).emit(EVENT_NAMES.ORDER_EXPIRED, {
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          orderId: order.id,
        });
        await moduleRef.get(EventBusService).emit(EVENT_NAMES.ORDER_EXPIRED, {
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          orderId: order.id,
        });

        const product = await dataSource
          .getRepository(Product)
          .findOneByOrFail({ id: productWithStock });

        expect(product.availableStock).toBe(5);
        expect(product.reservedStock).toBe(0);
        expect(released).toHaveBeenCalledOnce();
      } finally {
        emitter.removeListener(EVENT_NAMES.INVENTORY_RELEASED, released);
      }
    });

    it('expires unpaid orders and releases stock, but leaves paid orders alone', async () => {
      const eventBus = moduleRef.get(EventBusService);
      const processor = new OrderExpirationProcessor(eventBus);
      const unpaidOrder = await orders.createOrder(
        {
          userId: 'user-unpaid',
          items: [{ productId: productWithStock, quantity: 2 }],
        },
        randomUUID(),
      );
      await waitForOrderStatus(unpaidOrder.id, OrderStatus.AWAITING_PAYMENT);

      await processor.expireOrder(unpaidOrder.id);

      const expiredOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: unpaidOrder.id });
      let product = await dataSource
        .getRepository(Product)
        .findOneByOrFail({ id: productWithStock });
      expect(expiredOrder.status).toBe(OrderStatus.EXPIRED);
      expect(product.availableStock).toBe(5);
      expect(product.reservedStock).toBe(0);

      const paidOrder = await orders.createOrder(
        {
          userId: 'user-paid',
          items: [{ productId: productWithStock, quantity: 1 }],
        },
        randomUUID(),
      );
      await waitForOrderStatus(paidOrder.id, OrderStatus.AWAITING_PAYMENT);
      await eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, {
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        orderId: paidOrder.id,
        userId: 'user-paid',
        amountMinor: paidOrder.totalMinor,
      });

      await processor.expireOrder(paidOrder.id);

      const unchangedPaidOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: paidOrder.id });
      product = await dataSource
        .getRepository(Product)
        .findOneByOrFail({ id: productWithStock });
      expect(unchangedPaidOrder.status).toBe(OrderStatus.PAID);
      expect(product.availableStock).toBe(4);
      expect(product.reservedStock).toBe(1);
    });

    async function waitForOrderStatus(
      orderId: string,
      status: OrderStatus,
      timeoutMs = 5000,
    ): Promise<OrderEntity> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const current = await dataSource
          .getRepository(OrderEntity)
          .findOneByOrFail({ id: orderId });
        if (current.status === status) return current;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      throw new Error(
        `Order ${orderId} did not reach ${status} within ${timeoutMs}ms`,
      );
    }
  },
);
