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

export const ALLOWED_ORDER_TRANSITIONS: Readonly<
  Record<OrderStatus, readonly OrderStatus[]>
> = {
  [OrderStatus.PENDING]: [
    OrderStatus.AWAITING_PAYMENT,
    OrderStatus.FAILED,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.AWAITING_PAYMENT]: [
    OrderStatus.PAYMENT_PROCESSING,
    OrderStatus.FAILED,
    OrderStatus.EXPIRED,
    OrderStatus.PAID,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.PAYMENT_PROCESSING]: [
    OrderStatus.FAILED,
    OrderStatus.EXPIRED,
    OrderStatus.PAID,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.FAILED]: [],
  [OrderStatus.EXPIRED]: [],
  [OrderStatus.PAID]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
  [OrderStatus.SHIPPED]: [],
  [OrderStatus.CANCELLED]: [],
};

// TODO
export class InvalidOrderTransitionError extends Error {
  constructor(
    readonly currentStatus: OrderStatus,
    readonly targetStatus: OrderStatus,
  ) {
    super(`Cannot transition order from ${currentStatus} to ${targetStatus}`);
    this.name = 'InvalidOrderTransitionError';
  }
}

export class Order {
  constructor(private currentStatus: OrderStatus = OrderStatus.PENDING) {}

  get status(): OrderStatus {
    return this.currentStatus;
  }

  // this method is responsible for transitioning the order to a new status, ensuring that the transition is valid according to the defined allowed transitions. If the transition is not allowed, it throws an InvalidOrderTransitionError.
  transitionTo(targetStatus: OrderStatus): void {
    if (!ALLOWED_ORDER_TRANSITIONS[this.currentStatus].includes(targetStatus)) {
      throw new InvalidOrderTransitionError(this.currentStatus, targetStatus);
    }

    this.currentStatus = targetStatus;
  }
}
