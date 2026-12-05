import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogInventory1764970000000 implements MigrationInterface {
  name = 'CreateCatalogInventory1764970000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE products (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        price_minor integer NOT NULL CHECK (price_minor >= 0),
        available_stock integer NOT NULL DEFAULT 0 CHECK (available_stock >= 0),
        reserved_stock integer NOT NULL DEFAULT 0 CHECK (reserved_stock >= 0),
        version integer NOT NULL DEFAULT 1 CHECK (version > 0)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE stock_reservations (
        order_id text NOT NULL,
        product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        quantity integer NOT NULL CHECK (quantity > 0),
        PRIMARY KEY (order_id, product_id)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IDX_stock_reservations_product_id ON stock_reservations (product_id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE stock_reservations');
    await queryRunner.query('DROP TABLE products');
  }
}
