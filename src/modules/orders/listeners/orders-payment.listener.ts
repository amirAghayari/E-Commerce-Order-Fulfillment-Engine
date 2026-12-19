import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  OrderPaymentDetailsRequestedPayload,
  OrderPaymentDetailsResponse,
  OrderPaymentConfirmedPayload,
  OrderPaymentConfirmedResponse,
  OrderPaymentClaimRequestedPayload,
  OrderPaymentClaimResponse,
  OrderPaymentRecoveryRequestedPayload,
  OrderPaymentRecoveryResponse,
  OrderExpirationRequestedPayload,
  OrderExpirationResponse,
  PaymentCompletedPayload,
  PaymentFailedPayload,
  ShipmentDispatchedPayload,
} from '../../../shared/events/event-payloads.js';
import { OrdersService } from '../application/orders.service.js';

@Injectable()
export class OrdersPaymentListener {
  constructor(private readonly orders: OrdersService) {}

  @OnEvent(EVENT_NAMES.ORDER_PAYMENT_DETAILS_REQUESTED, {
    suppressErrors: false,
  })
  async getPaymentDetails(
    event: OrderPaymentDetailsRequestedPayload,
  ): Promise<OrderPaymentDetailsResponse> {
    return {
      requestId: event.requestId,
      ...(await this.orders.getPaymentDetails(event.orderId)),
    };
  }

  @OnEvent(EVENT_NAMES.ORDER_EXPIRATION_REQUESTED, { suppressErrors: false })
  async expireOrderIfAwaitingPayment(
    event: OrderExpirationRequestedPayload,
  ): Promise<OrderExpirationResponse> {
    return {
      requestId: event.requestId,
      expiredEvent: await this.orders.expireIfAwaitingPayment(event.orderId),
    };
  }

  @OnEvent(EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED, {
    suppressErrors: false,
  })
  async claimPayment(
    event: OrderPaymentClaimRequestedPayload,
  ): Promise<OrderPaymentClaimResponse> {
    return {
      requestId: event.requestId,
      ...(await this.orders.claimPayment(
        event.orderId,
        event.paymentEventId ?? event.eventId,
      )),
    };
  }

  @OnEvent(EVENT_NAMES.ORDER_PAYMENT_RECOVERY_REQUESTED, {
    suppressErrors: false,
  })
  async recoverStalePayment(
    event: OrderPaymentRecoveryRequestedPayload,
  ): Promise<OrderPaymentRecoveryResponse> {
    return {
      requestId: event.requestId,
      expiredEvent: await this.orders.recoverStalePayment(event.orderId),
    };
  }

  @OnEvent(EVENT_NAMES.PAYMENT_COMPLETED, { suppressErrors: false })
  async handlePaymentCompleted(event: PaymentCompletedPayload): Promise<void> {
    await this.orders.handlePaymentCompleted(event.orderId, event.eventId);
  }

  @OnEvent(EVENT_NAMES.ORDER_PAYMENT_CONFIRMED, { suppressErrors: false })
  async confirmPaymentForShipment(
    event: OrderPaymentConfirmedPayload,
  ): Promise<OrderPaymentConfirmedResponse> {
    return {
      requestId: event.requestId,
      eligible: await this.orders.confirmPaymentForShipment(event.orderId),
    };
  }

  @OnEvent(EVENT_NAMES.SHIPMENT_DISPATCHED, { suppressErrors: false })
  async handleShipmentDispatched(
    event: ShipmentDispatchedPayload,
  ): Promise<void> {
    await this.orders.handleShipmentDispatched(event.orderId, event.eventId);
  }

  @OnEvent(EVENT_NAMES.PAYMENT_FAILED, { suppressErrors: false })
  async handlePaymentFailed(event: PaymentFailedPayload): Promise<void> {
    await this.orders.handlePaymentFailed(
      event.orderId,
      event.eventId,
      event.occurredAt,
    );
  }
}
