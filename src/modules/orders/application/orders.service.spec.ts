import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { OrdersRepository } from '../infrastructure/orders.repository.js';
import { PRODUCT_PRICING_PORT } from './ports/product-pricing.port.js';
import { OrdersService } from './orders.service.js';
import { OrderStatus } from '../domain/order.js';

describe('OrdersService', () => {
  it('stores the order before publishing order.placed with its calculated total', async () => {
    const order = {
      id: 'order-1',
      userId: 'user-1',
      status: OrderStatus.PENDING,
      totalMinor: 2500,
      createdAt: new Date('2026-12-06T12:00:00.000Z'),
      items: [
        {
          productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
          quantity: 2,
          unitPriceMinor: 1250,
          lineTotalMinor: 2500,
        },
      ],
    };
    const orderRepository = {
      create: vi
        .fn()
        .mockImplementation(
          (
            _input: unknown,
            _metadata: unknown,
            idempotency: { requestHash: string },
          ) =>
            Promise.resolve({
              created: true,
              requestHash: idempotency.requestHash,
              response: order,
            }),
        ),
      findIdempotency: vi.fn().mockResolvedValue(null),
      findById: vi.fn().mockResolvedValue(order),
    };
    const eventBus = {
      emit: vi.fn().mockResolvedValue(undefined),
    };
    const pricing = {
      getUnitPrices: vi
        .fn()
        .mockResolvedValue(
          new Map([['8e3f151d-5484-4eb9-b5a3-4f82bb50dc01', 1250]]),
        ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: OrdersRepository, useValue: orderRepository },
        { provide: EventBusService, useValue: eventBus },
        { provide: PRODUCT_PRICING_PORT, useValue: pricing },
      ],
    }).compile();

    try {
      const service = moduleRef.get(OrdersService);
      const response = await service.createOrder(
        {
          userId: 'user-1',
          items: [
            {
              productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
              quantity: 2,
            },
          ],
        },
        'idempotency-key-1',
      );

      expect(orderRepository.create).toHaveBeenCalledOnce();
      expect(orderRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          status: OrderStatus.PENDING,
          totalMinor: 2500,
          items: [
            {
              productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
              quantity: 2,
              unitPriceMinor: 1250,
              lineTotalMinor: 2500,
            },
          ],
        }),
        expect.objectContaining({
          eventId: expect.any(String),
          occurredAt: expect.any(String),
        }),
        {
          key: 'idempotency-key-1',
          requestHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        },
      );
      expect(pricing.getUnitPrices).toHaveBeenCalledWith([
        '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
      ]);
      expect(eventBus.emit).not.toHaveBeenCalled();
      expect(response.totalMinor).toBe(2500);
    } finally {
      await moduleRef.close();
    }
  });

  it('rejects totals outside the supported database range before persistence', async () => {
    const orderRepository = {
      create: vi.fn(),
      findIdempotency: vi.fn().mockResolvedValue(null),
    };
    const eventBus = { emit: vi.fn() };
    const pricing = {
      getUnitPrices: vi
        .fn()
        .mockResolvedValue(
          new Map([['8e3f151d-5484-4eb9-b5a3-4f82bb50dc01', 2_147_483_647]]),
        ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: OrdersRepository, useValue: orderRepository },
        { provide: EventBusService, useValue: eventBus },
        { provide: PRODUCT_PRICING_PORT, useValue: pricing },
      ],
    }).compile();

    try {
      const service = moduleRef.get(OrdersService);

      await expect(
        service.createOrder(
          {
            userId: 'user-1',
            items: [
              {
                productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
                quantity: 2,
              },
            ],
          },
          'idempotency-key-2',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(orderRepository.create).not.toHaveBeenCalled();
      expect(eventBus.emit).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });
});
