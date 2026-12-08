import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePaymentsWallet1764990000000 implements MigrationInterface {
  name = 'CreatePaymentsWallet1764990000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE wallets (
        user_id text PRIMARY KEY,
        balance_minor integer NOT NULL DEFAULT 0
          CHECK (balance_minor >= 0),
        version integer NOT NULL DEFAULT 1
          CHECK (version > 0)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE wallet_transactions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id text NOT NULL REFERENCES wallets(user_id) ON DELETE RESTRICT,
        event_id text NOT NULL UNIQUE,
        type varchar(16) NOT NULL
          CHECK (type IN ('CREDIT', 'DEBIT', 'REFUND')),
        amount_minor integer NOT NULL CHECK (amount_minor > 0),
        balance_after_minor integer NOT NULL CHECK (balance_after_minor >= 0),
        order_id uuid,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id text NOT NULL UNIQUE,
        order_id uuid NOT NULL UNIQUE,
        user_id text NOT NULL,
        amount_minor integer NOT NULL CHECK (amount_minor >= 0),
        status varchar(16) NOT NULL
          CHECK (status IN ('COMPLETED', 'FAILED', 'REFUNDED')),
        failure_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IDX_wallet_transactions_user_created ON wallet_transactions (user_id, created_at DESC)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE payments');
    await queryRunner.query('DROP TABLE wallet_transactions');
    await queryRunner.query('DROP TABLE wallets');
  }
}
