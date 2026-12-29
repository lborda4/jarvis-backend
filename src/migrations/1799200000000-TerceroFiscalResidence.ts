import type { MigrationInterface, QueryRunner } from 'typeorm';

export class TerceroFiscalResidence1799200000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE jarvis_terceros ADD COLUMN is_non_resident boolean NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE jarvis_terceros DROP COLUMN is_non_resident');
  }
}
