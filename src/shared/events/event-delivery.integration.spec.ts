import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EVENT_NAMES } from './event-names.js';
import type { OrderPlacedPayload } from './event-payloads.js';
import {
  EventBusService,
  PermanentEventDeliveryError,
} from './event-bus.service.js';
import { appendOutboxEvent } from './outbox-event.store.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { HardenEventDelivery1765060000000 } from '../database/migrations/1765060000000-HardenEventDelivery.js';

const databaseUrl = process.env.CATALOG_TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const outboxEnvironment = [
  'EVENT_OUTBOX_MAX_ATTEMPTS',
  'EVENT_OUTBOX_BASE_DELAY_MS',
  'EVENT_OUTBOX_MAX_DELAY_MS',
  'EVENT_OUTBOX_JITTER_MS',
  'EVENT_OUTBOX_POLL_INTERVAL_MS',
  'EVENT_OUTBOX_LEASE_MS',
] as const;

describeWithDatabase('Event delivery (PostgreSQL)', () => {
  let dataSource: DataSource;
  let schemaName: string;
  let services: EventBusService[] = [];
  let previousEnvironment: Map<string, string | undefined>;

  beforeAll(async () => {
    schemaName = `event_delivery_${randomUUID().replaceAll('-', '')}`;
    const admin = new DataSource({ type: 'postgres', url: databaseUrl });
    await admin.initialize();
    try {
      await admin.query(`CREATE SCHEMA "${schemaName}"`);
    } finally {
      await admin.destroy();
    }

    dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      migrations: [HardenEventDelivery1765060000000],
      extra: { options: `-c search_path=${schemaName}` },
      synchronize: false,
      migrationsRun: false,
    });
    await dataSource.initialize();
    await dataSource.query(`
      CREATE TABLE outbox_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id text NOT NULL,
        event_name varchar(128) NOT NULL,
        payload jsonb NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        available_at timestamptz NOT NULL DEFAULT now(),
        locked_until timestamptz,
        delivered_at timestamptz,
        dead_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (event_id, event_name)
      )
    `);
    await dataSource.query(`
      CREATE TABLE processed_events (
        event_id text NOT NULL,
        handler_name text NOT NULL,
        processed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (event_id, handler_name)
      )
    `);
    await dataSource.runMigrations();
    await dataSource.query(`
      CREATE TABLE idempotency_test_effects (
        event_id text NOT NULL,
        event_name text NOT NULL,
        consumer text NOT NULL
      )
    `);
  });

  beforeEach(async () => {
    previousEnvironment = new Map(
      outboxEnvironment.map((name) => [name, process.env[name]]),
    );
    process.env.EVENT_OUTBOX_MAX_ATTEMPTS = '2';
    process.env.EVENT_OUTBOX_BASE_DELAY_MS = '50';
    process.env.EVENT_OUTBOX_MAX_DELAY_MS = '100';
    process.env.EVENT_OUTBOX_JITTER_MS = '1';
    process.env.EVENT_OUTBOX_POLL_INTERVAL_MS = '5';
    process.env.EVENT_OUTBOX_LEASE_MS = '1000';
    await dataSource.query('TRUNCATE outbox_events CASCADE');
    await dataSource.query(
      'TRUNCATE aggregate_event_sequences, processed_events, idempotency_test_effects',
    );
  });

  afterEach(async () => {
    await Promise.all(services.map((service) => service.onModuleDestroy()));
    services = [];
    for (const [name, value] of previousEnvironment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (!schemaName) return;
    const admin = new DataSource({ type: 'postgres', url: databaseUrl });
    await admin.initialize();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    } finally {
      await admin.destroy();
    }
  });

  it('claims duplicate events concurrently and rolls failed work back with the Inbox row', async () => {
    const idempotency = new IdempotencyService(dataSource);
    const applyEffect = async (eventId: string, eventName: string) =>
      idempotency.runOnce(eventId, eventName, 'test.consumer', async (manager) => {
        await manager.query(
          `INSERT INTO idempotency_test_effects (event_id, event_name, consumer)
           VALUES ($1, $2, $3)`,
          [eventId, eventName, 'test.consumer'],
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

    const concurrent = await Promise.all([
      applyEffect('duplicate-id', EVENT_NAMES.ORDER_PLACED),
      applyEffect('duplicate-id', EVENT_NAMES.ORDER_PLACED),
    ]);
    expect(concurrent.filter(Boolean)).toHaveLength(1);

    await expect(
      idempotency.runOnce(
        'crashed-id',
        EVENT_NAMES.ORDER_PLACED,
        'test.consumer',
        async (manager) => {
          await manager.query(
            `INSERT INTO idempotency_test_effects (event_id, event_name, consumer)
             VALUES ('crashed-id', $1, 'test.consumer')`,
            [EVENT_NAMES.ORDER_PLACED],
          );
          throw new Error('simulated consumer crash');
        },
      ),
    ).rejects.toThrow('simulated consumer crash');

    expect(
      await applyEffect('crashed-id', EVENT_NAMES.ORDER_PLACED),
    ).toBe(true);
    expect(
      await applyEffect('duplicate-id', EVENT_NAMES.PAYMENT_COMPLETED),
    ).toBe(true);
    const effects: Array<{ event_id: string; event_name: string }> =
      await dataSource.query(
        `SELECT event_id, event_name
         FROM idempotency_test_effects
         ORDER BY event_id, event_name`,
      );
    expect(effects).toEqual([
      { event_id: 'crashed-id', event_name: EVENT_NAMES.ORDER_PLACED },
      { event_id: 'duplicate-id', event_name: EVENT_NAMES.ORDER_PLACED },
      { event_id: 'duplicate-id', event_name: EVENT_NAMES.PAYMENT_COMPLETED },
    ]);
  });

  it('serializes one aggregate while allowing another aggregate through competing relay workers', async () => {
    const emitter = new EventEmitter2();
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      emitter.on(EVENT_NAMES.ORDER_PLACED, (event: OrderPlacedPayload) => {
        if (event.eventId === 'event-a-1') {
          resolve();
          return new Promise<void>((done) => {
            releaseFirst = done;
          });
        }
        return undefined;
      });
    });
    const seen: Array<{ eventId: string; orderId: string; sequence?: string }> =
      [];
    emitter.on(EVENT_NAMES.ORDER_PLACED, (event: OrderPlacedPayload) => {
      seen.push({
        eventId: event.eventId,
        orderId: event.orderId,
        sequence: event.aggregateSequence,
      });
    });

    await appendOrderEvent('event-a-1', 'aggregate-a');
    await appendOrderEvent('event-a-2', 'aggregate-a');
    await appendOrderEvent('event-b-1', 'aggregate-b');

    const firstWorker = createService(emitter);
    const secondWorker = createService(emitter);
    firstWorker.onApplicationBootstrap();
    secondWorker.onApplicationBootstrap();
    await firstStarted;
    await waitFor(
      async () => seen.some(({ eventId }) => eventId === 'event-b-1'),
    );
    expect(seen.some(({ eventId }) => eventId === 'event-a-2')).toBe(false);

    releaseFirst();
    await waitFor(async () => {
      const rows: Array<{ delivered: number }> = await dataSource.query(
        `SELECT count(*)::int AS delivered
         FROM outbox_events WHERE delivered_at IS NOT NULL`,
      );
      return rows[0].delivered === 3;
    });
    const aggregateA = seen.filter(({ orderId }) => orderId === 'aggregate-a');
    expect(aggregateA.map(({ sequence }) => sequence)).toEqual(['1', '2']);
    expect(aggregateA.map(({ eventId }) => eventId)).toEqual([
      'event-a-1',
      'event-a-2',
    ]);
  });

  it('uses capped exponential backoff for retryable failures', async () => {
    process.env.EVENT_OUTBOX_MAX_ATTEMPTS = '3';
    process.env.EVENT_OUTBOX_BASE_DELAY_MS = '100';
    process.env.EVENT_OUTBOX_MAX_DELAY_MS = '200';
    process.env.EVENT_OUTBOX_JITTER_MS = '1';
    let failures = 0;
    const emitter = new EventEmitter2();
    emitter.on(EVENT_NAMES.ORDER_PLACED, () => {
      if (failures < 2) {
        failures += 1;
        throw new Error('temporary database outage');
      }
    });
    await appendOrderEvent('backoff-id', 'backoff-order');

    const service = createService(emitter);
    service.onApplicationBootstrap();
    await waitFor(async () => {
      const rows: Array<{ delivered: boolean }> = await dataSource.query(
        `SELECT delivered_at IS NOT NULL AS delivered
         FROM outbox_events WHERE event_id = 'backoff-id'`,
      );
      return rows[0].delivered;
    });
    const attempts: Array<{ outcome: string; delay_ms: number | null }> =
      await dataSource.query(
        `SELECT outcome,
                extract(epoch FROM next_available_at - finished_at) * 1000
                  AS delay_ms
         FROM outbox_event_attempts
         WHERE outbox_id = (
           SELECT id FROM outbox_events WHERE event_id = 'backoff-id'
         )
         ORDER BY delivery_cycle, attempt_number`,
      );
    expect(attempts.map(({ outcome }) => outcome)).toEqual([
      'retryable_failure',
      'retryable_failure',
      'delivered',
    ]);
    expect(Number(attempts[1].delay_ms)).toBeGreaterThan(
      Number(attempts[0].delay_ms) + 40,
    );
    expect(Number(attempts[1].delay_ms)).toBeLessThanOrEqual(200);
  });

  it('retries, dead-letters and blocks an aggregate until an explicit same-event replay', async () => {
    const emitter = new EventEmitter2();
    let fail = true;
    const seen: string[] = [];
    const idempotency = new IdempotencyService(dataSource);
    emitter.on(
      EVENT_NAMES.ORDER_PLACED,
      async (event: OrderPlacedPayload) => {
        if (event.eventId !== 'poison-id') return;
        await idempotency.runOnce(
          event.eventId,
          EVENT_NAMES.ORDER_PLACED,
          'replay.consumer',
          (manager) =>
            manager.query(
              `INSERT INTO idempotency_test_effects (event_id, event_name, consumer)
               VALUES ($1, $2, $3)`,
              [event.eventId, EVENT_NAMES.ORDER_PLACED, 'replay.consumer'],
            ),
        );
      },
    );
    emitter.on(EVENT_NAMES.ORDER_PLACED, (event: OrderPlacedPayload) => {
      seen.push(event.eventId);
      if (event.eventId === 'permanent-id') {
        throw new PermanentEventDeliveryError('invalid event payload');
      }
      if (event.eventId === 'poison-id' && fail) {
        throw new Error('temporary database outage');
      }
    });
    await appendOrderEvent('poison-id', 'poison');
    await appendOrderEvent('dependent-id', 'poison');
    await appendOrderEvent('permanent-id', 'permanent-poison');
    await appendOrderEvent('independent-id', 'independent');

    const service = createService(emitter);
    service.onApplicationBootstrap();
    await waitFor(async () => {
      const rows: Array<{
        dead: boolean;
        permanent_dead: boolean;
        independent_delivered: boolean;
      }> = await dataSource.query(`
          SELECT EXISTS (
            SELECT 1 FROM outbox_events
            WHERE event_id = 'poison-id' AND dead_at IS NOT NULL
          ) AS dead,
          EXISTS (
            SELECT 1 FROM outbox_events
            WHERE event_id = 'permanent-id' AND dead_at IS NOT NULL
          ) AS permanent_dead,
          EXISTS (
            SELECT 1 FROM outbox_events
            WHERE event_id = 'independent-id' AND delivered_at IS NOT NULL
          ) AS independent_delivered
        `);
      return (
        rows[0].dead &&
        rows[0].permanent_dead &&
        rows[0].independent_delivered
      );
    });
    const blocked: Array<{ blocking_event: string }> = await dataSource.query(
      `SELECT event.event_id AS blocking_event
       FROM aggregate_event_blocks AS block
       JOIN outbox_events AS event ON event.id = block.blocking_outbox_id
       WHERE block.aggregate_id = 'order:poison'
         AND block.unblocked_at IS NULL`,
    );
    expect(blocked).toEqual([{ blocking_event: 'poison-id' }]);
    const attempts: Array<{ outcome: string; next_available_at: Date | null }> =
      await dataSource.query(
        `SELECT outcome, next_available_at
         FROM outbox_event_attempts
         WHERE outbox_id = (
           SELECT id FROM outbox_events WHERE event_id = 'poison-id'
         )
         ORDER BY delivery_cycle, attempt_number`,
      );
    expect(attempts.map(({ outcome }) => outcome)).toEqual([
      'retryable_failure',
      'dead_lettered',
    ]);
    expect(attempts[0].next_available_at).not.toBeNull();
    const permanentAttempts: Array<{ attempts: number }> =
      await dataSource.query(
        `SELECT attempts FROM outbox_events WHERE event_id = 'permanent-id'`,
      );
    expect(permanentAttempts).toEqual([{ attempts: 1 }]);

    await service.onModuleDestroy();
    const restarted = createService(emitter);
    services.push(restarted);
    restarted.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(seen).not.toContain('dependent-id');

    fail = false;
    const recoveryId = randomUUID();
    expect(
      await restarted.replayDeadLetter({
        eventId: 'poison-id',
        eventName: EVENT_NAMES.ORDER_PLACED,
        recoveryId,
        reason: 'Database is healthy again',
        requestedBy: 'operator-1',
      }),
    ).toBe(true);
    expect(
      await restarted.replayDeadLetter({
        eventId: 'poison-id',
        eventName: EVENT_NAMES.ORDER_PLACED,
        recoveryId,
        reason: 'Database is healthy again',
        requestedBy: 'operator-1',
      }),
    ).toBe(true);
    await waitFor(async () => {
      const rows: Array<{ delivered: number }> = await dataSource.query(
        `SELECT count(*)::int AS delivered
         FROM outbox_events
         WHERE event_id IN ('poison-id', 'dependent-id')
           AND delivered_at IS NOT NULL`,
      );
      return rows[0].delivered === 2;
    });
    const replayed: Array<{
      sequence_number: string;
      dead_at: Date | null;
      delivered_at: Date | null;
    }> = await dataSource.query(
      `SELECT sequence_number, dead_at, delivered_at
       FROM outbox_events WHERE event_id = 'poison-id'`,
    );
    expect(replayed[0].sequence_number).toBe('1');
    expect(replayed[0].dead_at).toBeNull();
    expect(replayed[0].delivered_at).not.toBeNull();
    const recovery: Array<{ outcome: string }> = await dataSource.query(
      `SELECT outcome FROM outbox_recovery_attempts WHERE recovery_id = $1`,
      [recoveryId],
    );
    expect(recovery).toEqual([{ outcome: 'delivered' }]);
    const replayEffects: Array<{ count: number }> = await dataSource.query(
      `SELECT count(*)::integer AS count
       FROM idempotency_test_effects
       WHERE event_id = 'poison-id' AND consumer = 'replay.consumer'`,
    );
    expect(replayEffects).toEqual([{ count: 1 }]);
    expect(seen.indexOf('poison-id')).toBeLessThan(
      seen.indexOf('dependent-id'),
    );
  });

  async function appendOrderEvent(eventId: string, orderId: string) {
    const payload: OrderPlacedPayload = {
      eventId,
      occurredAt: new Date().toISOString(),
      orderId,
      userId: 'integration-user',
      items: [{ productId: randomUUID(), quantity: 1 }],
      amountMinor: 1250,
    };
    await dataSource.transaction((manager) =>
      appendOutboxEvent(manager, EVENT_NAMES.ORDER_PLACED, payload),
    );
  }

  function createService(emitter: EventEmitter2): EventBusService {
    const service = new EventBusService(emitter, dataSource);
    services.push(service);
    return service;
  }

  async function waitFor(
    predicate: () => Promise<boolean>,
    timeoutMs = 3000,
  ): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Condition was not met within ${timeoutMs}ms`);
  }
});
