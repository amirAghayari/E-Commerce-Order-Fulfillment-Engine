import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrders1764980000000 implements MigrationInterface {
  name = 'CreateOrders1764980000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE orders (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id text NOT NULL,
        status varchar(32) NOT NULL DEFAULT 'PENDING'
          CHECK (status IN ('PENDING', 'AWAITING_PAYMENT', 'FAILED', 'EXPIRED', 'PAID', 'SHIPPED', 'CANCELLED')),
        total_minor integer NOT NULL CHECK (total_minor >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        version integer NOT NULL DEFAULT 1 CHECK (version > 0)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE order_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        product_id uuid NOT NULL,
        quantity integer NOT NULL CHECK (quantity > 0),
        unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
        line_total_minor integer NOT NULL CHECK (line_total_minor >= 0)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IDX_order_items_order_id ON order_items (order_id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE order_items');
    await queryRunner.query('DROP TABLE orders');
  }
}
