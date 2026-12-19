import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderStatus } from '../../../shared/contracts/order-status.js';
import { OrderEntity } from '../../orders/infrastructure/order.entity.js';
import { OrderItemEntity } from '../../orders/infrastructure/order-item.entity.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { CreateOrders1764980000000 } from '../../../shared/database/migrations/1764980000000-CreateOrders.js';
import { EventsModule } from '../../../shared/events/events.module.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { CreatePaymentsWallet1764990000000 } from '../../../shared/database/migrations/1764990000000-CreatePaymentsWallet.js';
import { PaymentEntity } from '../infrastructure/payment.entity.js';
import { WalletEntity } from '../infrastructure/wallet.entity.js';
import { WalletTransactionEntity } from '../infrastructure/wallet-transaction.entity.js';
import { PaymentsWalletModule } from '../payments-wallet.module.js';
import { PaymentsWalletService } from './payments-wallet.service.js';
import { HardenOrderProcessing1765020000000 } from '../../../shared/database/migrations/1765020000000-HardenOrderProcessing.js';
import { HardenFulfillmentConcurrency1765040000000 } from '../../../shared/database/migrations/1765040000000-HardenFulfillmentConcurrency.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { WalletPaymentsRepository } from '../infrastructure/wallet-payments.repository.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CreateProcessedEvents1764960000000 } from '../../../shared/database/migrations/1764960000000-CreateProcessedEvents.js';
import { HardenEventDelivery1765060000000 } from '../../../shared/database/migrations/1765060000000-HardenEventDelivery.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('PaymentsWallet integration (PostgreSQL)', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let schemaName: string;
  let payments: PaymentsWalletService;
  let paymentsRepository: WalletPaymentsRepository;
  let eventBus: EventBusService;

  const userId = 'payment-test-user';

  beforeAll(async () => {
    schemaName = `payments_test_${randomUUID().replaceAll('-', '')}`;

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
      WalletEntity,
      WalletTransactionEntity,
      PaymentEntity,
    ];
    const migrationsDataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities,
      migrations: [
        CreateOrders1764980000000,
        CreatePaymentsWallet1764990000000,
        HardenOrderProcessing1765020000000,
        HardenFulfillmentConcurrency1765040000000,
        CreateProcessedEvents1764960000000,
        HardenEventDelivery1765060000000,
      ],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await migrationsDataSource.initialize();
    try {
      await migrationsDataSource.runMigrations();
    } finally {
      await migrationsDataSource.destroy();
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
        PaymentsWalletModule,
      ],
    }).compile();
    await moduleRef.init();

    dataSource = moduleRef.get(DataSource);
    payments = moduleRef.get(PaymentsWalletService);
    paymentsRepository = moduleRef.get(WalletPaymentsRepository);
    eventBus = moduleRef.get(EventBusService);
    moduleRef
      .get(EventEmitter2)
      .on(EVENT_NAMES.ORDER_PAYMENT_CLAIMED, () => undefined);
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE wallet_transactions, payments, wallets, order_items, orders CASCADE',
    );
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

  async function createAwaitingPaymentOrder(amountMinor: number) {
    return dataSource.getRepository(OrderEntity).save({
      userId,
      status: OrderStatus.AWAITING_PAYMENT,
      totalMinor: amountMinor,
      items: [],
    });
  }

  it('charges once when the same payment eventId is submitted twice', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 5000);
    const eventId = randomUUID();

    const [first, retry] = await Promise.all([
      payments.payOrder({ eventId, orderId: order.id, userId }),
      payments.payOrder({ eventId, orderId: order.id, userId }),
    ]);

    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    const debitRows: Array<{ count: number }> = await dataSource.query(
      "SELECT count(*)::integer AS count FROM wallet_transactions WHERE type = 'DEBIT'",
    );
    const storedPayments = await dataSource
      .getRepository(PaymentEntity)
      .findBy({ orderId: order.id });
    const updatedOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });

    expect(first.status).toBe('COMPLETED');
    expect(retry.id).toBe(first.id);
    expect(wallet.balanceMinor).toBe(2500);
    expect(debitRows[0]?.count).toBe(1);
    expect(storedPayments).toHaveLength(1);
    expect(updatedOrder.status).toBe(OrderStatus.PAID);
  });

  it('marks insufficient balance as failed without debiting and releases through order event', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 1000);

    const payment = await payments.payOrder({
      eventId: randomUUID(),
      orderId: order.id,
      userId,
    });

    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    const transactionCount: Array<{ count: number }> = await dataSource.query(
      'SELECT count(*)::integer AS count FROM wallet_transactions',
    );
    const updatedOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });

    expect(payment.status).toBe('FAILED');
    expect(wallet.balanceMinor).toBe(1000);
    expect(transactionCount[0]?.count).toBe(1);
    expect(updatedOrder.status).toBe(OrderStatus.FAILED);
  });

  it('refunds a completed payment once on order expiry', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 5000);
    await payments.payOrder({
      eventId: randomUUID(),
      orderId: order.id,
      userId,
    });
    await dataSource
      .getRepository(OrderEntity)
      .update({ id: order.id }, { status: OrderStatus.EXPIRED });
    const expiry = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      orderId: order.id,
    };

    await eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, expiry);
    await eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, {
      ...expiry,
      eventId: randomUUID(),
    });
    await dataSource
      .getRepository(OrderEntity)
      .update({ id: order.id }, { status: OrderStatus.CANCELLED });
    await eventBus.emit(EVENT_NAMES.ORDER_CANCELLED, {
      ...expiry,
      eventId: randomUUID(),
    });

    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    const refundRows: Array<{ count: number }> = await dataSource.query(
      "SELECT count(*)::integer AS count FROM wallet_transactions WHERE type = 'REFUND'",
    );
    const payment = await dataSource
      .getRepository(PaymentEntity)
      .findOneByOrFail({ orderId: order.id });
    const refundEvents: Array<{ count: number }> = await dataSource.query(
      `SELECT count(*)::integer AS count
       FROM outbox_events
       WHERE event_name = 'payment.refunded'
         AND payload->>'orderId' = $1`,
      [order.id],
    );

    expect(wallet.balanceMinor).toBe(5000);
    expect(refundRows[0]?.count).toBe(1);
    expect(payment.status).toBe('REFUNDED');
    expect(refundEvents[0]?.count).toBe(1);
  });

  it('serializes competing payment and expiration so only one can win', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 5000);
    const paymentEventId = randomUUID();
    const expirationRequestId = randomUUID();

    const [paymentResult, expirationResult] = await Promise.allSettled([
      payments.payOrder({
        eventId: paymentEventId,
        orderId: order.id,
        userId,
      }),
      eventBus.request(EVENT_NAMES.ORDER_EXPIRATION_REQUESTED, {
        eventId: expirationRequestId,
        requestId: expirationRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
      }),
    ]);

    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    const debitRows: Array<{ count: number }> = await dataSource.query(
      "SELECT count(*)::integer AS count FROM wallet_transactions WHERE type = 'DEBIT'",
    );
    const finalOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });

    if (finalOrder.status === OrderStatus.PAID) {
      expect(paymentResult.status).toBe('fulfilled');
      expect(wallet.balanceMinor).toBe(2500);
      expect(debitRows[0]?.count).toBe(1);
    } else {
      expect(finalOrder.status).toBe(OrderStatus.EXPIRED);
      expect(paymentResult.status).toBe('rejected');
      expect(wallet.balanceMinor).toBe(5000);
      expect(debitRows[0]?.count).toBe(0);
    }

    expect(
      expirationResult.status === 'fulfilled'
        ? expirationResult.value.expiredEvent !== null
        : false,
    ).toBe(finalOrder.status === OrderStatus.EXPIRED);
  });

  it('recovers a payment claim abandoned before wallet charging', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 5000);
    const claimRequestId = randomUUID();
    const claim = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: claimRequestId,
        requestId: claimRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        paymentEventId: randomUUID(),
      },
    );
    expect(claim.claimed).toBe(true);

    await dataSource.query(
      "UPDATE orders SET payment_processing_until = now() - interval '1 second' WHERE id = $1",
      [order.id],
    );
    const recoveryRequestId = randomUUID();
    const recovery = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_RECOVERY_REQUESTED,
      {
        eventId: recoveryRequestId,
        requestId: recoveryRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
      },
    );

    const finalOrder = await dataSource
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });
    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    expect(recovery.expiredEvent?.orderId).toBe(order.id);
    expect(finalOrder.status).toBe(OrderStatus.EXPIRED);
    expect(wallet.balanceMinor).toBe(5000);
  });

  it('only lets the payment request that owns an active claim reuse it', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    const firstPaymentEventId = randomUUID();
    const firstRequestId = randomUUID();

    const first = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: firstRequestId,
        requestId: firstRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        paymentEventId: firstPaymentEventId,
      },
    );
    const competingRequestId = randomUUID();
    const competing = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: competingRequestId,
        requestId: competingRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        paymentEventId: randomUUID(),
      },
    );
    const retryRequestId = randomUUID();
    const retry = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: retryRequestId,
        requestId: retryRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        paymentEventId: firstPaymentEventId,
      },
    );

    expect(first.claimed).toBe(true);
    expect(first.claimToken).toEqual(expect.any(String));
    expect(competing.claimed).toBe(false);
    expect(competing.claimToken).toBeNull();
    expect(retry.claimed).toBe(true);
    expect(retry.claimToken).toBe(first.claimToken);
  });

  it('does not debit when the order left PAYMENT_PROCESSING after the claim', async () => {
    const order = await createAwaitingPaymentOrder(2500);
    await payments.fundWallet(userId, randomUUID(), 5000);
    const paymentEventId = randomUUID();
    const claimRequestId = randomUUID();
    const claim = await eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: claimRequestId,
        requestId: claimRequestId,
        occurredAt: new Date().toISOString(),
        orderId: order.id,
        paymentEventId,
      },
    );
    expect(claim.claimed).toBe(true);

    await dataSource.query(
      `UPDATE orders
       SET status = 'EXPIRED', payment_processing_until = NULL
       WHERE id = $1`,
      [order.id],
    );

    await expect(
      paymentsRepository.chargeWallet({
        eventId: paymentEventId,
        orderId: order.id,
        userId,
        amountMinor: 2500,
        claimToken: claim.claimToken as string,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const wallet = await dataSource
      .getRepository(WalletEntity)
      .findOneByOrFail({ userId });
    const storedPayments = await dataSource
      .getRepository(PaymentEntity)
      .findBy({ orderId: order.id });
    const debitRows: Array<{ count: number }> = await dataSource.query(
      "SELECT count(*)::integer AS count FROM wallet_transactions WHERE type = 'DEBIT'",
    );
    expect(wallet.balanceMinor).toBe(5000);
    expect(storedPayments).toHaveLength(0);
    expect(debitRows[0]?.count).toBe(0);
  });
});
