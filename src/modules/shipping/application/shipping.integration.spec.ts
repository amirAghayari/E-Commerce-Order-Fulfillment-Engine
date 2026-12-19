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
import { CreateEngagementRecords1765010000000 } from '../../../shared/database/migrations/1765010000000-CreateEngagementRecords.js';
import { OrderStatus } from '../../orders/domain/order.js';
import { OrderEntity } from '../../orders/infrastructure/order.entity.js';
import { OrderItemEntity } from '../../orders/infrastructure/order-item.entity.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { ShipmentEntity } from '../infrastructure/shipment.entity.js';
import { ShippingModule } from '../shipping.module.js';
import { EngagementModule } from '../../engagement/engagement.module.js';
import { EngagementService } from '../../engagement/application/engagement.service.js';
import { EngagementNotificationEntity } from '../../engagement/infrastructure/engagement-notification.entity.js';
import { LoyaltyPointEntity } from '../../engagement/infrastructure/loyalty-point.entity.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { RemoveCrossModuleOrderForeignKeys1765050000000 } from '../../../shared/database/migrations/1765050000000-RemoveCrossModuleOrderForeignKeys.js';
import { CreateProcessedEvents1764960000000 } from '../../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { HardenEventDelivery1765060000000 } from '../../../shared/database/migrations/1765060000000-HardenEventDelivery.js';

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

    const entities = [
      OrderEntity,
      OrderItemEntity,
      ShipmentEntity,
      EngagementNotificationEntity,
      LoyaltyPointEntity,
    ];
    const migrationDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities,
      migrations: [
        CreateOrders1764980000000,
        CreateShipments1765000000000,
        CreateEngagementRecords1765010000000,
        HardenOrderProcessing1765020000000,
        HardenFulfillmentConcurrency1765040000000,
        RemoveCrossModuleOrderForeignKeys1765050000000,
        CreateProcessedEvents1764960000000,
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
          entities,
          extra: { options: `-c search_path=${schemaName}` },
          synchronize: false,
          migrationsRun: false,
        }),
        EventsModule,
        OrdersModule,
        ShippingModule,
        EngagementModule,
      ],
    }).compile();
    await moduleRef.init();

    dataSource = moduleRef.get(DataSource);
    eventBus = moduleRef.get(EventBusService);
    moduleRef
      .get(EventEmitter2)
      .on(EVENT_NAMES.ORDER_PAYMENT_CLAIMED, () => undefined);
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE engagement_notifications, loyalty_points, shipments, order_items, orders CASCADE',
    );
  });

  it('does not retain cross-module foreign keys to orders', async () => {
    const foreignKeys: Array<{ table_name: string }> = await dataSource.query(
      `SELECT child.relname AS table_name
       FROM pg_constraint AS foreign_key
       JOIN pg_class AS child ON child.oid = foreign_key.conrelid
       JOIN pg_namespace AS child_schema ON child_schema.oid = child.relnamespace
       JOIN pg_class AS parent ON parent.oid = foreign_key.confrelid
       WHERE foreign_key.contype = 'f'
         AND child_schema.nspname = current_schema()
         AND child.relname::text = ANY($1::text[])
         AND parent.relnamespace = child_schema.oid
         AND parent.relname = 'orders'`,
      [['shipments', 'loyalty_points', 'engagement_notifications']],
    );

    expect(foreignKeys).toEqual([]);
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
      expect(dispatched).toHaveBeenCalledOnce();
      expect(dispatched.mock.calls[0]?.[0]).toMatchObject({
        orderId: order.id,
        trackingCode: shipment.trackingCode,
      });
      const points: Array<{ count: number }> = await dataSource.query(
        'SELECT count(*)::integer AS count FROM loyalty_points WHERE order_id = $1',
        [order.id],
      );
      const notifications: Array<{ event_type: string; count: number }> =
        await dataSource.query(
          `SELECT event_type, count(*)::integer AS count
           FROM engagement_notifications
           WHERE order_id = $1
           GROUP BY event_type
           ORDER BY event_type`,
          [order.id],
        );
      expect(points[0]?.count).toBe(1);
      expect(notifications).toEqual([
        { event_type: 'payment.completed', count: 2 },
        { event_type: 'shipment.dispatched', count: 1 },
      ]);
    } finally {
      emitter.removeListener(EVENT_NAMES.SHIPMENT_DISPATCHED, dispatched);
    }
  });

  it('keeps later order events behind a failed payment consumer', async () => {
    const order = await dataSource.getRepository(OrderEntity).save({
      userId: 'shipping-user',
      status: OrderStatus.AWAITING_PAYMENT,
      totalMinor: 1250,
      items: [],
    });
    const engagement = moduleRef.get(EngagementService);
    const paymentFailure = vi
      .spyOn(engagement, 'handlePaymentCompleted')
      .mockRejectedValue(new Error('simulated engagement failure'));
    const shipmentFailure = vi
      .spyOn(engagement, 'handleShipmentDispatched')
      .mockRejectedValue(new Error('simulated notification failure'));
    const eventId = randomUUID();

    try {
      await expect(
        eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, {
          eventId,
          occurredAt: new Date().toISOString(),
          orderId: order.id,
          userId: order.userId,
          amountMinor: order.totalMinor,
        }),
      ).rejects.toThrow('simulated engagement failure');

      const started = Date.now();
      let shipmentCount = 0;
      while (shipmentCount === 0 && Date.now() - started < 1000) {
        shipmentCount = await dataSource
          .getRepository(ShipmentEntity)
          .countBy({ orderId: order.id });
        if (shipmentCount === 0) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      }

      const updatedOrder = await dataSource
        .getRepository(OrderEntity)
        .findOneByOrFail({ id: order.id });
      expect(updatedOrder.status).toBe(OrderStatus.PAID);
      expect(shipmentCount).toBe(1);
      expect(paymentFailure).toHaveBeenCalledOnce();
      expect(shipmentFailure).not.toHaveBeenCalled();
      const eventState: Array<{
        attempts: number;
        delivered_at: Date | null;
        dead_at: Date | null;
      }> = await dataSource.query(
        `SELECT attempts, delivered_at, dead_at
         FROM outbox_events WHERE event_id = $1 AND event_name = $2`,
        [eventId, EVENT_NAMES.PAYMENT_COMPLETED],
      );
      expect(eventState[0].attempts).toBeGreaterThanOrEqual(1);
      expect(eventState[0].delivered_at).toBeNull();
      expect(eventState[0].dead_at).toBeNull();
    } finally {
      paymentFailure.mockRestore();
      shipmentFailure.mockRestore();
    }
  });

  it('records an idempotent simulated notification when an order expires', async () => {
    const order = await dataSource.getRepository(OrderEntity).save({
      userId: 'shipping-user',
      status: OrderStatus.EXPIRED,
      totalMinor: 1250,
      items: [],
    });
    const event = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      orderId: order.id,
    };

    await eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, event);
    await eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, event);

    const records: Array<{ notifications: number; points: number }> =
      await dataSource.query(
        `SELECT
          (SELECT count(*)::integer FROM engagement_notifications
           WHERE event_id = $1 AND event_type = 'order.expired') AS notifications,
          (SELECT count(*)::integer FROM loyalty_points WHERE order_id = $2) AS points`,
        [event.eventId, order.id],
      );
    expect(records).toEqual([{ notifications: 1, points: 0 }]);
  });
});
