import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  EXPIRE_ORDER_JOB,
  getOrderExpirationJobId,
  ORDER_EXPIRATIONS_QUEUE,
  type OrderExpirationJobData,
} from '../expiration-queue.js';

const DEFAULT_ORDER_EXPIRATION_MS = 15 * 60 * 1000;

@Injectable()
export class ExpirationsService {
  private readonly delayMs: number;

  constructor(
    @InjectQueue(ORDER_EXPIRATIONS_QUEUE) // Injects the BullMQ queue for order expirations
    private readonly queue: Queue<OrderExpirationJobData>,
    config: ConfigService,
  ) {
    this.delayMs = Number(
      config.get('ORDER_EXPIRATION_MS', DEFAULT_ORDER_EXPIRATION_MS),
    );
    if (!Number.isSafeInteger(this.delayMs) || this.delayMs <= 0) {
      throw new Error('ORDER_EXPIRATION_MS must be a positive integer');
    }
  }

  // Schedules a job to expire an order after a specified delay
  async schedule(orderId: string): Promise<void> {
    await this.queue.add(
      EXPIRE_ORDER_JOB,
      { orderId },
      {
        jobId: getOrderExpirationJobId(orderId),
        delay: this.delayMs,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
  }

  // Cancels the expiration job for a specific order
  async cancel(orderId: string): Promise<void> {
    const job = await this.queue.getJob(getOrderExpirationJobId(orderId));
    if (!job) return;

    try {
      await job.remove();
    } catch (error) {
      if ((await job.getState()) === 'active') return;
      throw error;
    }
  }
}
