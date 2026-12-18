import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SerializePurchaseDownloadRequests1798600000000 implements MigrationInterface {
  name = 'SerializePurchaseDownloadRequests1798600000000';
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_request_limits ADD COLUMN lease_id uuid NULL, ADD COLUMN lease_expires_at timestamptz NULL');
  }
  async down(runner: QueryRunner) {
    await runner.query('ALTER TABLE purchase_download_request_limits DROP COLUMN lease_id, DROP COLUMN lease_expires_at');
  }
}
