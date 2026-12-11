import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../domain/order.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { OrdersRepository } from './orders.repository.js';
import { OrderEntity } from './order.entity.js';
import { OrderItemEntity } from './order-item.entity.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('OrdersRepository (PostgreSQL)', () => {
  let dataSource: DataSource;
  let schemaName: string;
  let repository: OrdersRepository;

  beforeAll(async () => {
    schemaName = `orders_test_${randomUUID().replaceAll('-', '')}`;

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

    dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities: [OrderEntity, OrderItemEntity],
      migrations: [
        CreateOrders1764980000000,
        HardenOrderProcessing1765020000000,
      ],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();
    repository = new OrdersRepository(dataSource);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }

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

  it('persists an order and its item snapshot in one transaction', async () => {
    const productId = '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01';
    const order = await repository.create({
      userId: 'user-1',
      status: OrderStatus.PENDING,
      totalMinor: 2500,
      items: [
        {
          productId,
          quantity: 2,
          unitPriceMinor: 1250,
          lineTotalMinor: 2500,
        },
      ],
    }, {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
    });

    const storedItems: Array<{
      product_id: string;
      quantity: number;
      unit_price_minor: number;
      line_total_minor: number;
    }> = await dataSource.query(
      'SELECT product_id, quantity, unit_price_minor, line_total_minor FROM order_items WHERE order_id = $1',
      [order.id],
    );

    expect(order.status).toBe(OrderStatus.PENDING);
    expect(order.totalMinor).toBe(2500);
    expect(storedItems).toEqual([
      {
        product_id: productId,
        quantity: 2,
        unit_price_minor: 1250,
        line_total_minor: 2500,
      },
    ]);
  });
});
