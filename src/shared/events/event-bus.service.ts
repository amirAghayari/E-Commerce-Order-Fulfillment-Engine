import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { EventName } from './event-names.js';
import type { EventPayloads, EventResponses } from './event-payloads.js';
import { appendOutboxEvent } from './outbox-event.store.js';

export const EVENT_DELIVERY_ALERT = Symbol('EVENT_DELIVERY_ALERT');

export interface EventDeliveryAlert {
  onDeadLetter(event: {
    eventId: string;
    eventName: EventName;
    aggregateId: string;
    sequence: string;
    attempts: number;
    error: string;
  }): void | Promise<void>;
}

export class PermanentEventDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentEventDeliveryError';
  }
}

interface OutboxRecord {
  id: string;
  event_id: string;
  event_name: EventName;
  payload: EventPayloads[EventName];
  aggregate_id: string;
  sequence_number: string | number;
  attempts: number;
  attempt_cycle: number;
  active_recovery_id: string | null;
  lock_token: string;
  attempt_id: string;
}

interface OutboxConfig {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterMs: number;
  pollIntervalMs: number;
  leaseMs: number;
}

function returnedRows<Row>(result: unknown): Row[] {
  if (!Array.isArray(result)) {
    throw new Error('PostgreSQL RETURNING query did not return rows');
  }
  if (Array.isArray(result[0])) {
    return result[0] as Row[];
  }
  return result as Row[];
}

const DEFAULT_CONFIG: OutboxConfig = {
  maxAttempts: 12,
  baseDelayMs: 1000,
  maxDelayMs: 60_000,
  jitterMs: 1000,
  pollIntervalMs: 1000,
  leaseMs: 5 * 60_000,
};

function positiveConfig(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function nonNegativeConfig(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return value;
}

function readConfig(): OutboxConfig {
  const config = {
    maxAttempts: positiveConfig(
      'EVENT_OUTBOX_MAX_ATTEMPTS',
      DEFAULT_CONFIG.maxAttempts,
    ),
    baseDelayMs: positiveConfig(
      'EVENT_OUTBOX_BASE_DELAY_MS',
      DEFAULT_CONFIG.baseDelayMs,
    ),
    maxDelayMs: positiveConfig(
      'EVENT_OUTBOX_MAX_DELAY_MS',
      DEFAULT_CONFIG.maxDelayMs,
    ),
    jitterMs: nonNegativeConfig(
      'EVENT_OUTBOX_JITTER_MS',
      DEFAULT_CONFIG.jitterMs,
    ),
    pollIntervalMs: positiveConfig(
      'EVENT_OUTBOX_POLL_INTERVAL_MS',
      DEFAULT_CONFIG.pollIntervalMs,
    ),
    leaseMs: positiveConfig('EVENT_OUTBOX_LEASE_MS', DEFAULT_CONFIG.leaseMs),
  };
  if (config.baseDelayMs > config.maxDelayMs) {
    throw new Error(
      'EVENT_OUTBOX_BASE_DELAY_MS must not exceed EVENT_OUTBOX_MAX_DELAY_MS',
    );
  }
  return config;
}

@Injectable()
export class EventBusService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(EventBusService.name);
  private readonly config = readConfig();
  private poller?: NodeJS.Timeout;
  private readonly activeDrains = new Set<Promise<void>>();

  constructor(
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly dataSource?: DataSource,
    @Optional()
    @Inject(EVENT_DELIVERY_ALERT)
    private readonly deliveryAlert?: EventDeliveryAlert,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.dataSource) return;
    this.poller = setInterval(() => {
      this.startDrain();
    }, this.config.pollIntervalMs);
    this.poller.unref();
    this.startDrain();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.poller) clearInterval(this.poller);
    await Promise.all(this.activeDrains);
  }

  async emit<K extends EventName>(
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<void> {
    if (!this.dataSource) {
      await this.eventEmitter.emitAsync(eventName, payload);
      return;
    }

    const outboxId = await this.dataSource.transaction((manager) =>
      appendOutboxEvent(manager, eventName, payload),
    );
    await this.deliverOutboxEvent(outboxId);
    await this.drainOutbox();
  }

  async emitInTransaction<K extends EventName>(
    manager: EntityManager,
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<void> {
    await appendOutboxEvent(manager, eventName, payload);
  }

  async request<K extends keyof EventResponses>(
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<EventResponses[K]> {
    const event = payload as EventPayloads[K] & {
      eventId: string;
      orderId?: string;
    };
    try {
      const responses = await this.eventEmitter.emitAsync(eventName, payload);
      if (responses.length !== 1 || responses[0] == null) {
        throw new Error(`Expected exactly one response for event ${eventName}`);
      }

      this.logger.log('Domain request handled', {
        eventId: event.eventId,
        eventName,
        orderId: event.orderId,
      });
      return responses[0] as EventResponses[K];
    } catch (error) {
      this.logger.error('Domain request failed', {
        eventId: event.eventId,
        eventName,
        orderId: event.orderId,
        error: error instanceof Error ? error.message : 'Unknown request error',
      });
      throw error;
    }
  }

  async replayDeadLetter(input: {
    eventId: string;
    eventName: EventName;
    recoveryId: string;
    reason: string;
    requestedBy: string;
  }): Promise<boolean> {
    if (
      !input.eventId.trim() ||
      !input.eventName ||
      !input.recoveryId.trim() ||
      !input.reason.trim() ||
      !input.requestedBy.trim()
    ) {
      throw new Error(
        'eventId, eventName, recoveryId, reason, and requestedBy are required',
      );
    }
    if (!this.dataSource?.isInitialized) {
      throw new Error('Outbox database connection is unavailable');
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const previous: Array<{
        event_id: string;
        event_name: string;
        outcome: string;
        reason: string;
        requested_by: string;
      }> = await manager.query(
        `SELECT event_id, event_name, outcome, reason, requested_by
         FROM outbox_recovery_attempts
         WHERE recovery_id = $1`,
        [input.recoveryId],
      );
      if (previous[0]) {
        if (
          previous[0].event_id !== input.eventId ||
          previous[0].event_name !== input.eventName ||
          previous[0].reason !== input.reason ||
          previous[0].requested_by !== input.requestedBy
        ) {
          throw new Error('Recovery ID was reused for a different event');
        }
        return [
          'requeued',
          'retrying',
          'delivered',
          'dead_lettered',
        ].includes(previous[0].outcome);
      }

      const events: Array<{
        id: string;
        aggregate_id: string;
        dead_at: Date | null;
      }> = await manager.query(
        `SELECT id, aggregate_id, dead_at
         FROM outbox_events
         WHERE event_id = $1 AND event_name = $2
         FOR UPDATE`,
        [input.eventId, input.eventName],
      );
      const event = events[0];
      const outcome = !event
        ? 'not_found'
        : event.dead_at === null
          ? 'not_dead_lettered'
          : 'requeued';
      const inserted: Array<{ recovery_id: string }> = await manager.query(
        `INSERT INTO outbox_recovery_attempts (
           recovery_id, outbox_id, event_id, event_name, reason,
           requested_by, requeued_at, completed_at, outcome
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           CASE WHEN $7 = 'requeued' THEN now() ELSE NULL END,
           CASE WHEN $7 IN ('not_found', 'not_dead_lettered') THEN now()
                ELSE NULL END,
           $7
         )
         ON CONFLICT (recovery_id) DO NOTHING
         RETURNING recovery_id`,
        [
          input.recoveryId,
          event?.id ?? null,
          input.eventId,
          input.eventName,
          input.reason,
          input.requestedBy,
          outcome,
        ],
      );
      if (inserted.length === 0) {
        const duplicate: Array<{
          event_id: string;
          event_name: string;
          outcome: string;
          reason: string;
          requested_by: string;
        }> =
          await manager.query(
            `SELECT event_id, event_name, outcome, reason, requested_by
             FROM outbox_recovery_attempts
             WHERE recovery_id = $1`,
            [input.recoveryId],
          );
        if (
          duplicate[0]?.event_id !== input.eventId ||
          duplicate[0]?.event_name !== input.eventName ||
          duplicate[0]?.reason !== input.reason ||
          duplicate[0]?.requested_by !== input.requestedBy
        ) {
          throw new Error('Recovery ID was reused for a different event');
        }
        return [
          'requeued',
          'retrying',
          'delivered',
          'dead_lettered',
        ].includes(duplicate[0]?.outcome ?? '');
      }

      if (!event || event.dead_at === null) return false;

      const blocks: Array<{ id: string }> = await manager.query(
        `SELECT id
         FROM aggregate_event_blocks
         WHERE aggregate_id = $1
           AND blocking_outbox_id = $2
           AND unblocked_at IS NULL
         FOR UPDATE`,
        [event.aggregate_id, event.id],
      );
      if (!blocks[0]) {
        throw new Error(
          `Dead-lettered event ${input.eventId} has no active aggregate block`,
        );
      }

      await manager.query(
        `UPDATE outbox_events
         SET dead_at = NULL, attempts = 0, attempt_cycle = attempt_cycle + 1,
             available_at = now(), active_recovery_id = $2,
             last_error = NULL
         WHERE id = $1`,
        [event.id, input.recoveryId],
      );
      await manager.query(
        `UPDATE aggregate_event_blocks
         SET unblocked_at = now(), recovery_id = $3
         WHERE id = $1 AND blocking_outbox_id = $2
           AND unblocked_at IS NULL`,
        [blocks[0].id, event.id, input.recoveryId],
      );
      return true;
    });

    this.logger.log('Outbox recovery action completed', {
      eventId: input.eventId,
      eventName: input.eventName,
      recoveryId: input.recoveryId,
      requestedBy: input.requestedBy,
      requeued: result,
    });
    return result;
  }

  private async drainOutbox(): Promise<void> {
    if (!this.dataSource?.isInitialized) return;
    for (let batch = 0; batch < 10; batch += 1) {
      const pending: Array<{ id: string }> = await this.dataSource.query(
        `SELECT event.id
         FROM outbox_events AS event
         WHERE event.delivered_at IS NULL
           AND event.dead_at IS NULL
           AND event.available_at <= now()
           AND (event.locked_until IS NULL OR event.locked_until <= now())
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_events AS earlier
             WHERE earlier.aggregate_id = event.aggregate_id
               AND earlier.sequence_number < event.sequence_number
               AND earlier.delivered_at IS NULL
           )
           AND NOT EXISTS (
             SELECT 1
             FROM aggregate_event_blocks AS block
             WHERE block.aggregate_id = event.aggregate_id
               AND block.unblocked_at IS NULL
           )
         ORDER BY event.created_at, event.aggregate_id, event.sequence_number
         LIMIT 50`,
      );
      if (pending.length === 0) return;

      await Promise.all(
        pending.map(async ({ id }) => {
          try {
            await this.deliverOutboxEvent(id);
          } catch (error) {
            this.logger.error('Outbox relay attempt failed', {
              outboxId: id,
              error:
                error instanceof Error ? error.message : 'Unknown relay error',
            });
          }
        }),
      );
    }
  }

  private startDrain(): void {
    const drain = this.drainOutbox();
    this.activeDrains.add(drain);
    void drain
      .catch((error: unknown) => {
        this.logger.error('Outbox polling failed', {
          error:
            error instanceof Error ? error.message : 'Unknown polling error',
        });
      })
      .finally(() => this.activeDrains.delete(drain));
  }

  private async deliverOutboxEvent(outboxId: string): Promise<void> {
    if (!this.dataSource?.isInitialized) {
      throw new Error('Outbox database connection is unavailable');
    }

    const event = await this.claimOutboxEvent(outboxId);
    if (!event) return;

    const eventPayload = event.payload as { orderId?: unknown };
    const orderId =
      typeof eventPayload.orderId === 'string'
        ? eventPayload.orderId
        : undefined;
    const sequence = String(event.sequence_number);
    const payload = {
      ...(event.payload as object),
      aggregateId: event.aggregate_id,
      aggregateSequence: sequence,
    } as EventPayloads[EventName];

    try {
      const responses = await this.eventEmitter.emitAsync(
        event.event_name,
        payload,
      );
      if (responses.length === 0) {
        throw new PermanentEventDeliveryError(
          `No listeners registered for event ${event.event_name}`,
        );
      }
      await this.completeOutboxEvent(event, 'delivered', null, null, null);
      this.logger.log('Domain event delivered', {
        eventId: event.event_id,
        eventName: event.event_name,
        aggregateId: event.aggregate_id,
        sequence,
        orderId,
        attempt: event.attempts,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown event delivery error';
      const failureKind = this.failureKind(error);
      const permanent = failureKind === 'permanent';
      const dead = permanent || event.attempts >= this.config.maxAttempts;
      const delayMs = dead ? null : this.backoffDelay(event.attempts);
      const nextAvailableAt =
        delayMs === null ? null : new Date(Date.now() + delayMs).toISOString();
      const completed = await this.completeOutboxEvent(
        event,
        dead ? 'dead_lettered' : 'retryable_failure',
        message.slice(0, 4000),
        failureKind,
        delayMs,
        dead,
      );

      this.logger.error(
        dead ? 'Domain event moved to dead letter state' : 'Domain event delivery failed',
        {
          eventId: event.event_id,
          eventName: event.event_name,
          aggregateId: event.aggregate_id,
          sequence,
          orderId,
          attempt: event.attempts,
          maxAttempts: this.config.maxAttempts,
          retryable: !permanent,
          dead,
          nextAvailableAt,
          error: message,
          leaseOwned: completed,
        },
      );
      if (dead && completed) {
        await this.notifyDeadLetter(event, sequence, message);
      }
      throw error;
    }
  }

  private async claimOutboxEvent(
    outboxId: string,
  ): Promise<OutboxRecord | null> {
    const result = await this.dataSource!.transaction(async (manager) => {
      const lockToken = randomUUID();
      const claimResult: unknown = await manager.query(
          `UPDATE outbox_events AS event
           SET locked_until = now() + ($2 * interval '1 millisecond'),
               lock_token = $3,
               attempts = attempts + 1
           WHERE event.id = $1
             AND event.delivered_at IS NULL
             AND event.dead_at IS NULL
             AND event.available_at <= now()
             AND (event.locked_until IS NULL OR event.locked_until <= now())
             AND NOT EXISTS (
               SELECT 1
               FROM outbox_events AS earlier
               WHERE earlier.aggregate_id = event.aggregate_id
                 AND earlier.sequence_number < event.sequence_number
                 AND earlier.delivered_at IS NULL
             )
             AND NOT EXISTS (
               SELECT 1
               FROM aggregate_event_blocks AS block
               WHERE block.aggregate_id = event.aggregate_id
                 AND block.unblocked_at IS NULL
             )
           RETURNING event.id AS id, event.event_id, event.event_name, event.payload,
                     event.aggregate_id, event.sequence_number, event.attempts,
                     event.attempt_cycle,
                     event.active_recovery_id,
                     event.lock_token`,
          [outboxId, this.config.leaseMs, lockToken],
        );
      const claimed = returnedRows<Omit<OutboxRecord, 'attempt_id'>>(
        claimResult,
      );
      if (!claimed[0]) return null;
        if (!claimed[0].id) {
          throw new Error(`Claim for outbox row ${outboxId} returned no row ID`);
        }

      await manager.query(
        `UPDATE outbox_event_attempts
         SET outcome = 'lease_expired', finished_at = now(),
             error_details = COALESCE(error_details, 'Delivery lease expired')
         WHERE outbox_id = $1 AND finished_at IS NULL`,
        [claimed[0].id],
      );
      const attempts: Array<{ id: string }> = await manager.query(
        `INSERT INTO outbox_event_attempts (
           outbox_id, attempt_number, delivery_cycle, recovery_id
         )
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [
          claimed[0].id,
          claimed[0].attempts,
          claimed[0].attempt_cycle,
          claimed[0].active_recovery_id,
        ],
      );
      return { ...claimed[0], attempt_id: attempts[0].id };
    });
    return result as OutboxRecord | null;
  }

  private async completeOutboxEvent(
    event: OutboxRecord,
    outcome: 'delivered' | 'retryable_failure' | 'dead_lettered',
    errorDetails: string | null,
    failureKind: string | null,
    delayMs: number | null,
    dead = false,
  ): Promise<boolean> {
    return this.dataSource!.transaction(async (manager) => {
      let rows: Array<{ id: string }>;
      if (dead) {
        rows = returnedRows(
          await manager.query(
            `UPDATE outbox_events
             SET available_at = CASE WHEN $3::integer IS NULL
                                      THEN available_at
                                      ELSE now() + ($3 * interval '1 millisecond') END,
                 dead_at = now(), locked_until = NULL, lock_token = NULL,
                 last_error = $4
             WHERE id = $1 AND lock_token = $2
             RETURNING id`,
            [event.id, event.lock_token, delayMs, errorDetails],
          ),
        );
      } else if (outcome === 'delivered') {
        rows = returnedRows(
          await manager.query(
              `UPDATE outbox_events
               SET delivered_at = now(), locked_until = NULL,
                   lock_token = NULL, last_error = NULL,
                   active_recovery_id = NULL
               WHERE id = $1 AND lock_token = $2
               RETURNING id`,
              [event.id, event.lock_token],
          ),
        );
      } else {
        rows = returnedRows(
          await manager.query(
              `UPDATE outbox_events
               SET available_at = now() + ($3 * interval '1 millisecond'),
                   locked_until = NULL,
                   lock_token = NULL, last_error = $4
               WHERE id = $1 AND lock_token = $2
               RETURNING id`,
              [event.id, event.lock_token, delayMs, errorDetails],
          ),
        );
      }

      if (rows.length === 0) {
        await manager.query(
          `UPDATE outbox_event_attempts
           SET outcome = 'lease_lost', finished_at = now(),
               error_details = COALESCE($2, error_details)
           WHERE id = $1 AND finished_at IS NULL`,
          [event.attempt_id, errorDetails],
        );
        return false;
      }

      await manager.query(
        `UPDATE outbox_event_attempts
         SET outcome = $2, finished_at = now(), error_details = $3,
             failure_kind = $4,
             next_available_at = CASE WHEN $5::integer IS NULL THEN NULL
                                      ELSE now() + ($5 * interval '1 millisecond') END
         WHERE id = $1`,
        [
          event.attempt_id,
          outcome,
          errorDetails,
          failureKind,
          delayMs,
        ],
      );
      if (event.active_recovery_id) {
        await manager.query(
          `UPDATE outbox_recovery_attempts
           SET outcome = CASE WHEN $2 = 'retryable_failure'
                              THEN 'retrying' ELSE $2 END,
               completed_at = CASE
                 WHEN $2 IN ('delivered', 'dead_lettered') THEN now()
                 ELSE NULL
               END
           WHERE recovery_id = $1`,
          [event.active_recovery_id, outcome],
        );
      }
      if (dead) {
        await manager.query(
          `INSERT INTO aggregate_event_blocks (
             aggregate_id, blocking_outbox_id, reason
           )
           VALUES ($1, $2, $3)
           ON CONFLICT (aggregate_id) WHERE unblocked_at IS NULL DO NOTHING`,
          [event.aggregate_id, event.id, errorDetails ?? 'Event delivery failed'],
        );
      }
      return true;
    });
  }

  private backoffDelay(attempt: number): number {
    const exponential = Math.min(
      this.config.maxDelayMs,
      this.config.baseDelayMs * 2 ** Math.min(attempt - 1, 30),
    );
    const jitter = Math.floor(Math.random() * (this.config.jitterMs + 1));
    return Math.min(this.config.maxDelayMs, exponential + jitter);
  }

  private failureKind(error: unknown): 'permanent' | 'retryable' {
    if (error instanceof PermanentEventDeliveryError) return 'permanent';
    if (typeof error === 'object' && error !== null) {
      const candidate = error as {
        getStatus?: () => number;
        code?: unknown;
      };
      if (typeof candidate.getStatus === 'function') {
        const status = candidate.getStatus();
        if (status >= 400 && status < 500) return 'permanent';
      }
      if (typeof candidate.code === 'string') {
        if (/^(22|23|42)/.test(candidate.code)) return 'permanent';
        if (/^(08|40|53|55|57|58)/.test(candidate.code)) return 'retryable';
      }
    }
    return 'retryable';
  }

  private async notifyDeadLetter(
    event: OutboxRecord,
    sequence: string,
    error: string,
  ): Promise<void> {
    if (!this.deliveryAlert) return;
    try {
      await this.deliveryAlert.onDeadLetter({
        eventId: event.event_id,
        eventName: event.event_name,
        aggregateId: event.aggregate_id,
        sequence,
        attempts: event.attempts,
        error,
      });
    } catch (alertError) {
      this.logger.error('Dead-letter alert integration failed', {
        eventId: event.event_id,
        eventName: event.event_name,
        error:
          alertError instanceof Error
            ? alertError.message
            : 'Unknown alert integration error',
      });
    }
  }
}
