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
import { CatalogInventoryService } from '../application/catalog-inventory.service.js';

@Injectable()
export class CatalogInventoryListener {
  constructor(
    private readonly catalogInventory: CatalogInventoryService,
    private readonly eventBus: EventBusService,
  ) {}

  @OnEvent(EVENT_NAMES.ORDER_PLACED)
  async handleOrderPlaced(event: OrderPlacedPayload): Promise<void> {
    try {
      await this.catalogInventory.reserveStock(event.orderId, event.items);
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

    await this.eventBus.emit(EVENT_NAMES.INVENTORY_RESERVED, {
      eventId: `${event.eventId}:inventory.reserved`,
      occurredAt: new Date().toISOString(),
      orderId: event.orderId,
    });
  }

  @OnEvent(EVENT_NAMES.ORDER_CANCELLED)
  async handleOrderCancelled(event: OrderCancelledPayload): Promise<void> {
    await this.releaseStock(event);
  }

  @OnEvent(EVENT_NAMES.ORDER_EXPIRED)
  async handleOrderExpired(event: OrderExpiredPayload): Promise<void> {
    await this.releaseStock(event);
  }

  private async releaseStock(
    event: OrderCancelledPayload | OrderExpiredPayload,
  ): Promise<void> {
    const released = await this.catalogInventory.releaseStock(event.orderId);
    if (!released) return;

    await this.eventBus.emit(EVENT_NAMES.INVENTORY_RELEASED, {
      eventId: `${event.eventId}:inventory.released`,
      occurredAt: new Date().toISOString(),
      orderId: event.orderId,
    });
  }

  private async emitInsufficient(
    event: OrderPlacedPayload,
    unavailableProductIds: readonly string[],
  ): Promise<void> {
    await this.eventBus.emit(EVENT_NAMES.INVENTORY_INSUFFICIENT, {
      eventId: `${event.eventId}:inventory.insufficient`,
      occurredAt: new Date().toISOString(),
      orderId: event.orderId,
      unavailableProductIds,
    });
  }
}
