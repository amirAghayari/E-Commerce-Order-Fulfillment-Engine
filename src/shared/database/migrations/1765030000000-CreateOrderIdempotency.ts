import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrderIdempotency1765030000000 implements MigrationInterface {
  name = 'CreateOrderIdempotency1765030000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE order_idempotency (
        user_id text NOT NULL,
        idempotency_key varchar(255) NOT NULL,
        request_hash varchar(64) NOT NULL CHECK (length(request_hash) = 64),
        order_id uuid UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
        response jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, idempotency_key)
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE order_idempotency');
  }
}
