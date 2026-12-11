export const ORDER_EXPIRATIONS_QUEUE = 'order-expirations';
export const EXPIRE_ORDER_JOB = 'expire-order';
export const RECOVER_ORDER_PAYMENT_JOB = 'recover-order-payment';

export function getOrderExpirationJobId(orderId: string): string {
  return `order-expiration-${orderId}`;
}

export function getPaymentRecoveryJobId(orderId: string): string {
  return `payment-recovery-${orderId}`;
}

export interface OrderExpirationJobData {
  orderId: string;
}
