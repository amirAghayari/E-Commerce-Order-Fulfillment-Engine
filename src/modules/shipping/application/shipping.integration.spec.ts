import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsModule } from '../../../shared/events/events.module.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { CreateShipments1765000000000 } from '../../../shared/database/migrations/1765000000000-CreateShipments.js';
import { OrderStatus } from '../../orders/domain/order.js';
import { OrderEntity } from '../../orders/infrastructure/order.entity.js';
import { OrderItemEntity } from '../../orders/infrastructure/order-item.entity.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { ShipmentEntity } from '../infrastructure/shipment.entity.js';
import { ShippingModule } from '../shipping.module.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Shipping integration (PostgreSQL)', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let eventBus: EventBusService;
  let schemaName: string;

  beforeAll(async () => {
    schemaName = `shipping_test_${randomUUID().replaceAll('-', '')}`;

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

    const entities = [OrderEntity, OrderItemEntity, ShipmentEntity];
    const migrationDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities,
      migrations: [CreateOrders1764980000000, CreateShipments1765000000000],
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
          entities,
          extra: { options: `-c search_path=${schemaName}` },
          synchronize: false,
          migrationsRun: false,
        }),
        EventsModule,
        OrdersModule,
        ShippingModule,
      ],
    }).compile();
    await moduleRef.init();

    dataSource = moduleRef.get(DataSource);
    eventBus = moduleRef.get(EventBusService);
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE shipments, order_items, orders CASCADE');
  });

  afterAll(async () => {
    if (moduleRef) await moduleRef.close();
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

  it('moves a paid order to SHIPPED with one stable tracking code', async () => {
    const order = await dataSource.getRepository(OrderEntity).save({
      userId: 'shipping-user',
      status: OrderStatus.AWAITING_PAYMENT,
      totalMinor: 1250,
      items: [],
    });
    const dispatched = vi.fn();
    const emitter = moduleRef.get(EventEmitter2);
    emitter.on(EVENT_NAMES.SHIPMENT_DISPATCHED, dispatched);

    try {
      const paymentCompleted = {
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        userId: order.userId,
        amountMinor: order.totalMinor,
      };
      await Promise.all([
        eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, paymentCompleted),
        eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, {
          ...paymentCompleted,
          eventId: randomUUID(),
        }),
      ]);

      const shipment = await dataSource
        .getRepository(ShipmentEntity)
        .findOneByOrFail({ orderId: order.id });
      const updatedOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: order.id });
      const shipmentCount: Array<{ count: number }> = await dataSource.query(
        'SELECT count(*)::integer AS count FROM shipments WHERE order_id = $1',
        [order.id],
      );

      expect(updatedOrder.status).toBe(OrderStatus.SHIPPED);
      expect(shipment.trackingCode).toMatch(/^TRK-[0-9A-F]{32}$/);
      expect(shipmentCount[0]?.count).toBe(1);
      expect(dispatched).toHaveBeenCalledTimes(2);
      expect(dispatched.mock.calls[0]?.[0]).toMatchObject({
        orderId: order.id,
        trackingCode: shipment.trackingCode,
      });
      expect(dispatched.mock.calls[1]?.[0]).toMatchObject({
        orderId: order.id,
        trackingCode: shipment.trackingCode,
      });
    } finally {
      emitter.removeListener(EVENT_NAMES.SHIPMENT_DISPATCHED, dispatched);
    }
  });
});
