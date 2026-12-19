import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type {
  ReserveStockResult,
  StockReservationItem,
} from '../domain/stock-reservation.js';
import { InsufficientStockError } from '../domain/insufficient-stock.error.js';
import { ProductNotFoundError } from '../domain/product-not-found.error.js';
import { appendOutboxEvent } from '../../../shared/events/outbox-event.store.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  EventMetadata,
  InventoryReleasedPayload,
  InventoryReservedPayload,
} from '../../../shared/events/event-payloads.js';
import { IdempotencyService } from '../../../shared/idempotency/idempotency.service.js';

interface StoredReservation {
  productId: string;
  quantity: number;
}

interface StoredReservationState {
  status: 'HELD' | 'RELEASED' | 'COMMITTED';
}

const RESERVE_HANDLER = 'catalog.inventory.reserve';

@Injectable()
export class StockReservationRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly idempotency: IdempotencyService,
  ) {}

  //  this method is used to reserve stock for a given order. It takes an orderId and an array of StockReservationItem objects, which contain the productId and quantity to be reserved..
  async reserve(
    orderId: string,
    items: readonly StockReservationItem[],
    metadata: EventMetadata,
  ): Promise<ReserveStockResult> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockOrder(manager, orderId);

      const state = await this.findState(manager, orderId);
      if (state === 'RELEASED' || state === 'COMMITTED') {
        // Release is terminal: an order.placed replay must never lock stock
        // again for an order that has already been expired or cancelled.
        return 'released';
      }

      // The claim and the reservation share a transaction, so a replayed
      // order.placed event cannot reserve stock a second time.
      const claimed = await this.idempotency.claim(
        manager,
        metadata.eventId,
        EVENT_NAMES.ORDER_PLACED,
        RESERVE_HANDLER,
      );

      const existing: StoredReservation[] = await manager.query(
        'SELECT product_id AS "productId", quantity FROM stock_reservations WHERE order_id = $1',
        [orderId],
      );
      if (existing.length > 0) {
        const byProduct = new Map(
          existing.map(({ productId, quantity }) => [productId, quantity]),
        );
        const matches =
          byProduct.size === items.length &&
          items.every(
            ({ productId, quantity }) => byProduct.get(productId) === quantity,
          );
        if (!matches) return 'different-reservation';
        if (claimed) {
          await this.ensureHeld(manager, orderId);
          await this.appendReserved(manager, orderId, metadata);
        }
        return 'already-reserved';
      }

      if (!claimed) {
        // The event was already processed and left no reservation. Treat the
        // order as settled instead of locking stock again.
        return 'already-reserved';
      }

      await this.ensureHeld(manager, orderId);
      for (const item of items) {
        const updated = await this.queryReturningRows<{ id: string }>(
          manager,
          'UPDATE products SET available_stock = available_stock - $1, reserved_stock = reserved_stock + $1, version = version + 1 WHERE id = $2 AND available_stock >= $1 RETURNING id',
          [item.quantity, item.productId],
        );
        if (updated.length === 0) {
          const exists: Array<{ id: string }> = await manager.query(
            'SELECT id FROM products WHERE id = $1',
            [item.productId],
          );
          if (exists.length === 0)
            throw new ProductNotFoundError(item.productId);
          throw new InsufficientStockError(item.productId);
        }
        await manager.query(
          'INSERT INTO stock_reservations (order_id, product_id, quantity) VALUES ($1, $2, $3)',
          [orderId, item.productId, item.quantity],
        );
      }
      await this.appendReserved(manager, orderId, metadata);
      return 'reserved';
    });
  }

  // this method is used for releasing stock reservations for a given order. It takes an orderId and performs a transaction to delete the stock reservations associated with that order and update the available and reserved stock for each product accordingly.
  async release(orderId: string, metadata: EventMetadata): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockOrder(manager, orderId);

      const state = await this.findState(manager, orderId);
      if (state === 'RELEASED' || state === 'COMMITTED') return false;

      const reservations = await this.queryReturningRows<StoredReservation>(
        manager,
        'DELETE FROM stock_reservations WHERE order_id = $1 RETURNING product_id AS "productId", quantity',
        [orderId],
      );
      if (reservations.length === 0) {
        // Record the terminal release even when no reservation exists yet, so
        // a delayed or replayed order.placed cannot reserve stock afterwards.
        await this.markReleased(manager, orderId);
        return false;
      }

      reservations.sort((a, b) => a.productId.localeCompare(b.productId));
      for (const reservation of reservations) {
        const updated = await this.queryReturningRows<{ id: string }>(
          manager,
          'UPDATE products SET available_stock = available_stock + $1, reserved_stock = reserved_stock - $1, version = version + 1 WHERE id = $2 AND reserved_stock >= $1 RETURNING id',
          [reservation.quantity, reservation.productId],
        );
        if (updated.length === 0)
          throw new Error(
            `Stock reservation for order ${orderId} is inconsistent`,
          );
      }

      await this.markReleased(manager, orderId);
      const event: InventoryReleasedPayload = {
        ...metadata,
        orderId,
      };
      await appendOutboxEvent(manager, EVENT_NAMES.INVENTORY_RELEASED, event);
      return true;
    });
  }

  private async findState(
    manager: EntityManager,
    orderId: string,
  ): Promise<StoredReservationState['status'] | null> {
    const rows: StoredReservationState[] = await manager.query(
      'SELECT status FROM stock_reservation_states WHERE order_id = $1',
      [orderId],
    );
    return rows[0]?.status ?? null;
  }

  private async ensureHeld(
    manager: EntityManager,
    orderId: string,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO stock_reservation_states (order_id, status)
       VALUES ($1, 'HELD')
       ON CONFLICT (order_id) DO NOTHING`,
      [orderId],
    );
  }

  private async markReleased(
    manager: EntityManager,
    orderId: string,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO stock_reservation_states (order_id, status)
       VALUES ($1, 'RELEASED')
       ON CONFLICT (order_id) DO UPDATE
       SET status = 'RELEASED', updated_at = now()`,
      [orderId],
    );
  }

  private appendReserved(
    manager: EntityManager,
    orderId: string,
    metadata: EventMetadata,
  ): Promise<string> {
    const event: InventoryReservedPayload = {
      eventId: `${metadata.eventId}:inventory.reserved`,
      occurredAt: metadata.occurredAt,
      orderId,
    };
    return appendOutboxEvent(manager, EVENT_NAMES.INVENTORY_RESERVED, event);
  }

  private async lockOrder(
    manager: EntityManager,
    orderId: string,
  ): Promise<void> {
    // pg_advisory_xact_lock is used to prevent concurrent operations on the same order.
    // The lock is automatically released when the transaction is committed or rolled back.
    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [orderId],
    );
  }

  // this method is used to execute a query and return the resulting rows. It takes an EntityManager, a query string, and an array of parameters. It uses the query runner to execute the query and returns the records from the result.
  private async queryReturningRows<Row>(
    manager: EntityManager,
    query: string,
    parameters: (string | number)[],
  ): Promise<Row[]> {
    const runner = manager.queryRunner;
    if (!runner) throw new Error('A transaction query runner is required');
    const result = await runner.query(query, parameters, true);
    return result.records;
  }
}
