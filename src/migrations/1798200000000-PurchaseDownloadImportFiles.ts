import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PurchaseDownloadImportFiles1798200000000 implements MigrationInterface {
  name = 'PurchaseDownloadImportFiles1798200000000';
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_jobs ADD COLUMN file_name varchar(255) NULL');
    await runner.query('CREATE INDEX purchase_download_jobs_company_created ON purchase_download_jobs(company_id, created_at DESC, id DESC)');
  }
  async down(runner: QueryRunner) {
    await runner.query('DROP INDEX purchase_download_jobs_company_created');
    await runner.query('ALTER TABLE purchase_download_jobs DROP COLUMN file_name');
  }
}
