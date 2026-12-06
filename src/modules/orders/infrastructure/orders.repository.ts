import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../domain/order.js';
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
}
