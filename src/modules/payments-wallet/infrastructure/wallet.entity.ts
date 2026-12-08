import { Check, Column, Entity, PrimaryColumn, VersionColumn } from 'typeorm';

@Entity('wallets')
@Check('CHK_wallets_balance_non_negative', '"balance_minor" >= 0')
@Check('CHK_wallets_version_positive', '"version" > 0')
export class WalletEntity {
  @PrimaryColumn({ name: 'user_id', type: 'text' })
  userId!: string;

  @Column({ name: 'balance_minor', type: 'integer', default: 0 })
  balanceMinor!: number;

  @VersionColumn({ type: 'integer', default: 1 })
  version!: number;
}
