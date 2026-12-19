import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../../shared/idempotency/idempotency.service.js';
import { EngagementNotificationEntity } from './engagement-notification.entity.js';
import { LoyaltyPointEntity } from './loyalty-point.entity.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  PaymentCompletedPayload,
  PaymentRefundedPayload,
  OrderExpiredPayload,
  ShipmentDispatchedPayload,
} from '../../../shared/events/event-payloads.js';

@Injectable()
export class EngagementRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly idempotency: IdempotencyService,
  ) {}

  recordPaymentCompleted(event: PaymentCompletedPayload): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          event.eventId,
          EVENT_NAMES.PAYMENT_COMPLETED,
          'engagement.payment-completed',
        ))
      ) {
        return;
      }
      await manager
        .getRepository(LoyaltyPointEntity)
        .createQueryBuilder()
        .insert()
        .values({ orderId: event.orderId, userId: event.userId, points: 1 })
        .orIgnore()
        .execute();
      await this.recordNotification(
        manager,
        event.eventId,
        EVENT_NAMES.PAYMENT_COMPLETED,
        event.orderId,
        event.userId,
        'Payment received. One loyalty point was awarded.',
        event.occurredAt,
      );
    });
  }

  recordPaymentRefunded(event: PaymentRefundedPayload): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          event.eventId,
          EVENT_NAMES.PAYMENT_REFUNDED,
          'engagement.payment-refunded',
        ))
      ) {
        return;
      }
      await manager.delete(LoyaltyPointEntity, { orderId: event.orderId });
      await this.recordNotification(
        manager,
        event.eventId,
        EVENT_NAMES.PAYMENT_REFUNDED,
        event.orderId,
        event.userId,
        'Payment refunded. The loyalty point was reversed.',
        event.occurredAt,
      );
    });
  }

  recordOrderExpired(event: OrderExpiredPayload): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          event.eventId,
          EVENT_NAMES.ORDER_EXPIRED,
          'engagement.order-expired',
        ))
      ) {
        return;
      }
      await this.recordNotification(
        manager,
        event.eventId,
        EVENT_NAMES.ORDER_EXPIRED,
        event.orderId,
        null,
        'Your unpaid order has expired.',
        event.occurredAt,
      );
    });
  }

  recordShipmentDispatched(event: ShipmentDispatchedPayload): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      if (
        !(await this.idempotency.claim(
          manager,
          event.eventId,
          EVENT_NAMES.SHIPMENT_DISPATCHED,
          'engagement.shipment-dispatched',
        ))
      ) {
        return;
      }
      await this.recordNotification(
        manager,
        event.eventId,
        EVENT_NAMES.SHIPMENT_DISPATCHED,
        event.orderId,
        null,
        `Your order has shipped. Tracking code: ${event.trackingCode}`,
        event.occurredAt,
      );
    });
  }

  private async recordNotification(
    manager: EntityManager,
    eventId: string,
    eventType: string,
    orderId: string,
    userId: string | null,
    message: string,
    occurredAt: string,
  ): Promise<void> {
    await manager
      .getRepository(EngagementNotificationEntity)
      .createQueryBuilder()
      .insert()
      .values({
        eventId,
        eventType,
        orderId,
        userId,
        message,
        occurredAt: new Date(occurredAt),
      })
      .orIgnore()
      .execute();
  }
}
