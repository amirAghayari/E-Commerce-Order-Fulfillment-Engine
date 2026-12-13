import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  OrderCancelledPayload,
  OrderExpiredPayload,
} from '../../../shared/events/event-payloads.js';
import { OrderStatus } from '../../../shared/contracts/order-status.js';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';

@Injectable()
export class PaymentsCompensationListener {
  constructor(private readonly payments: PaymentsWalletService) {}

  @OnEvent(EVENT_NAMES.ORDER_EXPIRED, { suppressErrors: false })
  async handleOrderExpired(event: OrderExpiredPayload): Promise<void> {
    await this.payments.refundOrder(event.orderId, OrderStatus.EXPIRED);
  }

  @OnEvent(EVENT_NAMES.ORDER_CANCELLED, { suppressErrors: false })
  async handleOrderCancelled(event: OrderCancelledPayload): Promise<void> {
    await this.payments.refundOrder(event.orderId, OrderStatus.CANCELLED);
  }
}
