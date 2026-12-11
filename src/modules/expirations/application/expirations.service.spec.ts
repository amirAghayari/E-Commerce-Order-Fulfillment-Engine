import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Job } from 'bullmq';
import {
  getPaymentRecoveryJobId,
  getOrderExpirationJobId,
  ORDER_EXPIRATIONS_QUEUE,
  type OrderExpirationJobData,
} from '../expiration-queue.js';
import { ExpirationsService } from './expirations.service.js';

describe('ExpirationsService', () => {
  const queue = {
    add: vi.fn().mockResolvedValue(undefined),
    getJob: vi.fn(),
  };
  let expirations: ExpirationsService;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ExpirationsService,
        { provide: getQueueToken(ORDER_EXPIRATIONS_QUEUE), useValue: queue },
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue(3000) },
        },
      ],
    }).compile();
    expirations = moduleRef.get(ExpirationsService);
  });

  it('schedules a delayed job with a stable order-specific id', async () => {
    await expirations.schedule('order-123');

    expect(queue.add).toHaveBeenCalledWith(
      'expire-order',
      { orderId: 'order-123' },
      expect.objectContaining({
        jobId: getOrderExpirationJobId('order-123'),
        delay: 3000,
      }),
    );
  });

  it('removes the pending expiration job when an order is paid or cancelled', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const job = {
      remove,
      getState: vi.fn(),
    } as unknown as Job<OrderExpirationJobData>;
    queue.getJob.mockImplementation((jobId: string) =>
      Promise.resolve(
        jobId === getOrderExpirationJobId('order-123') ? job : undefined,
      ),
    );

    await expirations.cancel('order-123');

    expect(queue.getJob).toHaveBeenCalledWith(
      getOrderExpirationJobId('order-123'),
    );
    expect(remove).toHaveBeenCalledOnce();
  });

  it('leaves an active job to its order-state guard', async () => {
    const getState = vi.fn().mockResolvedValue('active');
    const job = {
      remove: vi.fn().mockRejectedValue(new Error('job is active')),
      getState,
    } as unknown as Job<OrderExpirationJobData>;
    queue.getJob.mockImplementation((jobId: string) =>
      Promise.resolve(
        jobId === getPaymentRecoveryJobId('order-123') ? job : undefined,
      ),
    );

    await expect(expirations.cancel('order-123')).resolves.toBeUndefined();
    expect(getState).toHaveBeenCalledOnce();
  });
});
