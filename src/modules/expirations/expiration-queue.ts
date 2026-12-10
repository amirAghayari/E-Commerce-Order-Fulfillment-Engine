export const ORDER_EXPIRATIONS_QUEUE = 'order-expirations';
export const EXPIRE_ORDER_JOB = 'expire-order';

export function getOrderExpirationJobId(orderId: string): string {
  return `order-expiration-${orderId}`;
}

export interface OrderExpirationJobData {
  orderId: string;
}
