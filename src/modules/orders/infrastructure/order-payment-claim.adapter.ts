import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type {
  PaymentClaimPort,
  PaymentClaimResult,
} from '../application/ports/payment-claim.port.js';
import { OrdersRepository } from './orders.repository.js';

@Injectable()
export class OrderPaymentClaimAdapter implements PaymentClaimPort {
  constructor(private readonly orders: OrdersRepository) {}

  claim(orderId: string, paymentEventId: string): Promise<PaymentClaimResult> {
    return this.orders.claimPayment(orderId, paymentEventId);
  }

  confirmPaid(
    manager: EntityManager,
    orderId: string,
    claimToken: string,
  ): Promise<boolean> {
    return this.orders.confirmPaid(manager, orderId, claimToken);
  }
}
