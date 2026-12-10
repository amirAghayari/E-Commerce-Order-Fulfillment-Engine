import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EventsModule } from '../../shared/events/events.module.js';
import { ExpirationsService } from './application/expirations.service.js';
import { ORDER_EXPIRATIONS_QUEUE } from './expiration-queue.js';
import { ExpirationsListener } from './listeners/expirations.listener.js';
import { OrderExpirationProcessor } from './processors/order-expiration.processor.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: ORDER_EXPIRATIONS_QUEUE }),
    EventsModule,
  ],
  providers: [
    ExpirationsService,
    ExpirationsListener,
    OrderExpirationProcessor,
  ],
})
export class ExpirationsModule {}
