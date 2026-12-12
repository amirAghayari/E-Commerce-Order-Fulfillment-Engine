import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  VersionColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { OrderStatus } from '../domain/order.js';
import { OrderItemEntity } from './order-item.entity.js';

@Entity('orders')
@Check('CHK_orders_total_minor_non_negative', '"total_minor" >= 0')
@Check('CHK_orders_version_positive', '"version" > 0')
export class OrderEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'text' })
  userId!: string;

  @Column({
    type: 'varchar',
    length: 32,
    default: OrderStatus.PENDING,
  })
  status!: OrderStatus;

  @Column({ name: 'total_minor', type: 'integer' })
  totalMinor!: number;

  @Column({
    name: 'payment_processing_until',
    type: 'timestamptz',
    nullable: true,
  })
  paymentProcessingUntil!: Date | null;

  @Column({ name: 'expired_at', type: 'timestamptz', nullable: true })
  expiredAt!: Date | null;

  @Column({ name: 'payment_claim_token', type: 'uuid', nullable: true })
  paymentClaimToken!: string | null;

  @Column({ name: 'payment_claim_event_id', type: 'text', nullable: true })
  paymentClaimEventId!: string | null;

  @OneToMany(() => OrderItemEntity, (item) => item.order, { cascade: true })
  items!: Relation<OrderItemEntity[]>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @VersionColumn({ type: 'integer', default: 1 })
  version!: number;
}
