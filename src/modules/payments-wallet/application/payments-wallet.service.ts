import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import { EventBusService } from '../../../shared/events/event-bus.service.js';
import type { OrderPaymentDetailsResponse } from '../../../shared/events/event-payloads.js';
import { OrderStatus } from '../../../shared/contracts/order-status.js';
import { PaymentStatus } from '../domain/payment-status.js';
import { WalletPaymentsRepository } from '../infrastructure/wallet-payments.repository.js';
import type { PaymentEntity } from '../infrastructure/payment.entity.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647;

export interface PayOrderInput {
  orderId: string;
  eventId: string;
  userId: string;
}

export interface PaymentResponse {
  id: string;
  eventId: string;
  orderId: string;
  userId: string;
  amountMinor: number;
  status: PaymentStatus;
  failureReason: string | null;
  createdAt: Date;
}

@Injectable()
export class PaymentsWalletService {
  constructor(
    private readonly repository: WalletPaymentsRepository,
    private readonly eventBus: EventBusService,
  ) {}

  async fundWallet(
    userId: string,
    eventId: string,
    amountMinor: number,
  ): Promise<{ userId: string; balanceMinor: number; duplicate: boolean }> {
    if (
      !userId.trim() ||
      !eventId.trim() ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor < 1 ||
      amountMinor > MAX_POSTGRES_INTEGER
    ) {
      throw new BadRequestException('Invalid wallet funding request');
    }

    const result = await this.repository.fundWallet(
      userId,
      eventId,
      amountMinor,
    );
    return { userId, ...result };
  }

  async payOrder(input: PayOrderInput): Promise<PaymentResponse> {
    if (
      !input.eventId.trim() ||
      !input.orderId.trim() ||
      !input.userId.trim()
    ) {
      throw new BadRequestException('Invalid payment request');
    }

    const previousPayment = await this.repository.findPaymentByEventId(
      input.eventId,
    );
    if (previousPayment) {
      if (
        previousPayment.orderId !== input.orderId ||
        previousPayment.userId !== input.userId
      ) {
        throw new ConflictException(
          'eventId was already used for a different payment request',
        );
      }

      await this.confirmAndPublish(previousPayment);
      return this.toResponse(previousPayment);
    }

    const requestId = randomUUID();
    const order: OrderPaymentDetailsResponse = await this.eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_DETAILS_REQUESTED,
      {
        eventId: requestId,
        occurredAt: new Date().toISOString(),
        requestId,
        orderId: input.orderId,
      },
    );

    if (order.requestId !== requestId || order.orderId !== input.orderId) {
      throw new Error('Orders returned mismatched payment details');
    }
    if (order.userId !== input.userId) {
      throw new ForbiddenException('Order does not belong to this user');
    }
    if (
      !Number.isSafeInteger(order.amountMinor) ||
      order.amountMinor < 0 ||
      order.amountMinor > MAX_POSTGRES_INTEGER
    ) {
      throw new Error('Orders returned an invalid payment amount');
    }

    const claimRequestId = randomUUID();
    const claim = await this.eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_CLAIM_REQUESTED,
      {
        eventId: claimRequestId,
        requestId: claimRequestId,
        occurredAt: new Date().toISOString(),
        orderId: input.orderId,
        paymentEventId: input.eventId,
      },
    );
    if (
      claim.requestId !== claimRequestId ||
      !claim.claimed ||
      !claim.claimToken
    ) {
      throw new ConflictException(
        `Order ${input.orderId} is no longer available for payment`,
      );
    }

    const payment = await this.repository.chargeWallet({
      eventId: input.eventId,
      orderId: order.orderId,
      userId: order.userId,
      amountMinor: order.amountMinor,
      claimToken: claim.claimToken,
    });

    await this.confirmAndPublish(payment);
    return this.toResponse(payment);
  }

  async refundOrder(
    orderId: string,
    requiredStatus: OrderStatus.CANCELLED | OrderStatus.EXPIRED,
  ): Promise<void> {
    const requestId = randomUUID();
    const order: OrderPaymentDetailsResponse = await this.eventBus.request(
      EVENT_NAMES.ORDER_PAYMENT_DETAILS_REQUESTED,
      {
        eventId: requestId,
        occurredAt: new Date().toISOString(),
        requestId,
        orderId,
      },
    );
    if (order.requestId !== requestId || order.orderId !== orderId) {
      throw new Error('Orders returned mismatched refund details');
    }
    if (order.status !== requiredStatus) return;

    await this.repository.refundOrder(orderId);
  }

  private async confirmAndPublish(payment: PaymentEntity): Promise<void> {
    if (payment.status === PaymentStatus.COMPLETED) {
      const requestId = randomUUID();
      const confirmation = await this.eventBus.request(
        EVENT_NAMES.ORDER_PAYMENT_CONFIRMED,
        {
          eventId: requestId,
          requestId,
          occurredAt: new Date().toISOString(),
          orderId: payment.orderId,
        },
      );
      if (confirmation.requestId !== requestId || !confirmation.eligible) {
        // The debit transaction already fences the claim, so this only
        // compensates legacy or externally published payment results. The
        // refund is committed before the caller receives a failure.
        await this.repository.refundOrder(payment.orderId);
        throw new ConflictException(
          `Order ${payment.orderId} is no longer available for payment`,
        );
      }
    }

    await this.publishPaymentResult(payment);
  }

  private async publishPaymentResult(payment: PaymentEntity): Promise<void> {
    const metadata = {
      eventId: payment.eventId,
      occurredAt: payment.createdAt.toISOString(),
      orderId: payment.orderId,
      userId: payment.userId,
      amountMinor: payment.amountMinor,
    };

    if (payment.status === PaymentStatus.COMPLETED) {
      await this.eventBus.emit(EVENT_NAMES.PAYMENT_COMPLETED, metadata);
      return;
    }

    if (payment.status === PaymentStatus.FAILED) {
      await this.eventBus.emit(EVENT_NAMES.PAYMENT_FAILED, {
        ...metadata,
        reason: payment.failureReason ?? 'payment_failed',
      });
      return;
    }

    throw new ConflictException('A refunded payment cannot be replayed');
  }

  private toResponse(payment: PaymentEntity): PaymentResponse {
    return {
      id: payment.id,
      eventId: payment.eventId,
      orderId: payment.orderId,
      userId: payment.userId,
      amountMinor: payment.amountMinor,
      status: payment.status,
      failureReason: payment.failureReason,
      createdAt: payment.createdAt,
    };
  }
}
