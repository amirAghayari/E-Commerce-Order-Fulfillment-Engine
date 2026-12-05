import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

@Injectable()
export class IdempotencyService {
  constructor(private readonly dataSource: DataSource) {}

  async runOnce(
    eventId: string,
    handlerName: string,
    fn: (manager: EntityManager) => void | Promise<void>,
  ): Promise<boolean> {
    if (!eventId || !handlerName) {
      throw new Error('eventId and handlerName must be non-empty');
    }

    return this.dataSource.transaction(async (manager) => {
      // The claim and handler share a transaction; failures roll back the claim.
      const inserted: Array<{ event_id: string }> = await manager.query(
        `INSERT INTO processed_events (event_id, handler_name)
         VALUES ($1, $2)
         ON CONFLICT (event_id, handler_name) DO NOTHING
         RETURNING event_id`,
        [eventId, handlerName],
      );

      if (inserted.length === 0) {
        return false;
      }

      // If we reach this point, the claim was successful, and we can safely execute the handler.
      await fn(manager);
      return true;
    });
  }
}
