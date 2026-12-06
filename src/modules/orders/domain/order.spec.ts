import {
  ALLOWED_ORDER_TRANSITIONS,
  InvalidOrderTransitionError,
  Order,
  OrderStatus,
} from './order.js';

describe('Order state machine', () => {
  it('accepts every transition in the domain transition table', () => {
    for (const [currentStatus, targets] of Object.entries(
      ALLOWED_ORDER_TRANSITIONS,
    ) as [OrderStatus, readonly OrderStatus[]][]) {
      for (const targetStatus of targets) {
        const order = new Order(currentStatus);

        expect(() => order.transitionTo(targetStatus)).not.toThrow();
        expect(order.status).toBe(targetStatus);
      }
    }
  });

  it('rejects every transition not in the domain transition table', () => {
    const statuses = Object.values(OrderStatus);

    for (const currentStatus of statuses) {
      for (const targetStatus of statuses) {
        if (ALLOWED_ORDER_TRANSITIONS[currentStatus].includes(targetStatus)) {
          continue;
        }

        const order = new Order(currentStatus);

        expect(() => order.transitionTo(targetStatus)).toThrow(
          InvalidOrderTransitionError,
        );
        expect(order.status).toBe(currentStatus);
      }
    }
  });
});
