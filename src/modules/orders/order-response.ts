import type { OrderStatus } from './domain/order.js';

export interface OrderResponseItem {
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
  items: OrderResponseItem[];
}
