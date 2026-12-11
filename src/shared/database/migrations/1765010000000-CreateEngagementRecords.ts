import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateEngagementRecords1765010000000 implements MigrationInterface {
  name = 'CreateEngagementRecords1765010000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE loyalty_points (
        order_id uuid PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
        user_id text NOT NULL,
        points integer NOT NULL CHECK (points > 0),
        awarded_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE engagement_notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id text NOT NULL,
        event_type varchar(64) NOT NULL,
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        user_id text,
        message text NOT NULL,
        occurred_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (event_id, event_type)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IDX_engagement_notifications_order_created ON engagement_notifications (order_id, created_at DESC)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE engagement_notifications');
    await queryRunner.query('DROP TABLE loyalty_points');
  }
}
