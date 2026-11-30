import type { MigrationInterface, QueryRunner } from 'typeorm';
export class AdvisorRenewalRequests1796500000000 implements MigrationInterface {
  async up(runner: QueryRunner) { await runner.query('ALTER TABLE advisor_sales ADD COLUMN IF NOT EXISTS renewal_request jsonb NULL'); }
  async down(runner: QueryRunner) { await runner.query('ALTER TABLE advisor_sales DROP COLUMN renewal_request'); }
}
