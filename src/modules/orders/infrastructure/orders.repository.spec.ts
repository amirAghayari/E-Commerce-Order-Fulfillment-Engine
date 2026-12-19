import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../domain/order.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { OrdersRepository } from './orders.repository.js';
import { OrderEntity } from './order.entity.js';
import { OrderItemEntity } from './order-item.entity.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { CreateOrderIdempotency1765030000000 } from '../../../shared/database/migrations/1765030000000-CreateOrderIdempotency.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { CreateProcessedEvents1764960000000 } from '../../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { HardenEventDelivery1765060000000 } from '../../../shared/database/migrations/1765060000000-HardenEventDelivery.js';
import { IdempotencyService } from '../../../shared/idempotency/idempotency.service.js';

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
        CreateOrderIdempotency1765030000000,
        HardenFulfillmentConcurrency1765040000000,
        CreateProcessedEvents1764960000000,
        HardenEventDelivery1765060000000,
      ],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();
    repository = new OrdersRepository(
      dataSource,
      new IdempotencyService(dataSource),
    );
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
    const result = await repository.create(
      {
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
      },
      {
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
      },
      {
        key: randomUUID(),
        requestHash: 'a'.repeat(64),
      },
    );
    const order = result.response;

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

  it('fences a payment claim by payment event and token', async () => {
    const order = await dataSource.getRepository(OrderEntity).save({
      userId: 'user-claim',
      status: OrderStatus.AWAITING_PAYMENT,
      totalMinor: 2500,
      items: [],
    });

    const first = await repository.claimPayment(order.id, 'payment-a');
    const competing = await repository.claimPayment(order.id, 'payment-b');
    const retry = await repository.claimPayment(order.id, 'payment-a');

    expect(first.claimed).toBe(true);
    expect(first.claimToken).toEqual(expect.any(String));
    expect(competing).toEqual({ claimed: false, claimToken: null });
    expect(retry).toEqual(first);

    const wrongToken = await dataSource.transaction((manager) =>
      repository.confirmPaid(manager, order.id, randomUUID()),
    );
    expect(wrongToken).toBe(false);

    const confirmed = await dataSource.transaction((manager) =>
      repository.confirmPaid(manager, order.id, first.claimToken as string),
    );
    const paidOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });

    expect(confirmed).toBe(true);
    expect(paidOrder.status).toBe(OrderStatus.PAID);
    expect(paidOrder.paymentClaimToken).toBeNull();
  });

  it('refuses to confirm a claim after the order has left PAYMENT_PROCESSING', async () => {
    const order = await dataSource.getRepository(OrderEntity).save({
      userId: 'user-expired-claim',
      status: OrderStatus.AWAITING_PAYMENT,
      totalMinor: 2500,
      items: [],
    });
    const claim = await repository.claimPayment(order.id, 'payment-expired');

    await dataSource
      .getRepository(OrderEntity)
      .update({ id: order.id }, { status: OrderStatus.EXPIRED });

    const confirmed = await dataSource.transaction((manager) =>
      repository.confirmPaid(manager, order.id, claim.claimToken as string),
    );

    expect(confirmed).toBe(false);
  });
});
