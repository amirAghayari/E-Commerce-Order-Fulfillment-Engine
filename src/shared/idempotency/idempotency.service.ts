import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

@Injectable()
export class IdempotencyService {
  constructor(private readonly dataSource: DataSource) {}

  async runOnce(
    eventId: string,
    eventName: string,
    handlerName: string,
    fn: (manager: EntityManager) => void | Promise<void>,
  ): Promise<boolean> {
    if (!eventId || !eventName || !handlerName) {
      throw new Error('eventId, eventName, and handlerName must be non-empty');
    }

    return this.dataSource.transaction(async (manager) => {
      // The claim and handler share a transaction; failures roll back the claim.
      if (!(await this.claim(manager, eventId, eventName, handlerName))) {
        return false;
      }

      // If we reach this point, the claim was successful, and we can safely execute the handler.
      await fn(manager);
      return true;
    });
  }

  // Claims an event inside an existing transaction so the claim and the state
  // change it guards are committed or rolled back together.
  async claim(
    manager: EntityManager,
    eventId: string,
    eventName: string,
    handlerName: string,
  ): Promise<boolean> {
    if (!eventId || !eventName || !handlerName) {
      throw new Error('eventId, eventName, and handlerName must be non-empty');
    }

    const inserted: Array<{ event_id: string }> = await manager.query(
      `INSERT INTO processed_events (event_id, event_name, handler_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (event_id, event_name, handler_name) DO NOTHING
       RETURNING event_id`,
      [eventId, eventName, handlerName],
    );

    return inserted.length > 0;
  }
}
