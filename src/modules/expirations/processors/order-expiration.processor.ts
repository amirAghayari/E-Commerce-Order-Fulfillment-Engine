import { randomUUID } from 'node:crypto';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import {
  EXPIRE_ORDER_JOB,
  ORDER_EXPIRATIONS_QUEUE,
  type OrderExpirationJobData,
} from '../expiration-queue.js';

@Processor(ORDER_EXPIRATIONS_QUEUE) // Registers this class as a processor for the order expirations queue
// worker host is a base class that provides the necessary functionality to process jobs from a BullMQ queue
export class OrderExpirationProcessor extends WorkerHost {
  constructor(private readonly eventBus: EventBusService) {
    super();
  }

  async process(job: Job<OrderExpirationJobData>): Promise<void> {
    if (job.name !== EXPIRE_ORDER_JOB) {
      throw new Error(`Unsupported order expiration job: ${job.name}`);
    }

    await this.expireOrder(job.data.orderId);
  }

  // Handles the expiration of an order by emitting events to the event bus
  async expireOrder(orderId: string): Promise<void> {
    const requestId = randomUUID();
    const result = await this.eventBus.request(
      EVENT_NAMES.ORDER_EXPIRATION_REQUESTED,
      {
        eventId: requestId,
        requestId,
        occurredAt: new Date().toISOString(),
        orderId,
      },
    );
    if (!result.expired) return;

    await this.eventBus.emit(EVENT_NAMES.ORDER_EXPIRED, {
      eventId: `order-expired:${orderId}`,
      occurredAt: new Date().toISOString(),
      orderId,
    });
  }
}
