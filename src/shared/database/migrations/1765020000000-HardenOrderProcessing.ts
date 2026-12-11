import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HardenOrderProcessing1765020000000 implements MigrationInterface {
  name = 'HardenOrderProcessing1765020000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE outbox_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id text NOT NULL,
        event_name varchar(128) NOT NULL,
        payload jsonb NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        available_at timestamptz NOT NULL DEFAULT now(),
        locked_until timestamptz,
        delivered_at timestamptz,
        dead_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (event_id, event_name)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IDX_outbox_events_pending
      ON outbox_events (available_at, created_at)
      WHERE delivered_at IS NULL AND dead_at IS NULL
    `);
    await queryRunner.query(
      'ALTER TABLE orders DROP CONSTRAINT orders_status_check',
    );
    await queryRunner.query(`
      ALTER TABLE orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN (
        'PENDING', 'AWAITING_PAYMENT', 'PAYMENT_PROCESSING', 'FAILED',
        'EXPIRED', 'PAID', 'SHIPPED', 'CANCELLED'
      ))
    `);
    await queryRunner.query(`
      ALTER TABLE orders
      ADD COLUMN payment_processing_until timestamptz,
      ADD COLUMN expired_at timestamptz
    `);
    await queryRunner.query(
      'UPDATE orders SET expired_at = created_at WHERE status = $1',
      ['EXPIRED'],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE orders
      SET status = 'AWAITING_PAYMENT', payment_processing_until = NULL
      WHERE status = 'PAYMENT_PROCESSING'
    `);
    await queryRunner.query(
      'ALTER TABLE orders DROP COLUMN payment_processing_until, DROP COLUMN expired_at',
    );
    await queryRunner.query(
      'ALTER TABLE orders DROP CONSTRAINT orders_status_check',
    );
    await queryRunner.query(`
      ALTER TABLE orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN (
        'PENDING', 'AWAITING_PAYMENT', 'FAILED', 'EXPIRED',
        'PAID', 'SHIPPED', 'CANCELLED'
      ))
    `);
    await queryRunner.query('DROP TABLE outbox_events');
  }
}
