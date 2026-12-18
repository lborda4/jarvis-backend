import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SoftDeletePurchaseDownloads1798400000000 implements MigrationInterface {
  name = 'SoftDeletePurchaseDownloads1798400000000';

  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_documents ADD COLUMN deleted_at timestamptz NULL');
  }

  async down(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_documents DROP COLUMN deleted_at');
  }
}
