import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  OrderCancelledPayload,
  OrderExpiredPayload,
  OrderPlacedPayload,
} from '../../../shared/events/event-payloads.js';
import { InsufficientStockError } from '../domain/insufficient-stock.error.js';
import { ProductNotFoundError } from '../domain/product-not-found.error.js';
import type { ReserveStockResult } from '../domain/stock-reservation.js';
import { CatalogInventoryService } from '../application/catalog-inventory.service.js';

@Injectable()
export class CatalogInventoryListener {
  constructor(
    private readonly catalogInventory: CatalogInventoryService,
    private readonly eventBus: EventBusService,
  ) {}

  @OnEvent(EVENT_NAMES.ORDER_PLACED, { suppressErrors: false })
  async handleOrderPlaced(event: OrderPlacedPayload): Promise<void> {
    let result: ReserveStockResult;
    try {
      result = await this.catalogInventory.reserveStock(
        event.orderId,
        event.items,
        {
          eventId: event.eventId,
          occurredAt: event.occurredAt,
        },
      );
    } catch (error) {
      if (
        error instanceof InsufficientStockError ||
        error instanceof ProductNotFoundError
      ) {
        await this.emitInsufficient(event, [error.productId]);
        return;
      }

      throw error;
    }

    if (result === 'released') return;

    await this.eventBus.emit(EVENT_NAMES.INVENTORY_RESERVED, {
      eventId: `${event.eventId}:inventory.reserved`,
      occurredAt: event.occurredAt,
      orderId: event.orderId,
    });
  }

  @OnEvent(EVENT_NAMES.ORDER_CANCELLED, { suppressErrors: false })
  async handleOrderCancelled(event: OrderCancelledPayload): Promise<void> {
    await this.releaseStock(event);
  }

  @OnEvent(EVENT_NAMES.ORDER_EXPIRED, { suppressErrors: false })
  async handleOrderExpired(event: OrderExpiredPayload): Promise<void> {
    await this.releaseStock(event);
  }

  private async releaseStock(
    event: OrderCancelledPayload | OrderExpiredPayload,
  ): Promise<void> {
    const releasedEvent = {
      eventId: `${event.eventId}:inventory.released`,
      occurredAt: event.occurredAt,
    };
    const released = await this.catalogInventory.releaseStock(
      event.orderId,
      releasedEvent,
    );
    if (!released) return;

    await this.eventBus.emit(EVENT_NAMES.INVENTORY_RELEASED, {
      ...releasedEvent,
      orderId: event.orderId,
    });
  }

  private async emitInsufficient(
    event: OrderPlacedPayload,
    unavailableProductIds: readonly string[],
  ): Promise<void> {
    await this.eventBus.emit(EVENT_NAMES.INVENTORY_INSUFFICIENT, {
      eventId: `${event.eventId}:inventory.insufficient`,
      occurredAt: event.occurredAt,
      orderId: event.orderId,
      unavailableProductIds,
    });
  }
}
