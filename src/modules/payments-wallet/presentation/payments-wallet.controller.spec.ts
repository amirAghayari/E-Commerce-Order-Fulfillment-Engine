import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PaymentsWalletService } from '../application/payments-wallet.service.js';
import { PaymentsController } from './payments.controller.js';
import { DemoPaymentsGuard } from './demo-payments.guard.js';
import { WalletsController } from './wallets.controller.js';

describe('PaymentsWallet controllers', () => {
  let app: INestApplication;
  const originalNodeEnv = process.env.NODE_ENV;
  const fundWallet = vi.fn();
  const payOrder = vi.fn();

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    fundWallet.mockReset().mockResolvedValue({
      userId: 'user-1',
      balanceMinor: 5000,
      duplicate: false,
    });
    payOrder.mockReset().mockResolvedValue({
      id: 'payment-1',
      eventId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
      orderId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
      userId: 'user-1',
      amountMinor: 1000,
      status: 'COMPLETED',
      failureReason: null,
      createdAt: new Date('2026-12-08T12:00:00.000Z'),
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentsController, WalletsController],
      providers: [
        DemoPaymentsGuard,
        {
          provide: PaymentsWalletService,
          useValue: { fundWallet, payOrder },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('accepts test wallet funding requests with a positive minor-unit amount', async () => {
    await request(app.getHttpServer())
      .post('/wallets/user-1/fund')
      .send({
        eventId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        amountMinor: 5000,
      })
      .expect(201);

    expect(fundWallet).toHaveBeenCalledWith(
      'user-1',
      'c3e3a817-e782-4f69-8824-f457c1eb54ad',
      5000,
    );
  });

  it('rejects invalid payment input and client-provided amounts', async () => {
    await request(app.getHttpServer())
      .post('/payments')
      .send({
        eventId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        orderId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        userId: 'user-1',
        amountMinor: 1,
      })
      .expect(400);

    expect(payOrder).not.toHaveBeenCalled();
  });

  it('hides demo payment endpoints outside development and test modes', async () => {
    process.env.NODE_ENV = 'production';

    await request(app.getHttpServer())
      .post('/wallets/user-1/fund')
      .send({
        eventId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        amountMinor: 5000,
      })
      .expect(404);
    await request(app.getHttpServer())
      .post('/payments')
      .send({
        eventId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        orderId: 'c3e3a817-e782-4f69-8824-f457c1eb54ad',
        userId: 'user-1',
      })
      .expect(404);
  });
});
