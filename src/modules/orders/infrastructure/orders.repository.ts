import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Order, OrderStatus } from '../domain/order.js';
import { OrderEntity } from './order.entity.js';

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

@Injectable()
export class OrdersRepository {
  constructor(private readonly dataSource: DataSource) {}

  create(input: ICreateOrderRecord): Promise<OrderEntity> {
    return this.dataSource.transaction(async (manager) => {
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

      return manager.save(OrderEntity, order);
    });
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
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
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
        { status: aggregate.status, version: current.version + 1 },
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

  async expireIfAwaitingPayment(orderId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const current = await manager.findOne(OrderEntity, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!current) return false;
      if (current.status === OrderStatus.EXPIRED) return true;
      if (current.status !== OrderStatus.AWAITING_PAYMENT) return false;

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.EXPIRED);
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

      return true;
    });
  }

  async markPaid(orderId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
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
      if (current.status !== OrderStatus.AWAITING_PAYMENT) return false;

      const aggregate = new Order(current.status);
      aggregate.transitionTo(OrderStatus.PAID);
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

      return true;
    });
  }

  async markShipped(orderId: string): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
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
}
