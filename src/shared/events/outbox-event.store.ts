import type { EntityManager } from 'typeorm';
import type { EventName } from './event-names.js';
import type { EventPayloads } from './event-payloads.js';

export async function appendOutboxEvent<K extends EventName>(
  manager: EntityManager,
  eventName: K,
  payload: EventPayloads[K],
): Promise<string> {
  const identityLock = `outbox:${eventName}:${payload.eventId}`;
  await manager.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    [identityLock],
  );

  const existing: Array<{ id: string; same_payload: boolean }> =
    await manager.query(
      `SELECT id, payload = $3::jsonb AS same_payload
       FROM outbox_events
       WHERE event_id = $1 AND event_name = $2`,
      [payload.eventId, eventName, JSON.stringify(payload)],
    );
  if (existing[0]) {
    if (!existing[0].same_payload) {
      throw new Error(
        `Event ${eventName} reused eventId ${payload.eventId} with a different payload`,
      );
    }
    return existing[0].id;
  }

  const event = payload as EventPayloads[K] & {
    aggregateId?: unknown;
    orderId?: unknown;
  };
  const aggregateId =
    typeof event.aggregateId === 'string' && event.aggregateId.length > 0
      ? event.aggregateId
      : typeof event.orderId === 'string' && event.orderId.length > 0
        ? `order:${event.orderId}`
        : `event:${eventName}:${payload.eventId}`;
  const sequences: Array<{ last_sequence: string | number }> =
    await manager.query(
      `INSERT INTO aggregate_event_sequences (aggregate_id, last_sequence)
       VALUES ($1, 1)
       ON CONFLICT (aggregate_id) DO UPDATE
       SET last_sequence = aggregate_event_sequences.last_sequence + 1
       RETURNING last_sequence`,
      [aggregateId],
    );
  const sequence = sequences[0]?.last_sequence;
  if (sequence === undefined) {
    throw new Error(`Could not allocate sequence for aggregate ${aggregateId}`);
  }

  const inserted: Array<{ id: string }> = await manager.query(
    `INSERT INTO outbox_events (
       event_id, event_name, payload, aggregate_id, sequence_number
     )
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (event_id, event_name) DO NOTHING
     RETURNING id`,
    [payload.eventId, eventName, JSON.stringify(payload), aggregateId, sequence],
  );
  if (inserted[0]) return inserted[0].id;

  throw new Error(
    `Outbox event ${eventName}/${payload.eventId} conflicted after identity lock`,
  );
}
