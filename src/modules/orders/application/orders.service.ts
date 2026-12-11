import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import type { CreateOrderDto } from './dto/create-order.dto.js';
import { OrderStatus } from '../domain/order.js';
import { OrdersRepository } from '../infrastructure/orders.repository.js';
import type { OrderEntity } from '../infrastructure/order.entity.js';
import { PRODUCT_PRICING_PORT } from './ports/product-pricing.port.js';
import type { ProductPricingPort } from './ports/product-pricing.port.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647; // Maximum value for a 32-bit signed integer, which is the maximum value for a PostgreSQL integer column

interface ICreateOrderItemData {
  productId: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface OrderResponse {
  id: string;
  userId: string;
  status: OrderStatus;
  totalMinor: number;
  createdAt: Date;
  items: ICreateOrderItemData[];
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly eventBus: EventBusService,
    @Inject(PRODUCT_PRICING_PORT)
    private readonly pricing: ProductPricingPort,
  ) {}

  async createOrder(input: CreateOrderDto): Promise<OrderResponse> {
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
    const order = await this.orders.create(
      {
        userId: input.userId,
        status: OrderStatus.PENDING,
        totalMinor,
        items,
      },
      placedEvent,
    );

    await this.eventBus.emit(EVENT_NAMES.ORDER_PLACED, {
      ...placedEvent,
      orderId: order.id,
      userId: order.userId,
      items: order.items.map(({ productId, quantity }) => ({
        productId,
        quantity,
      })),
      amountMinor: order.totalMinor,
    });

    const updatedOrder = await this.orders.findById(order.id);
    if (!updatedOrder) {
      throw new Error(`Created order ${order.id} could not be reloaded`);
    }

    return this.toResponse(updatedOrder);
  }

  async handleInventoryReserved(orderId: string): Promise<void> {
    await this.orders.transition(orderId, OrderStatus.AWAITING_PAYMENT);
  }

  async handleInventoryInsufficient(orderId: string): Promise<void> {
    await this.orders.transition(orderId, OrderStatus.FAILED);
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

  async handlePaymentCompleted(orderId: string): Promise<void> {
    await this.orders.markPaid(orderId);
  }

  claimPayment(orderId: string): Promise<boolean> {
    return this.orders.claimPayment(orderId);
  }

  confirmPaymentForShipment(orderId: string): Promise<boolean> {
    return this.orders.markPaid(orderId);
  }

  handleShipmentDispatched(orderId: string): Promise<void> {
    return this.orders.markShipped(orderId);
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
}
