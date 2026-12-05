import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProcessedEvents1764960000000 implements MigrationInterface {
  name = 'CreateProcessedEvents1764960000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE processed_events (
        event_id text NOT NULL,
        handler_name text NOT NULL,
        processed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (event_id, handler_name)
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE processed_events');
  }
}
