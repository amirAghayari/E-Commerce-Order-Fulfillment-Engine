import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HardenEventDelivery1765060000000 implements MigrationInterface {
  name = 'HardenEventDelivery1765060000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE outbox_events
      ADD COLUMN aggregate_id text,
      ADD COLUMN sequence_number bigint,
      ADD COLUMN lock_token uuid,
      ADD COLUMN attempt_cycle integer NOT NULL DEFAULT 1
    `);
    await queryRunner.query(`
      WITH ordered_events AS (
        SELECT id,
               COALESCE(
                 payload->>'aggregateId',
                 CASE WHEN payload->>'orderId' IS NOT NULL
                   THEN 'order:' || (payload->>'orderId')
                   ELSE 'event:' || event_name || ':' || event_id
                 END
               ) AS aggregate_id,
               row_number() OVER (
                 PARTITION BY COALESCE(
                   payload->>'aggregateId',
                   CASE WHEN payload->>'orderId' IS NOT NULL
                     THEN 'order:' || (payload->>'orderId')
                     ELSE 'event:' || event_name || ':' || event_id
                   END
                 )
                 ORDER BY created_at, id
               ) AS sequence_number
        FROM outbox_events
      )
      UPDATE outbox_events AS events
      SET aggregate_id = ordered_events.aggregate_id,
          sequence_number = ordered_events.sequence_number
      FROM ordered_events
      WHERE events.id = ordered_events.id
    `);
    await queryRunner.query(`
      ALTER TABLE outbox_events
      ALTER COLUMN aggregate_id SET NOT NULL,
      ALTER COLUMN sequence_number SET NOT NULL,
      ADD CONSTRAINT UQ_outbox_aggregate_sequence
        UNIQUE (aggregate_id, sequence_number)
    `);
    await queryRunner.query(`
      CREATE TABLE aggregate_event_sequences (
        aggregate_id text PRIMARY KEY,
        last_sequence bigint NOT NULL CHECK (last_sequence > 0)
      )
    `);
    await queryRunner.query(`
      INSERT INTO aggregate_event_sequences (aggregate_id, last_sequence)
      SELECT aggregate_id, max(sequence_number)
      FROM outbox_events
      GROUP BY aggregate_id
    `);
    await queryRunner.query(`
      CREATE INDEX IDX_outbox_aggregate_pending
      ON outbox_events (aggregate_id, sequence_number)
      WHERE delivered_at IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE outbox_event_attempts (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        outbox_id uuid NOT NULL REFERENCES outbox_events(id) ON DELETE RESTRICT,
        attempt_number integer NOT NULL CHECK (attempt_number > 0),
        started_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        outcome varchar(32) NOT NULL DEFAULT 'in_progress'
          CHECK (outcome IN (
            'in_progress', 'delivered', 'retryable_failure',
            'dead_lettered', 'lease_expired', 'lease_lost'
          )),
        delivery_cycle integer NOT NULL,
        error_details text,
        failure_kind varchar(64),
        next_available_at timestamptz
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IDX_outbox_event_attempts_history
      ON outbox_event_attempts (outbox_id, delivery_cycle, attempt_number)
    `);

    await queryRunner.query(`
      CREATE TABLE aggregate_event_blocks (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        aggregate_id text NOT NULL,
        blocking_outbox_id uuid NOT NULL REFERENCES outbox_events(id) ON DELETE RESTRICT,
        reason text NOT NULL,
        blocked_at timestamptz NOT NULL DEFAULT now(),
        unblocked_at timestamptz,
        recovery_id uuid
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX UQ_aggregate_event_blocks_active
      ON aggregate_event_blocks (aggregate_id)
      WHERE unblocked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IDX_aggregate_event_blocks_history
      ON aggregate_event_blocks (aggregate_id, blocked_at)
    `);
    await queryRunner.query(`
      INSERT INTO aggregate_event_blocks (aggregate_id, blocking_outbox_id, reason)
      SELECT DISTINCT ON (aggregate_id)
             aggregate_id, id,
             COALESCE(last_error, 'Dead-lettered before event delivery hardening')
      FROM outbox_events
      WHERE dead_at IS NOT NULL
      ORDER BY aggregate_id, sequence_number
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      ALTER TABLE processed_events
      ADD COLUMN event_name varchar(128) NOT NULL DEFAULT 'legacy'
    `);
    await queryRunner.query(`
      UPDATE processed_events
      SET event_name = 'order.placed'
      WHERE handler_name = 'catalog.inventory.reserve'
    `);
    await queryRunner.query(`
      ALTER TABLE processed_events
      DROP CONSTRAINT processed_events_pkey,
      ADD CONSTRAINT PK_processed_events_identity
        PRIMARY KEY (event_id, event_name, handler_name)
    `);

    await queryRunner.query(`
      CREATE TABLE outbox_recovery_attempts (
        recovery_id uuid PRIMARY KEY,
        outbox_id uuid REFERENCES outbox_events(id) ON DELETE RESTRICT,
        event_id text NOT NULL,
        event_name varchar(128) NOT NULL,
        reason text NOT NULL,
        requested_by text NOT NULL,
        requested_at timestamptz NOT NULL DEFAULT now(),
        requeued_at timestamptz,
        completed_at timestamptz,
        outcome varchar(32) NOT NULL
          CHECK (outcome IN (
            'requested', 'requeued', 'retrying', 'delivered', 'dead_lettered',
            'not_dead_lettered', 'not_found'
          ))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IDX_outbox_recovery_event
      ON outbox_recovery_attempts (event_id, event_name, requested_at)
    `);
    await queryRunner.query(`
      ALTER TABLE outbox_events
      ADD COLUMN active_recovery_id uuid
        REFERENCES outbox_recovery_attempts(recovery_id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE outbox_event_attempts
      ADD COLUMN recovery_id uuid
        REFERENCES outbox_recovery_attempts(recovery_id) ON DELETE RESTRICT
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE outbox_event_attempts DROP COLUMN recovery_id',
    );
    await queryRunner.query(
      'ALTER TABLE outbox_events DROP COLUMN active_recovery_id',
    );
    await queryRunner.query('DROP TABLE outbox_recovery_attempts');
    await queryRunner.query('DROP INDEX IDX_aggregate_event_blocks_history');
    await queryRunner.query('DROP INDEX UQ_aggregate_event_blocks_active');
    await queryRunner.query('DROP TABLE aggregate_event_blocks');
    await queryRunner.query('DROP INDEX IDX_outbox_event_attempts_history');
    await queryRunner.query('DROP TABLE outbox_event_attempts');
    await queryRunner.query('DROP INDEX IDX_outbox_aggregate_pending');
    await queryRunner.query('DROP TABLE aggregate_event_sequences');
    await queryRunner.query('ALTER TABLE outbox_events DROP CONSTRAINT UQ_outbox_aggregate_sequence');
    await queryRunner.query(
      'ALTER TABLE outbox_events DROP COLUMN aggregate_id, DROP COLUMN sequence_number, DROP COLUMN lock_token, DROP COLUMN attempt_cycle',
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM processed_events
          GROUP BY event_id, handler_name
          HAVING count(*) > 1
        ) THEN
          RAISE EXCEPTION 'Cannot revert processed event identity while duplicate event/consumer pairs exist';
        END IF;
      END;
      $$
    `);
    await queryRunner.query(`
      ALTER TABLE processed_events
      DROP CONSTRAINT PK_processed_events_identity,
      DROP COLUMN event_name,
      ADD CONSTRAINT processed_events_pkey PRIMARY KEY (event_id, handler_name)
    `);
  }
}
