import {
  Check,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
} from 'typeorm';
import { WalletTransactionType } from '../domain/wallet-transaction-type.js';

@Entity('wallet_transactions')
@Index('UQ_wallet_transactions_event_id', ['eventId'], { unique: true })
@Check('CHK_wallet_transactions_amount_positive', '"amount_minor" > 0')
@Check(
  'CHK_wallet_transactions_balance_non_negative',
  '"balance_after_minor" >= 0',
)
export class WalletTransactionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'text' })
  userId!: string;

  @Column({ name: 'event_id', type: 'text' })
  eventId!: string;

  @Column({ type: 'varchar', length: 16 })
  type!: WalletTransactionType;

  @Column({ name: 'amount_minor', type: 'integer' })
  amountMinor!: number;

  @Column({ name: 'balance_after_minor', type: 'integer' })
  balanceAfterMinor!: number;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
