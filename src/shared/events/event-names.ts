export const EVENT_NAMES = {
  ORDER_PLACED: 'order.placed',
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_EXPIRED: 'order.expired',
  ORDER_EXPIRATION_REQUESTED: 'order.expiration.requested',
  CATALOG_PRICES_REQUESTED: 'catalog.prices.requested',
  ORDER_PAYMENT_DETAILS_REQUESTED: 'order.payment-details.requested',
  ORDER_PAYMENT_CONFIRMED: 'order.payment.confirmed',
  ORDER_PAYMENT_CLAIM_REQUESTED: 'order.payment-claim.requested',
  ORDER_PAYMENT_CLAIMED: 'order.payment-claimed',
  ORDER_PAYMENT_RECOVERY_REQUESTED: 'order.payment-recovery.requested',
  INVENTORY_RESERVED: 'inventory.reserved',
  INVENTORY_INSUFFICIENT: 'inventory.insufficient',
  INVENTORY_RELEASED: 'inventory.released',
  PAYMENT_COMPLETED: 'payment.completed',
  PAYMENT_REFUNDED: 'payment.refunded',
  PAYMENT_FAILED: 'payment.failed',
  SHIPMENT_DISPATCHED: 'shipment.dispatched',
} as const;

export type EventName = (typeof EVENT_NAMES)[keyof typeof EVENT_NAMES];
