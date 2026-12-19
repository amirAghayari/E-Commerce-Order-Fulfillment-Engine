import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateCatalogInventory1764970000000 } from '../../../shared/database/migrations/1764970000000-CreateCatalogInventory.js';
import { CatalogInventoryService } from './catalog-inventory.service.js';
import { Product } from '../infrastructure/product.entity.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { StockReservationRepository } from '../infrastructure/stock-reservation.repository.js';
import { InsufficientStockError } from '../domain/insufficient-stock.error.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { CreateProcessedEvents1764960000000 } from '../../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { IdempotencyService } from '../../../shared/idempotency/idempotency.service.js';
import { HardenEventDelivery1765060000000 } from '../../../shared/database/migrations/1765060000000-HardenEventDelivery.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('CatalogInventoryService (PostgreSQL)', () => {
  let adminDataSource: DataSource;
  let dataSource: DataSource;
  let schemaName: string;
  let service: CatalogInventoryService;
  let product: Product;

  beforeAll(async () => {
    schemaName = `catalog_test_${randomUUID().replaceAll('-', '')}`;
    adminDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
    });
    await adminDataSource.initialize();
    await adminDataSource.query(`CREATE SCHEMA "${schemaName}"`);
    await adminDataSource.destroy();

    dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities: [Product],
      migrations: [
        CreateProcessedEvents1764960000000,
        CreateCatalogInventory1764970000000,
        CreateOrders1764980000000,
        HardenOrderProcessing1765020000000,
        HardenFulfillmentConcurrency1765040000000,
        HardenEventDelivery1765060000000,
      ],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();

    service = new CatalogInventoryService(
      new ProductRepository(dataSource.getRepository(Product)),
      new StockReservationRepository(
        dataSource,
        new IdempotencyService(dataSource),
      ),
    );
  });

  beforeEach(async () => {
    product = await dataSource.getRepository(Product).save({
      id: randomUUID(),
      name: 'Concurrent stock test',
      priceMinor: 1250,
      availableStock: 10,
      reservedStock: 0,
    });
  });

  afterEach(async () => {
    await dataSource.query('TRUNCATE stock_reservations, products CASCADE');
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

  it('allows exactly ten of fifty simultaneous one-unit reservations', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, index) =>
        service.reserveStock(
          `order-${index}`,
          [{ productId: product.id, quantity: 1 }],
          { eventId: `event-${index}`, occurredAt: new Date().toISOString() },
        ),
      ),
    );

    const successful = results.filter(
      (result) => result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    const currentProduct = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: product.id });
    const reservations: Array<{ count: number }> = await dataSource.query(
      'SELECT count(*)::integer AS count FROM stock_reservations',
    );

    expect({
      successful: successful.length,
      rejected: rejected.length,
      availableStock: currentProduct.availableStock,
      reservedStock: currentProduct.reservedStock,
      reservationCount: reservations[0]?.count,
    }).toEqual({
      successful: 10,
      rejected: 40,
      availableStock: 0,
      reservedStock: 10,
      reservationCount: 10,
    });
    expect(
      rejected.every(
        (result) => result.reason instanceof InsufficientStockError,
      ),
    ).toBe(true);
  });

  it('reserves an order once and releases its stock only once', async () => {
    const items = [{ productId: product.id, quantity: 3 }];

    const metadata = {
      eventId: 'repeat-event',
      occurredAt: new Date().toISOString(),
    };
    await service.reserveStock('repeat-order', items, metadata);
    await service.reserveStock('repeat-order', items, metadata);
    await service.releaseStock('repeat-order', {
      eventId: 'release-event',
      occurredAt: new Date().toISOString(),
    });
    await service.releaseStock('repeat-order', {
      eventId: 'release-event',
      occurredAt: new Date().toISOString(),
    });

    const currentProduct = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: product.id });

    expect(currentProduct.availableStock).toBe(10);
    expect(currentProduct.reservedStock).toBe(0);
  });

  it('does not reserve stock again when order.placed is replayed after release', async () => {
    const items = [{ productId: product.id, quantity: 3 }];
    const placed = {
      eventId: 'replayed-placement',
      occurredAt: new Date().toISOString(),
    };

    await service.reserveStock('replayed-order', items, placed);
    await service.releaseStock('replayed-order', {
      eventId: 'expiry-event',
      occurredAt: new Date().toISOString(),
    });

    const replay = await service.reserveStock('replayed-order', items, placed);

    const currentProduct = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: product.id });
    const reservations: Array<{ count: number }> = await dataSource.query(
      'SELECT count(*)::integer AS count FROM stock_reservations WHERE order_id = $1',
      ['replayed-order'],
    );

    expect(replay).toBe('released');
    expect(currentProduct.availableStock).toBe(10);
    expect(currentProduct.reservedStock).toBe(0);
    expect(reservations[0]?.count).toBe(0);
  });

  it('keeps release terminal when it arrives before order.placed', async () => {
    await service.releaseStock('early-release-order', {
      eventId: 'early-release',
      occurredAt: new Date().toISOString(),
    });

    const result = await service.reserveStock(
      'early-release-order',
      [{ productId: product.id, quantity: 2 }],
      {
        eventId: 'late-placement',
        occurredAt: new Date().toISOString(),
      },
    );

    const currentProduct = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: product.id });

    expect(result).toBe('released');
    expect(currentProduct.availableStock).toBe(10);
    expect(currentProduct.reservedStock).toBe(0);
  });
});
