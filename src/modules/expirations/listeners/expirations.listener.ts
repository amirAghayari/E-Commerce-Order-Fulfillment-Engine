import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  InventoryReservedPayload,
  OrderCancelledPayload,
  OrderPaymentClaimedPayload,
  PaymentCompletedPayload,
} from '../../../shared/events/event-payloads.js';
import { ExpirationsService } from '../application/expirations.service.js';

@Injectable()
export class ExpirationsListener {
  constructor(private readonly expirations: ExpirationsService) {}

  @OnEvent(EVENT_NAMES.INVENTORY_RESERVED, { suppressErrors: false })
  async scheduleExpiration(event: InventoryReservedPayload): Promise<void> {
    await this.expirations.schedule(event.orderId);
  }

  @OnEvent(EVENT_NAMES.ORDER_PAYMENT_CLAIMED, { suppressErrors: false })
  async schedulePaymentRecovery(
    event: OrderPaymentClaimedPayload,
  ): Promise<void> {
    await this.expirations.schedulePaymentRecovery(
      event.orderId,
      event.processingUntil,
    );
  }

  @OnEvent(EVENT_NAMES.PAYMENT_COMPLETED, { suppressErrors: false })
  async cancelAfterPayment(event: PaymentCompletedPayload): Promise<void> {
    await this.expirations.cancel(event.orderId);
  }

  @OnEvent(EVENT_NAMES.ORDER_CANCELLED, { suppressErrors: false })
  async cancelAfterOrderCancellation(
    event: OrderCancelledPayload,
  ): Promise<void> {
    await this.expirations.cancel(event.orderId);
  }
}
