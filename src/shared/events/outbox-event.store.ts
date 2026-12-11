import type { EntityManager } from 'typeorm';
import type { EventName } from './event-names.js';
import type { EventPayloads } from './event-payloads.js';

export async function appendOutboxEvent<K extends EventName>(
  manager: EntityManager,
  eventName: K,
  payload: EventPayloads[K],
): Promise<string> {
  const inserted: Array<{ id: string }> = await manager.query(
    `INSERT INTO outbox_events (event_id, event_name, payload)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (event_id, event_name) DO NOTHING
     RETURNING id`,
    [payload.eventId, eventName, JSON.stringify(payload)],
  );
  if (inserted[0]) return inserted[0].id;

  const existing: Array<{ id: string; same_payload: boolean }> =
    await manager.query(
      `SELECT id, payload = $3::jsonb AS same_payload
       FROM outbox_events
       WHERE event_id = $1 AND event_name = $2`,
      [payload.eventId, eventName, JSON.stringify(payload)],
    );
  if (!existing[0] || !existing[0].same_payload) {
    throw new Error(
      `Event ${eventName} reused eventId ${payload.eventId} with a different payload`,
    );
  }

  return existing[0].id;
}
