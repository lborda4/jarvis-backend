import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseDownloadRequestQueue1798500000000 implements MigrationInterface {
  name = 'PurchaseDownloadRequestQueue1798500000000';
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_jobs ADD COLUMN next_run_at timestamptz NOT NULL DEFAULT now()');
    await runner.query(`CREATE TABLE purchase_download_request_limits (
      id text PRIMARY KEY, next_request_at timestamptz NOT NULL DEFAULT now())`);
    await runner.query("INSERT INTO purchase_download_request_limits(id) VALUES('nextpyme-cufe')");
    await runner.query("CREATE INDEX purchase_download_jobs_ready ON purchase_download_jobs(next_run_at,created_at) WHERE status='PENDING'");
  }
  async down(runner: QueryRunner) {
    await runner.query('DROP INDEX purchase_download_jobs_ready');
    await runner.query('ALTER TABLE purchase_download_jobs DROP COLUMN next_run_at');
    await runner.query('DROP TABLE purchase_download_request_limits');
  }
}
