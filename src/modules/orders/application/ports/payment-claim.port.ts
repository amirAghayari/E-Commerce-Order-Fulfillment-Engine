import type { EntityManager } from 'typeorm';

export interface PaymentClaimResult {
  claimed: boolean;
  claimToken: string | null;
}

export const PAYMENT_CLAIM_PORT = Symbol('PAYMENT_CLAIM_PORT');

export interface PaymentClaimPort {
  claim(orderId: string, paymentEventId: string): Promise<PaymentClaimResult>;
  confirmPaid(
    manager: EntityManager,
    orderId: string,
    claimToken: string,
  ): Promise<boolean>;
}
