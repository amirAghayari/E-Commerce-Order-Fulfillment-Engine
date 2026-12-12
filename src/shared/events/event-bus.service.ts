import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import type { EventName } from './event-names.js';
import type { EventPayloads, EventResponses } from './event-payloads.js';
import { appendOutboxEvent } from './outbox-event.store.js';

interface OutboxRecord {
  id: string;
  event_id: string;
  event_name: EventName;
  payload: EventPayloads[EventName];
  attempts: number;
}

const OUTBOX_MAX_ATTEMPTS = 12;
const OUTBOX_POLL_INTERVAL_MS = 1000;

@Injectable()
export class EventBusService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(EventBusService.name);
  private poller?: NodeJS.Timeout;

  constructor(
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.dataSource) return;
    // The poller is used to periodically check for undelivered outbox events and attempt to deliver them. It runs every OUTBOX_POLL_INTERVAL_MS milliseconds, and if an error occurs during the delivery process, it logs the error without crashing the application.
    this.poller = setInterval(() => {
      void this.drainOutbox().catch((error: unknown) => {
        this.logger.error('Outbox polling failed', {
          error:
            error instanceof Error ? error.message : 'Unknown polling error',
        });
      });
    }, OUTBOX_POLL_INTERVAL_MS);
    this.poller.unref();
    void this.drainOutbox().catch((error: unknown) => {
      this.logger.error('Outbox polling failed', {
        error: error instanceof Error ? error.message : 'Unknown polling error',
      });
    });
  }

  onModuleDestroy(): void {
    if (this.poller) clearInterval(this.poller);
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
  }

  async emitInTransaction<K extends EventName>(
    manager: EntityManager,
    eventName: K,
    payload: EventPayloads[K],
  ): Promise<void> {
    await appendOutboxEvent(manager, eventName, payload);
  }

  // request method is used to send an event and wait for a response. It ensures that exactly one response is received for the event, throwing an error if this condition is not met.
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

  // Processes pending outbox events and retries failed deliveries.
  private async drainOutbox(): Promise<void> {
    if (!this.dataSource?.isInitialized) return;
    const pending: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id
       FROM outbox_events
       WHERE delivered_at IS NULL
         AND dead_at IS NULL
         AND available_at <= now()
         AND (locked_until IS NULL OR locked_until <= now())
       ORDER BY created_at
       LIMIT 50`,
    );

    for (const { id } of pending) {
      try {
        await this.deliverOutboxEvent(id);
      } catch {
        // The failure is persisted by deliverOutboxEvent and retried with backoff.
      }
    }
  }

  // Attempts to deliver a single outbox event. It locks the event for processing, emits it, and updates its status based on the outcome. If delivery fails, it applies an exponential backoff strategy for retries and marks the event as dead after a maximum number of attempts.
  private async deliverOutboxEvent(outboxId: string): Promise<void> {
    if (!this.dataSource?.isInitialized) {
      throw new Error('Outbox database connection is unavailable');
    }

    const [claimedRows]: [OutboxRecord[], number] = await this.dataSource.query(
      `UPDATE outbox_events
       SET locked_until = now() + interval '5 minutes',
           attempts = attempts + 1
       WHERE id = $1
         AND delivered_at IS NULL
         AND dead_at IS NULL
         AND available_at <= now()
         AND (locked_until IS NULL OR locked_until <= now())
       RETURNING id, event_id, event_name, payload, attempts`,
      [outboxId],
    );
    const event = claimedRows[0];
    if (!event) return;

    const eventPayload = event.payload as { orderId?: unknown };
    const orderId =
      typeof eventPayload.orderId === 'string'
        ? eventPayload.orderId
        : undefined;
    try {
      const response = await this.eventEmitter.emitAsync(
        event.event_name,
        event.payload,
      );
      if (response.length === 0)
        throw new Error(
          `No listeners registered for event ${event.event_name}`,
        );
      await this.dataSource.query(
        `UPDATE outbox_events
         SET delivered_at = now(), locked_until = NULL, last_error = NULL
         WHERE id = $1`,
        [event.id],
      );
      this.logger.log('Domain event delivered', {
        eventId: event.event_id,
        eventName: event.event_name,
        orderId,
        attempt: event.attempts,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown event delivery error';
      const dead = event.attempts >= OUTBOX_MAX_ATTEMPTS;
      const backoffMs = Math.min(
        60_000,
        1000 * 2 ** Math.min(event.attempts - 1, 6),
      );
      await this.dataSource.query(
        `UPDATE outbox_events
         SET available_at = CASE WHEN $2 THEN available_at
                                 ELSE now() + ($3 * interval '1 millisecond') END,
             dead_at = CASE WHEN $2 THEN now() ELSE NULL END,
             locked_until = NULL,
             last_error = $4
         WHERE id = $1`,
        [event.id, dead, backoffMs, message.slice(0, 4000)],
      );
      this.logger.error('Domain event delivery failed', {
        eventId: event.event_id,
        eventName: event.event_name,
        orderId,
        attempt: event.attempts,
        dead,
        error: message,
      });
      throw error;
    }
  }
}
