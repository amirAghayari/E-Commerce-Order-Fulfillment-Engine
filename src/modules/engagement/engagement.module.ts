import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsModule } from '../../shared/events/events.module.js';
import { EngagementService } from './application/engagement.service.js';
import { EngagementNotificationEntity } from './infrastructure/engagement-notification.entity.js';
import { LoyaltyPointEntity } from './infrastructure/loyalty-point.entity.js';
import { EngagementListener } from './listeners/engagement.listener.js';
import { EngagementRepository } from './infrastructure/engagement.repository.js';
import { IdempotencyModule } from '../../shared/idempotency/idempotency.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LoyaltyPointEntity,
      EngagementNotificationEntity,
    ]),
    EventsModule,
    IdempotencyModule,
  ],
  providers: [EngagementService, EngagementListener, EngagementRepository],
})
export class EngagementModule {}
