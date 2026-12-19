import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import type { CreateOrderDto } from './dto/create-order.dto.js';
import { OrderStatus } from '../domain/order.js';
import { OrdersRepository } from '../infrastructure/orders.repository.js';
import type { OrderEntity } from '../infrastructure/order.entity.js';
import type { OrderResponse } from '../order-response.js';
import { PRODUCT_PRICING_PORT } from './ports/product-pricing.port.js';
import type { ProductPricingPort } from './ports/product-pricing.port.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647; // Maximum value for a 32-bit signed integer, which is the maximum value for a PostgreSQL integer column

@Injectable()
export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly eventBus: EventBusService,
    @Inject(PRODUCT_PRICING_PORT)
    private readonly pricing: ProductPricingPort,
  ) {}

  async createOrder(
    input: CreateOrderDto,
    idempotencyKey?: string,
  ): Promise<OrderResponse> {
    const key = idempotencyKey?.trim();

    if (!key) {
      throw new BadRequestException('Idempotency key is required');
    }
    if (key.length > 255)
      throw new BadRequestException(
        'Idempotency key must be 255 characters or less',
      );

    const requestHash = this.hashCreateOrderRequest(input);
    const existing = await this.orders.findIdempotency(input.userId, key);
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw new ConflictException(
          'Idempotency-Key was already used with a different request',
        );
      }
      return existing.response as OrderResponse;
    }

    const unitPrices = await this.pricing.getUnitPrices(
      input.items.map(({ productId }) => productId),
    );
    const items = input.items.map((item) => {
      const unitPriceMinor = unitPrices.get(item.productId);
      if (unitPriceMinor === undefined) {
        throw new Error(`Catalog returned no price for ${item.productId}`);
      }

      const lineTotalMinor = item.quantity * unitPriceMinor;
      if (
        !Number.isSafeInteger(lineTotalMinor) ||
        lineTotalMinor > MAX_POSTGRES_INTEGER
      ) {
        throw new BadRequestException(
          'Order item total exceeds the supported amount',
        );
      }

      return {
        productId: item.productId,
        quantity: item.quantity,
        unitPriceMinor,
        lineTotalMinor,
      };
    });

    const totalMinor = items.reduce(
      (total, item) => total + item.lineTotalMinor,
      0,
    );
    if (
      !Number.isSafeInteger(totalMinor) ||
      totalMinor > MAX_POSTGRES_INTEGER
    ) {
      throw new BadRequestException('Order total exceeds the supported amount');
    }

    const placedEvent = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
    };
    const result = await this.orders.create(
      {
        userId: input.userId,
        status: OrderStatus.PENDING,
        totalMinor,
        items,
      },
      placedEvent,
      { key, requestHash },
    );
    if (!result.created && result.requestHash !== requestHash) {
      throw new ConflictException(
        'Idempotency-Key was already used with a different request',
      );
    }
    return result.response;
  }

  async getOrder(orderId: string): Promise<OrderResponse> {
    const order = await this.orders.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} was not found`);
    }
    return this.toResponse(order);
  }

  async handleInventoryReserved(
    event: { eventId: string; orderId: string },
  ): Promise<void> {
    await this.orders.transition(
      event.orderId,
      OrderStatus.AWAITING_PAYMENT,
      event.eventId,
      EVENT_NAMES.INVENTORY_RESERVED,
      'orders.inventory-reserved',
    );
  }

  async handleInventoryInsufficient(
    event: { eventId: string; orderId: string },
  ): Promise<void> {
    await this.orders.transition(
      event.orderId,
      OrderStatus.FAILED,
      event.eventId,
      EVENT_NAMES.INVENTORY_INSUFFICIENT,
      'orders.inventory-insufficient',
    );
  }

  async getPaymentDetails(orderId: string) {
    const order = await this.orders.findById(orderId);
    if (!order) {
      throw new NotFoundException(`Order ${orderId} was not found`);
    }

    return {
      orderId: order.id,
      userId: order.userId,
      amountMinor: order.totalMinor,
      status: order.status,
    };
  }

  async handlePaymentCompleted(
    orderId: string,
    eventId: string,
  ): Promise<void> {
    const paid = await this.orders.markPaid(orderId, eventId);
    if (!paid) {
      throw new ConflictException(
        `Order ${orderId} can no longer be marked as paid`,
      );
    }
  }

  claimPayment(orderId: string, paymentEventId: string) {
    return this.orders.claimPayment(orderId, paymentEventId);
  }

  confirmPaymentForShipment(orderId: string): Promise<boolean> {
    return this.orders.markPaid(orderId);
  }

  handleShipmentDispatched(
    orderId: string,
    eventId: string,
  ): Promise<void> {
    return this.orders.markShipped(orderId, eventId);
  }

  async handlePaymentFailed(
    orderId: string,
    eventId: string,
    occurredAt: string,
  ): Promise<void> {
    if (!(await this.orders.failPayment(orderId, eventId, occurredAt))) return;
    await this.eventBus.emit(EVENT_NAMES.ORDER_CANCELLED, {
      eventId: `${eventId}:order.cancelled`,
      occurredAt,
      orderId,
    });
  }

  expireIfAwaitingPayment(orderId: string) {
    return this.orders.expireIfAwaitingPayment(orderId);
  }

  recoverStalePayment(orderId: string) {
    return this.orders.recoverStalePayment(orderId);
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

  private hashCreateOrderRequest(input: CreateOrderDto): string {
    const normalized = {
      userId: input.userId,
      items: input.items
        .map(({ productId, quantity }) => ({ productId, quantity }))
        .sort(
          (left, right) =>
            (left.productId < right.productId
              ? -1
              : left.productId > right.productId
                ? 1
                : 0) || left.quantity - right.quantity,
        ),
    };
    return createHash('sha256')
      .update(JSON.stringify(normalized))
      .digest('hex');
  }
}
