/**
 * Integration contract for order lifecycle statuses.
 *
 * This belongs to the shared contract boundary so modules that react to order
 * events do not need to depend on the Orders domain implementation.
 */
export enum OrderStatus {
  PENDING = 'PENDING',
  AWAITING_PAYMENT = 'AWAITING_PAYMENT',
  PAYMENT_PROCESSING = 'PAYMENT_PROCESSING',
  FAILED = 'FAILED',
  EXPIRED = 'EXPIRED',
  PAID = 'PAID',
  SHIPPED = 'SHIPPED',
  CANCELLED = 'CANCELLED',
}
