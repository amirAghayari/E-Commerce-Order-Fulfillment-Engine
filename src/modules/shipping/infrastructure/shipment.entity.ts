import {
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Unique,
} from 'typeorm';

@Entity('shipments')
@Unique('UQ_shipments_order_id', ['orderId'])
@Unique('UQ_shipments_tracking_code', ['trackingCode'])
export class ShipmentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ name: 'tracking_code', type: 'varchar', length: 40 })
  trackingCode!: string;

  @CreateDateColumn({ name: 'dispatched_at', type: 'timestamptz' })
  dispatchedAt!: Date;
}
