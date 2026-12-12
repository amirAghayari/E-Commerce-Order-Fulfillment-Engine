import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  OrderExpiredPayload,
  PaymentCompletedPayload,
  PaymentRefundedPayload,
  ShipmentDispatchedPayload,
} from '../../../shared/events/event-payloads.js';
import { EngagementService } from '../application/engagement.service.js';

@Injectable()
export class EngagementListener {
  constructor(private readonly engagement: EngagementService) {}

  @OnEvent(EVENT_NAMES.PAYMENT_COMPLETED, { suppressErrors: true }) // suppressErrors: true ensures that if an error occurs in the event handler, it won't crash the application. Instead, the error will be logged, and the application will continue running.
  async handlePaymentCompleted(event: PaymentCompletedPayload): Promise<void> {
    await this.engagement.handlePaymentCompleted(event);
  }

  @OnEvent(EVENT_NAMES.PAYMENT_REFUNDED, { suppressErrors: true })
  async handlePaymentRefunded(event: PaymentRefundedPayload): Promise<void> {
    await this.engagement.handlePaymentRefunded(event);
  }

  @OnEvent(EVENT_NAMES.ORDER_EXPIRED, { suppressErrors: true })
  async handleOrderExpired(event: OrderExpiredPayload): Promise<void> {
    await this.engagement.handleOrderExpired(event);
  }

  @OnEvent(EVENT_NAMES.SHIPMENT_DISPATCHED, { suppressErrors: true })
  async handleShipmentDispatched(
    event: ShipmentDispatchedPayload,
  ): Promise<void> {
    await this.engagement.handleShipmentDispatched(event);
  }
}
