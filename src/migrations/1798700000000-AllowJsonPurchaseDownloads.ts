import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowJsonPurchaseDownloads1798700000000 implements MigrationInterface {
  name = 'AllowJsonPurchaseDownloads1798700000000';
  async up(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE purchase_download_documents ALTER COLUMN xml DROP NOT NULL',
    );
  }
  async down(runner: QueryRunner) {
    // Refuse rollback while JSON-only documents exist instead of discarding them.
    await runner.query(
      'ALTER TABLE purchase_download_documents ALTER COLUMN xml SET NOT NULL',
    );
  }
}
