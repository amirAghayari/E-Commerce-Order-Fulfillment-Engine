import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateShipments1765000000000 implements MigrationInterface {
  name = 'CreateShipments1765000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE shipments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
        tracking_code varchar(40) NOT NULL UNIQUE,
        dispatched_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE shipments');
  }
}
