import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  InventoryInsufficientPayload,
  InventoryReservedPayload,
} from '../../../shared/events/event-payloads.js';
import { OrdersService } from '../application/orders.service.js';

@Injectable()
export class OrdersInventoryListener {
  constructor(private readonly orders: OrdersService) {}

  @OnEvent(EVENT_NAMES.INVENTORY_RESERVED, { suppressErrors: false })
  async handleInventoryReserved(
    event: InventoryReservedPayload,
  ): Promise<void> {
    await this.orders.handleInventoryReserved(event.orderId);
  }

  @OnEvent(EVENT_NAMES.INVENTORY_INSUFFICIENT, { suppressErrors: false })
  async handleInventoryInsufficient(
    event: InventoryInsufficientPayload,
  ): Promise<void> {
    await this.orders.handleInventoryInsufficient(event.orderId);
  }

  @OnEvent(EVENT_NAMES.INVENTORY_RELEASED, { suppressErrors: false })
  handleInventoryReleased(): void {
    // Catalog owns the release transaction. This listener acknowledges the
    // event so outbox delivery has a registered consumer.
  }
}
