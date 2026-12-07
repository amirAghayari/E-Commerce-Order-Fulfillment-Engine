import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateCatalogInventory1764970000000 } from '../../../shared/database/migrations/1764970000000-CreateCatalogInventory.js';
import { CatalogInventoryService } from './catalog-inventory.service.js';
import { Product } from '../infrastructure/product.entity.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { StockReservationRepository } from '../infrastructure/stock-reservation.repository.js';
import { InsufficientStockError } from '../domain/insufficient-stock.error.js';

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
      migrations: [CreateCatalogInventory1764970000000],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();

    service = new CatalogInventoryService(
      new ProductRepository(dataSource.getRepository(Product)),
      new StockReservationRepository(dataSource),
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
        service.reserveStock(`order-${index}`, [
          { productId: product.id, quantity: 1 },
        ]),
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

    await service.reserveStock('repeat-order', items);
    await service.reserveStock('repeat-order', items);
    await service.releaseStock('repeat-order');
    await service.releaseStock('repeat-order');

    const currentProduct = await dataSource
      .getRepository(Product)
      .findOneByOrFail({ id: product.id });

    expect(currentProduct.availableStock).toBe(10);
    expect(currentProduct.reservedStock).toBe(0);
  });
});
