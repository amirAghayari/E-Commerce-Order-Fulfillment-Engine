import { EVENT_NAMES } from './event-names.js';

export interface EventMetadata {
  eventId: string;
  occurredAt: string;
  aggregateId?: string;
  aggregateSequence?: string;
}

export interface OrderItemPayload {
  productId: string;
  quantity: number;
}

export interface OrderPlacedPayload extends EventMetadata {
  orderId: string;
  userId: string;
  items: readonly OrderItemPayload[];
  amountMinor: number;
}

export interface OrderCancelledPayload extends EventMetadata {
  orderId: string;
}

export interface OrderExpiredPayload extends EventMetadata {
  orderId: string;
}

export interface OrderPaymentClaimRequestedPayload extends EventMetadata {
  requestId: string;
  orderId: string;
  paymentEventId?: string;
}

export interface OrderPaymentClaimedPayload extends EventMetadata {
  orderId: string;
  processingUntil: string;
}

export interface OrderPaymentRecoveryRequestedPayload extends EventMetadata {
  requestId: string;
  orderId: string;
}

export interface OrderPaymentClaimResponse {
  requestId: string;
  claimed: boolean;
  claimToken: string | null;
}

export interface OrderPaymentRecoveryResponse {
  requestId: string;
  expiredEvent: OrderExpiredPayload | null;
}

export interface OrderExpirationRequestedPayload extends EventMetadata {
  requestId: string;
  orderId: string;
}

export interface OrderExpirationResponse {
  requestId: string;
  expiredEvent: OrderExpiredPayload | null;
}

export interface InventoryReservedPayload extends EventMetadata {
  orderId: string;
}

export interface InventoryInsufficientPayload extends EventMetadata {
  orderId: string;
  unavailableProductIds: readonly string[];
}

export interface InventoryReleasedPayload extends EventMetadata {
  orderId: string;
}

export interface PaymentCompletedPayload extends EventMetadata {
  orderId: string;
  userId: string;
  amountMinor: number;
}

export interface OrderPaymentConfirmedPayload extends EventMetadata {
  requestId: string;
  orderId: string;
}

export interface OrderPaymentConfirmedResponse {
  requestId: string;
  eligible: boolean;
}

export type PaymentRefundedPayload = PaymentCompletedPayload;

export interface PaymentFailedPayload extends EventMetadata {
  orderId: string;
  userId: string;
  amountMinor: number;
  reason: string;
}

export interface ShipmentDispatchedPayload extends EventMetadata {
  orderId: string;
  trackingCode: string;
}

export interface CatalogPricesRequestedPayload extends EventMetadata {
  requestId: string;
  productIds: readonly string[];
}

export interface CatalogPricesResponse {
  requestId: string;
  products: readonly {
    productId: string;
    unitPriceMinor: number;
  }[];
  missingProductIds: readonly string[];
}

export interface OrderPaymentDetailsRequestedPayload extends EventMetadata {
  requestId: string;
  orderId: string;
}

export interface OrderPaymentDetailsResponse {
  requestId: string;
  orderId: string;
  userId: string;
  amountMinor: number;
  status: string;
}

export interface EventPayloads {
  [EVENT_NAMES.ORDER_PLACED]: OrderPlacedPayload;
  [EVENT_NAMES.ORDER_CANCELLED]: OrderCancelledPayload;
  [EVENT_NAMES.ORDER_EXPIRED]: OrderExpiredPayload;
  [EVENT_NAMES.ORDER_EXPIRATION_REQUESTED]: OrderExpirationRequestedPayload;
  [EVENT_NAMES.INVENTORY_RESERVED]: InventoryReservedPayload;
  [EVENT_NAMES.INVENTORY_INSUFFICIENT]: InventoryInsufficientPayload;
  [EVENT_NAMES.INVENTORY_RELEASED]: InventoryReleasedPayload;
  [EVENT_NAMES.PAYMENT_COMPLETED]: PaymentCompletedPayload;
  [EVENT_NAMES.PAYMENT_REFUNDED]: PaymentRefundedPayload;
  [EVENT_NAMES.PAYMENT_FAILED]: PaymentFailedPayload;
  [EVENT_NAMES.SHIPMENT_DISPATCHED]: ShipmentDispatchedPayload;
  [EVENT_NAMES.CATALOG_PRICES_REQUESTED]: CatalogPricesRequestedPayload;
  [EVENT_NAMES.ORDER_PAYMENT_DETAILS_REQUESTED]: OrderPaymentDetailsRequestedPayload;
  [EVENT_NAMES.ORDER_PAYMENT_CONFIRMED]: OrderPaymentConfirmedPayload;
  [EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED]: OrderPaymentClaimRequestedPayload;
  [EVENT_NAMES.ORDER_PAYMENT_CLAIMED]: OrderPaymentClaimedPayload;
  [EVENT_NAMES.ORDER_PAYMENT_RECOVERY_REQUESTED]: OrderPaymentRecoveryRequestedPayload;
  [EVENT_NAMES.ORDER_EXPIRATION_REQUESTED]: OrderExpirationRequestedPayload;
}

export interface EventResponses {
  [EVENT_NAMES.CATALOG_PRICES_REQUESTED]: CatalogPricesResponse;
  [EVENT_NAMES.ORDER_PAYMENT_DETAILS_REQUESTED]: OrderPaymentDetailsResponse;
  [EVENT_NAMES.ORDER_PAYMENT_CONFIRMED]: OrderPaymentConfirmedResponse;
  [EVENT_NAMES.ORDER_EXPIRATION_REQUESTED]: OrderExpirationResponse;
  [EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED]: OrderPaymentClaimResponse;
  [EVENT_NAMES.ORDER_PAYMENT_RECOVERY_REQUESTED]: OrderPaymentRecoveryResponse;
}
