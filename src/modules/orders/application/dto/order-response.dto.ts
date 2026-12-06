import { ApiProperty } from '@nestjs/swagger';
import { OrderStatus } from '../../domain/order.js';

export class OrderResponseItemDto {
  @ApiProperty({
    description: 'UUID of the ordered product.',
    format: 'uuid',
    example: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
  })
  productId!: string;

  @ApiProperty({
    description: 'Number of units ordered.',
    minimum: 1,
    example: 2,
  })
  quantity!: number;

  @ApiProperty({
    description:
      'Unit price captured at order creation, in the smallest currency unit.',
    minimum: 0,
    example: 1250,
  })
  unitPriceMinor!: number;

  @ApiProperty({
    description: 'Line total in the smallest currency unit.',
    minimum: 0,
    example: 2500,
  })
  lineTotalMinor!: number;
}

export class OrderResponseDto {
  @ApiProperty({
    description: 'Order identifier.',
    format: 'uuid',
    example: 'd0d0a482-2262-4c12-92b5-956060e56b79',
  })
  id!: string;

  @ApiProperty({
    description: 'Identifier of the user who placed the order.',
    example: 'user-123',
  })
  userId!: string;

  @ApiProperty({
    description: 'Order status when the order was created.',
    enum: OrderStatus,
    example: OrderStatus.PENDING,
  })
  status!: OrderStatus;

  @ApiProperty({
    description: 'Order total in the smallest currency unit.',
    minimum: 0,
    example: 2500,
  })
  totalMinor!: number;

  @ApiProperty({
    description: 'Timestamp when the order was created.',
    format: 'date-time',
    example: '2026-12-06T12:00:00.000Z',
  })
  createdAt!: Date;

  @ApiProperty({
    description: 'Items and captured prices in the order.',
    type: () => [OrderResponseItemDto],
  })
  items!: OrderResponseItemDto[];
}
