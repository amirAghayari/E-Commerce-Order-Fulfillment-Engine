import type { MigrationInterface, QueryRunner } from 'typeorm';
import { TableForeignKey } from 'typeorm';

const foreignKeys = [
  {
    table: 'shipments',
    column: 'order_id',
    constraintName: 'FK_shipments_order_id',
  },
  {
    table: 'loyalty_points',
    column: 'order_id',
    constraintName: 'FK_loyalty_points_order_id',
  },
  {
    table: 'engagement_notifications',
    column: 'order_id',
    constraintName: 'FK_engagement_notifications_order_id',
  },
] as const;

export class RemoveCrossModuleOrderForeignKeys1765050000000
  implements MigrationInterface
{
  name = 'RemoveCrossModuleOrderForeignKeys1765050000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const foreignKey of foreignKeys) {
      const table = await queryRunner.getTable(foreignKey.table);
      const existingForeignKey = table?.foreignKeys.find(
        (candidate) =>
          candidate.columnNames.length === 1 &&
          candidate.columnNames[0] === foreignKey.column &&
          candidate.referencedTableName === 'orders',
      );

      if (existingForeignKey) {
        await queryRunner.dropForeignKey(foreignKey.table, existingForeignKey);
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const foreignKey of foreignKeys) {
      await queryRunner.createForeignKey(
        foreignKey.table,
        new TableForeignKey({
          name: foreignKey.constraintName,
          columnNames: [foreignKey.column],
          referencedTableName: 'orders',
          referencedColumnNames: ['id'],
          onDelete: 'RESTRICT',
        }),
      );
    }
  }
}
