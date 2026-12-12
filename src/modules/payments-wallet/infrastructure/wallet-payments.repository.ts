import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { PaymentStatus } from '../domain/payment-status.js';
import { WalletTransactionType } from '../domain/wallet-transaction-type.js';
import { PaymentEntity } from './payment.entity.js';
import { WalletEntity } from './wallet.entity.js';
import { WalletTransactionEntity } from './wallet-transaction.entity.js';
import { EVENT_NAMES } from '../../../shared/events/event-names.js';
import type {
  PaymentCompletedPayload,
  PaymentFailedPayload,
  PaymentRefundedPayload,
} from '../../../shared/events/event-payloads.js';
import { appendOutboxEvent } from '../../../shared/events/outbox-event.store.js';
import {
  PAYMENT_CLAIM_PORT,
  type PaymentClaimPort,
} from '../../orders/application/ports/payment-claim.port.js';

const MAX_POSTGRES_INTEGER = 2_147_483_647;

export interface PaymentCommand {
  eventId: string;
  orderId: string;
  userId: string;
  amountMinor: number;
  claimToken: string;
}

@Injectable()
export class WalletPaymentsRepository {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(PAYMENT_CLAIM_PORT)
    private readonly paymentClaims: PaymentClaimPort,
  ) {}

  // Credits a user's wallet idempotently using a database transaction.
  async fundWallet(
    userId: string,
    eventId: string,
    amountMinor: number,
  ): Promise<{ balanceMinor: number; duplicate: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, `wallet-fund-event:${eventId}`); // Locking the wallet fund event to prevent concurrent modifications
      await manager.query(
        'INSERT INTO wallets (user_id, balance_minor, version) VALUES ($1, 0, 1) ON CONFLICT (user_id) DO NOTHING',
        [userId],
      );

      const wallet = await manager.findOne(WalletEntity, {
        where: { userId },
        lock: { mode: 'pessimistic_write' }, // Locking the wallet row to prevent concurrent modifications
      });
      if (!wallet) {
        throw new Error(`Wallet for ${userId} could not be created`);
      }

      // Creating a unique ledger event ID for the wallet funding operation to ensure idempotency and prevent duplicate funding requests
      const ledgerEventId = `wallet-fund:${eventId}`;
      // Checking if a previous transaction with the same eventId exists to prevent duplicate funding
      const previous = await manager.findOne(WalletTransactionEntity, {
        where: { eventId: ledgerEventId },
      });
      if (previous) {
        if (
          previous.userId !== userId ||
          previous.amountMinor !== amountMinor ||
          previous.type !== WalletTransactionType.CREDIT
        ) {
          throw new ConflictException(
            'eventId was already used for a different wallet funding request',
          );
        }

        return { balanceMinor: previous.balanceAfterMinor, duplicate: true };
      }

      if (wallet.balanceMinor > MAX_POSTGRES_INTEGER - amountMinor) {
        throw new ConflictException('Wallet balance limit would be exceeded');
      }

      const balanceMinor = wallet.balanceMinor + amountMinor;
      await manager.update(
        WalletEntity,
        { userId },
        { balanceMinor, version: wallet.version + 1 },
      );
      await manager.save(
        WalletTransactionEntity,
        manager.create(WalletTransactionEntity, {
          userId,
          eventId: ledgerEventId,
          type: WalletTransactionType.CREDIT,
          amountMinor,
          balanceAfterMinor: balanceMinor,
          orderId: null,
        }),
      );

      return { balanceMinor, duplicate: false };
    });
  }

  // Processes a payment using transaction and locking to prevent duplicate charges.
  async chargeWallet(command: PaymentCommand): Promise<PaymentEntity> {
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, `payment-order:${command.orderId}`);
      await this.lock(manager, `payment-event:${command.eventId}`);

      const existing = await manager.findOne(PaymentEntity, {
        where: { eventId: command.eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (existing) {
        this.assertSamePayment(existing, command);
        return existing;
      }

      const previousForOrder = await manager.findOne(PaymentEntity, {
        where: { orderId: command.orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (previousForOrder) {
        if (previousForOrder.eventId === command.eventId) {
          this.assertSamePayment(previousForOrder, command);
          return previousForOrder;
        }

        throw new ConflictException(
          `Order ${command.orderId} already has a payment attempt`,
        );
      }

      const wallet = await manager.findOne(WalletEntity, {
        where: { userId: command.userId },
        lock: { mode: 'pessimistic_write' },
      });

      const completed =
        command.amountMinor === 0 ||
        (wallet !== null && wallet.balanceMinor >= command.amountMinor);
      let balanceAfterMinor: number | null = wallet?.balanceMinor ?? null;

      if (completed) {
        // Fence the debit against the claim that authorized it. The order
        // transition to PAID commits in this same transaction, so a stale
        // claim, an expired order or a cancelled order can never be charged.
        const confirmed = await this.paymentClaims.confirmPaid(
          manager,
          command.orderId,
          command.claimToken,
        );
        if (!confirmed) {
          throw new ConflictException(
            `Order ${command.orderId} is no longer available for payment`,
          );
        }

        if (command.amountMinor > 0 && wallet) {
          balanceAfterMinor = wallet.balanceMinor - command.amountMinor;
          const updated = await manager.update(
            WalletEntity,
            {
              userId: command.userId,
              balanceMinor: wallet.balanceMinor,
              version: wallet.version,
            },
            {
              balanceMinor: balanceAfterMinor,
              version: wallet.version + 1,
            },
          );
          if (updated.affected !== 1) {
            throw new Error(`Concurrent wallet update for ${command.userId}`);
          }

          await manager.save(
            WalletTransactionEntity,
            manager.create(WalletTransactionEntity, {
              userId: command.userId,
              eventId: `payment-debit:${command.eventId}`,
              type: WalletTransactionType.DEBIT,
              amountMinor: command.amountMinor,
              balanceAfterMinor,
              orderId: command.orderId,
            }),
          );
        }
      }

      const payment = manager.create(PaymentEntity, {
        eventId: command.eventId,
        orderId: command.orderId,
        userId: command.userId,
        amountMinor: command.amountMinor,
        status: completed ? PaymentStatus.COMPLETED : PaymentStatus.FAILED,
        failureReason: completed ? null : 'insufficient_funds',
      });
      const saved = await manager.save(PaymentEntity, payment);
      const metadata = {
        eventId: saved.eventId,
        occurredAt: saved.createdAt.toISOString(),
        orderId: saved.orderId,
        userId: saved.userId,
        amountMinor: saved.amountMinor,
      };
      if (saved.status === PaymentStatus.COMPLETED) {
        const event: PaymentCompletedPayload = metadata;
        await appendOutboxEvent(manager, EVENT_NAMES.PAYMENT_COMPLETED, event);
      } else {
        const event: PaymentFailedPayload = {
          ...metadata,
          reason: saved.failureReason ?? 'payment_failed',
        };
        await appendOutboxEvent(manager, EVENT_NAMES.PAYMENT_FAILED, event);
      }

      return saved;
    });
  }

  findPaymentByEventId(eventId: string): Promise<PaymentEntity | null> {
    return this.dataSource.getRepository(PaymentEntity).findOneBy({ eventId });
  }

  // Refunds a payment and credits the user's wallet if the payment was completed.
  async refundOrder(orderId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, `payment-order:${orderId}`);
      const payment = await manager.findOne(PaymentEntity, {
        where: { orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payment || payment.status !== PaymentStatus.COMPLETED) {
        return false;
      }

      if (payment.amountMinor > 0) {
        const wallet = await manager.findOne(WalletEntity, {
          where: { userId: payment.userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!wallet) {
          throw new Error(`Wallet for ${payment.userId} was not found`);
        }
        if (wallet.balanceMinor > MAX_POSTGRES_INTEGER - payment.amountMinor) {
          throw new ConflictException('Wallet balance limit would be exceeded');
        }

        const balanceAfterMinor = wallet.balanceMinor + payment.amountMinor;
        await manager.update(
          WalletEntity,
          { userId: payment.userId },
          { balanceMinor: balanceAfterMinor, version: wallet.version + 1 },
        );
        await manager.save(
          WalletTransactionEntity,
          manager.create(WalletTransactionEntity, {
            userId: payment.userId,
            eventId: `payment-refund:${payment.eventId}`,
            type: WalletTransactionType.REFUND,
            amountMinor: payment.amountMinor,
            balanceAfterMinor,
            orderId,
          }),
        );
      }

      await manager.update(
        PaymentEntity,
        { id: payment.id, status: PaymentStatus.COMPLETED },
        { status: PaymentStatus.REFUNDED },
      );

      const refunded: PaymentRefundedPayload = {
        eventId: `payment-refunded:${payment.eventId}`,
        occurredAt: new Date().toISOString(),
        orderId: payment.orderId,
        userId: payment.userId,
        amountMinor: payment.amountMinor,
      };
      await appendOutboxEvent(manager, EVENT_NAMES.PAYMENT_REFUNDED, refunded);

      return true;
    });
  }

  // check the payment details are the same as the command to ensure idempotency and prevent conflicts
  private assertSamePayment(
    payment: PaymentEntity,
    command: PaymentCommand,
  ): void {
    if (
      payment.orderId !== command.orderId ||
      payment.userId !== command.userId ||
      payment.amountMinor !== command.amountMinor
    ) {
      throw new ConflictException(
        'eventId was already used for a different payment request',
      );
    }
  }

  private async lock(manager: EntityManager, lockKey: string): Promise<void> {
    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [lockKey],
    );
  }
}
