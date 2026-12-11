import { Injectable } from '@nestjs/common';
import type {
  OrderExpiredPayload,
  PaymentCompletedPayload,
  ShipmentDispatchedPayload,
} from '../../../shared/events/event-payloads.js';
import { EngagementRepository } from '../infrastructure/engagement.repository.js';

@Injectable()
export class EngagementService {
  constructor(private readonly engagement: EngagementRepository) {}

  handlePaymentCompleted(event: PaymentCompletedPayload): Promise<void> {
    return this.engagement.recordPaymentCompleted(event);
  }

  handleOrderExpired(event: OrderExpiredPayload): Promise<void> {
    return this.engagement.recordOrderExpired(event);
  }

  handleShipmentDispatched(event: ShipmentDispatchedPayload): Promise<void> {
    return this.engagement.recordShipmentDispatched(event);
  }
}
