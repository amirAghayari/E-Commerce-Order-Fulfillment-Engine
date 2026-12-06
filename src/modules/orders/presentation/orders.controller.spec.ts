import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { OrdersService } from '../application/orders.service.js';
import { OrderStatus } from '../domain/order.js';
import { OrdersController } from './orders.controller.js';

describe('OrdersController', () => {
  let app: INestApplication;
  const createOrder = vi.fn();

  beforeEach(async () => {
    createOrder.mockReset();
    createOrder.mockResolvedValue({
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
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        {
          provide: OrdersService,
          useValue: { createOrder },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates an order through POST /orders', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .send({
        userId: 'user-1',
        items: [
          {
            productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
            quantity: 2,
          },
        ],
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe(OrderStatus.PENDING);
        expect(body.totalMinor).toBe(2500);
      });

    expect(createOrder).toHaveBeenCalledOnce();
  });

  it('rejects invalid item lists before invoking the service', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .send({ userId: 'user-1', items: [] })
      .expect(400);

    expect(createOrder).not.toHaveBeenCalled();
  });

  it('rejects a client-supplied unit price', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .send({
        userId: 'user-1',
        items: [
          {
            productId: '8e3f151d-5484-4eb9-b5a3-4f82bb50dc01',
            quantity: 2,
            unitPriceMinor: 1,
          },
        ],
      })
      .expect(400);

    expect(createOrder).not.toHaveBeenCalled();
  });
});
