import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HardenFulfillmentConcurrency1765040000000 implements MigrationInterface {
  name = 'HardenFulfillmentConcurrency1765040000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE stock_reservation_states (
        order_id text PRIMARY KEY,
        status varchar(16) NOT NULL
          CHECK (status IN ('HELD', 'RELEASED', 'COMMITTED')),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('stock_reservations') IS NOT NULL THEN
          INSERT INTO stock_reservation_states (order_id, status)
          SELECT DISTINCT order_id, 'HELD'
          FROM stock_reservations
          ON CONFLICT (order_id) DO NOTHING;

          IF to_regclass('orders') IS NOT NULL THEN
            INSERT INTO stock_reservation_states (order_id, status)
            SELECT orders.id::text, 'RELEASED'
            FROM orders
            WHERE orders.status IN ('FAILED', 'EXPIRED', 'CANCELLED')
              AND NOT EXISTS (
                SELECT 1
                FROM stock_reservations
                WHERE stock_reservations.order_id = orders.id::text
              )
            ON CONFLICT (order_id) DO NOTHING;
          END IF;
        END IF;
      END $$
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('orders') IS NOT NULL THEN
          ALTER TABLE orders
          ADD COLUMN payment_claim_token uuid,
          ADD COLUMN payment_claim_event_id text;
        END IF;
      END $$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('orders') IS NOT NULL THEN
          ALTER TABLE orders
          DROP COLUMN IF EXISTS payment_claim_event_id,
          DROP COLUMN IF EXISTS payment_claim_token;
        END IF;
      END $$
    `);
    await queryRunner.query('DROP TABLE stock_reservation_states');
  }
}
