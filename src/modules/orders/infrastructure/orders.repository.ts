import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../../shared/idempotency/idempotency.service.js';
import { Order, OrderStatus } from '../domain/order.js';
import { OrderEntity } from './order.entity.js';
import type { PaymentClaimResult } from '../application/ports/payment-claim.port.js';
import { appendOutboxEvent } from '../../../shared/events/outbox-event.store.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  EventMetadata,
  OrderExpiredPayload,
  OrderPlacedPayload,
} from '../../../shared/events/event-payloads.js';
import { PAYMENT_PROCESSING_TIMEOUT_MS } from '../../../shared/events/payment-processing.js';
import type { OrderResponse } from '../order-response.js';

interface ICreateOrderRecord {
  userId: string;
  status: OrderStatus;
  totalMinor: number;
  items: Array<{
    productId: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
}
interface IdempotencyRecord {
  request_hash: string;
  response: unknown;
}

interface IOrderIdempotencyInput {
  key: string;
  requestHash: string;
}

interface ICreateOrderResult {
  created: boolean;
  requestHash: string;
  response: OrderResponse;
}

@Injectable()
export class OrdersRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly idempotency: IdempotencyService,
  ) {}

  create(
    input: ICreateOrderRecord,
    metadata: EventMetadata,
    idempotency: IOrderIdempotencyInput,
  ): Promise<ICreateOrderResult> {
    return this.dataSource.transaction(async (manager) => {
      const claimed: Array<{ user_id: string }> = await manager.query(
        `INSERT INTO order_idempotency (user_id, idempotency_key, request_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, idempotency_key) DO NOTHING
         RETURNING user_id`,
        [input.userId, idempotency.key, idempotency.requestHash],
      );

      if (claimed.length === 0) {
        const existing: IdempotencyRecord[] = await manager.query(
          `SELECT request_hash, response
           FROM order_idempotency
           WHERE user_id = $1 AND idempotency_key = $2`,
          [input.userId, idempotency.key],
        );
        if (!existing[0] || existing[0].response == null) {
          throw new Error(
            'Idempotency record was not available after conflict',
          );
        }

        return {
          created: false,
          requestHash: existing[0].request_hash.trim(),
          response: this.decodeOrderResponse(existing[0].response),
        };
      }

      const order = manager.create(OrderEntity, {
        userId: input.userId,
        status: input.status,
        totalMinor: input.totalMinor,
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          lineTotalMinor: item.lineTotalMinor,
        })),
      });

      const saved = await manager.save(OrderEntity, order);
      const payload: OrderPlacedPayload = {
        ...metadata,
        orderId: saved.id,
        userId: saved.userId,
        items: saved.items.map(({ productId, quantity }) => ({
          productId,
          quantity,
        })),
        amountMinor: saved.totalMinor,
      };
      await appendOutboxEvent(manager, EVENT_NAMES.ORDER_PLACED, payload);

      const response = this.toResponse(saved);
      await manager.query(
        `UPDATE order_idempotency
         SET order_id = $3, response = $4::jsonb
         WHERE user_id = $1 AND idempotency_key = $2`,
        [input.userId, idempotency.key, saved.id, JSON.stringify(response)],
      );

      return {
        created: true,
        requestHash: idempotency.requestHash,
        response,
      };
    });
  }

  async findIdempotency(
    userId: string,
    key: string,
  ): Promise<Pick<IdempotencyRecord, 'request_hash' | 'response'> | null> {
    const records: IdempotencyRecord[] = await this.dataSource.query(
      `SELECT request_hash, response
       FROM order_idempotency
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, key],
    );
    const record = records[0];
    if (!record || record.response == null) return null;

    return {
      request_hash: record.request_hash.trim(),
      response: this.decodeOrderResponse(record.response),
    };
  }

  private decodeOrderResponse(value: unknown): OrderResponse {
    const parsed =
      typeof value === 'string'
        ? (JSON.parse(value) as Omit<OrderResponse, 'createdAt'> & {
            createdAt: string;
          })
        : (value as Omit<OrderResponse, 'createdAt'> & {
            createdAt: string;
          });
    return { ...parsed, createdAt: new Date(parsed.createdAt) };
  }

  private toResponse(order: OrderEntity): OrderResponse {
    return {
      id: order.id,
      userId: order.userId,
      status: order.status,
      totalMinor: order.totalMinor,
      createdAt: order.createdAt,
      items: order.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineTotalMinor: item.lineTotalMinor,
      })),
    };
  }

  async findById(orderId: string): Promise<OrderEntity | null> {
    return this.dataSource.getRepository(OrderEntity).findOne({
      where: { id: orderId },
      relations: { items: true },
    });
  }

  // transition order to a new status
  async transition(
    orderId: string,
    targetStatus: OrderStatus,
    eventId: string,
    eventName: string,
    consumerName: string,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          eventId,
          eventName,
          consumerName,
        ))
      ) {
        return false;
      }
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' }, // `pessimistic_write` lock ensures that no other transaction can modify the row until the current transaction is complete
      });

      if (!current) {
        throw new NotFoundException(`Order ${orderId} was not found`);
      }

      const aggregate = new Order(current.status);
      if (current.status === targetStatus) {
        return false;
      }

      aggregate.transitionTo(targetStatus);
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        {
          status: aggregate.status,
          version: current.version + 1,
          paymentProcessingUntil: null,
          paymentClaimToken: null,
          paymentClaimEventId: null,
        },
      );

      // Check if the update was successful
      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }

      return true;
    });
  }

  async expireIfAwaitingPayment(
    orderId: string,
  ): Promise<OrderExpiredPayload | null> {
    return this.dataSource.transaction(async (manager) => {
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!current) return null;
      if (current.status === OrderStatus.EXPIRED) {
        return this.expiredEvent(manager, current);
      }
      if (current.status !== OrderStatus.AWAITING_PAYMENT) return null;

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.EXPIRED);
      const expiredAt = new Date();
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        {
          status: aggregate.status,
          version: current.version + 1,
          paymentProcessingUntil: null,
          paymentClaimToken: null,
          paymentClaimEventId: null,
          expiredAt,
        },
      );

      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }

      const expiredOrder = Object.assign(new OrderEntity(), current, {
        status: OrderStatus.EXPIRED,
        expiredAt,
      });
      return this.expiredEvent(manager, expiredOrder);
    });
  }

  async claimPayment(
    orderId: string,
    paymentEventId: string,
  ): Promise<PaymentClaimResult> {
    return this.dataSource.transaction(async (manager) => {
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!current)
        throw new NotFoundException(`Order ${orderId} was not found`);
      if (current.status === OrderStatus.PAYMENT_PROCESSING) {
        const active =
          current.paymentProcessingUntil !== null &&
          current.paymentProcessingUntil.getTime() > Date.now();
        if (
          active &&
          current.paymentClaimToken &&
          current.paymentClaimEventId === paymentEventId
        ) {
          // Only the request that owns the active claim may retry with its
          // token. A different payment request has to be rejected.
          return { claimed: true, claimToken: current.paymentClaimToken };
        }
        return { claimed: false, claimToken: null };
      }
      if (current.status !== OrderStatus.AWAITING_PAYMENT) {
        return { claimed: false, claimToken: null };
      }

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.PAYMENT_PROCESSING);
      const processingUntil = new Date(
        Date.now() + PAYMENT_PROCESSING_TIMEOUT_MS,
      );
      const claimToken = randomUUID();
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        {
          status: aggregate.status,
          version: current.version + 1,
          paymentProcessingUntil: processingUntil,
          paymentClaimToken: claimToken,
          paymentClaimEventId: paymentEventId,
        },
      );
      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }

      await appendOutboxEvent(manager, EVENT_NAMES.ORDER_PAYMENT_CLAIMED, {
        eventId: `payment-claimed:${orderId}:${current.version + 1}`,
        occurredAt: new Date().toISOString(),
        orderId,
        processingUntil: processingUntil.toISOString(),
      });
      return { claimed: true, claimToken };
    });
  }

  // Completes the payment transition inside the caller's transaction. The
  // wallet debit and this update commit together, so an expired, cancelled or
  // reclaimed order can never be charged successfully.
  async confirmPaid(
    manager: EntityManager,
    orderId: string,
    claimToken: string,
  ): Promise<boolean> {
    const current = await manager.findOne(OrderEntity, {
      where: { id: orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!current) {
      throw new NotFoundException(`Order ${orderId} was not found`);
    }
    if (
      current.status === OrderStatus.PAID ||
      current.status === OrderStatus.SHIPPED
    ) {
      return true;
    }
    if (
      current.status !== OrderStatus.PAYMENT_PROCESSING ||
      current.paymentClaimToken !== claimToken ||
      current.paymentProcessingUntil === null ||
      current.paymentProcessingUntil.getTime() <= Date.now()
    ) {
      return false;
    }

    const aggregate = new Order(current.status);
    aggregate.transitionTo(OrderStatus.PAID);
    const result = await manager.update(
      OrderEntity,
      {
        id: orderId,
        status: current.status,
        version: current.version,
        paymentClaimToken: claimToken,
      },
      {
        status: aggregate.status,
        version: current.version + 1,
        paymentProcessingUntil: null,
        paymentClaimToken: null,
        paymentClaimEventId: null,
      },
    );
    if (result.affected !== 1) {
      throw new Error(`Concurrent state change detected for order ${orderId}`);
    }

    return true;
  }

  async failPayment(
    orderId: string,
    eventId: string,
    occurredAt: string,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          eventId,
          EVENT_NAMES.PAYMENT_FAILED,
          'orders.payment-failed',
        ))
      ) {
        return false;
      }
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) {
        throw new NotFoundException(`Order ${orderId} was not found`);
      }
      if (
        current.status === OrderStatus.PAYMENT_PROCESSING ||
        current.status === OrderStatus.AWAITING_PAYMENT
      ) {
        const aggregate = new Order(current.status);
        aggregate.transitionTo(OrderStatus.FAILED);
        const result = await manager.update(
          OrderEntity,
          { id: orderId, status: current.status, version: current.version },
          {
            status: aggregate.status,
            version: current.version + 1,
            paymentProcessingUntil: null,
            paymentClaimToken: null,
            paymentClaimEventId: null,
          },
        );
        if (result.affected !== 1) {
          throw new Error(
            `Concurrent state change detected for order ${orderId}`,
          );
        }
      } else if (current.status !== OrderStatus.FAILED) {
        return false;
      }

      await appendOutboxEvent(manager, EVENT_NAMES.ORDER_CANCELLED, {
        eventId: `${eventId}:order.cancelled`,
        occurredAt,
        orderId,
      });
      return true;
    });
  }

  async recoverStalePayment(
    orderId: string,
  ): Promise<OrderExpiredPayload | null> {
    return this.dataSource.transaction(async (manager) => {
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) return null;
      if (current.status === OrderStatus.EXPIRED) {
        return this.expiredEvent(manager, current);
      }
      if (
        current.status !== OrderStatus.PAYMENT_PROCESSING ||
        !current.paymentProcessingUntil ||
        current.paymentProcessingUntil.getTime() > Date.now()
      ) {
        return null;
      }

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.EXPIRED);
      const expiredAt = new Date();
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        {
          status: aggregate.status,
          version: current.version + 1,
          paymentProcessingUntil: null,
          paymentClaimToken: null,
          paymentClaimEventId: null,
          expiredAt,
        },
      );
      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }

      return this.expiredEvent(
        manager,
        Object.assign(new OrderEntity(), current, {
          status: OrderStatus.EXPIRED,
          expiredAt,
        }),
      );
    });
  }

  async markPaid(orderId: string, eventId?: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      if (eventId) {
        const claimed = await this.idempotency.claim(
          manager,
          eventId,
          EVENT_NAMES.PAYMENT_COMPLETED,
          'orders.payment-completed',
        );
        if (!claimed) return true;
      }
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!current) {
        throw new NotFoundException(`Order ${orderId} was not found`);
      }
      if (
        current.status === OrderStatus.PAID ||
        current.status === OrderStatus.SHIPPED
      ) {
        return true;
      }
      if (
        current.status !== OrderStatus.AWAITING_PAYMENT &&
        current.status !== OrderStatus.PAYMENT_PROCESSING
      ) {
        if (eventId) {
          throw new ConflictException(
            `Order ${orderId} can no longer be marked as paid`,
          );
        }
        return false;
      }

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.PAID);
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        {
          status: aggregate.status,
          version: current.version + 1,
          paymentProcessingUntil: null,
          paymentClaimToken: null,
          paymentClaimEventId: null,
        },
      );
      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }

      return true;
    });
  }

  async markShipped(orderId: string, eventId: string): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          eventId,
          EVENT_NAMES.SHIPMENT_DISPATCHED,
          'orders.shipment-dispatched',
        ))
      ) {
        return;
      }
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!current) {
        throw new NotFoundException(`Order ${orderId} was not found`);
      }
      if (current.status === OrderStatus.SHIPPED) return;

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.SHIPPED);
      const result = await manager.update(
        OrderEntity,
        { id: orderId, status: current.status, version: current.version },
        { status: aggregate.status, version: current.version + 1 },
      );
      if (result.affected !== 1) {
        throw new Error(
          `Concurrent state change detected for order ${orderId}`,
        );
      }
    });
  }

  private async expiredEvent(
    manager: EntityManager,
    order: OrderEntity,
  ): Promise<OrderExpiredPayload | null> {
    if (!order.expiredAt) return null;
    const payload: OrderExpiredPayload = {
      eventId: `order-expired:${order.id}`,
      occurredAt: order.expiredAt.toISOString(),
      orderId: order.id,
    };
    await appendOutboxEvent(manager, EVENT_NAMES.ORDER_EXPIRED, payload);
    return payload;
  }
}
