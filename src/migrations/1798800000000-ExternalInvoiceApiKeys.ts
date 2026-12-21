import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExternalInvoiceApiKeys1798800000000 implements MigrationInterface {
  name = 'ExternalInvoiceApiKeys1798800000000';
  async up(runner: QueryRunner) {
    await runner.query(`CREATE TABLE external_invoice_api_keys (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name varchar(80) NOT NULL, key_hash char(64) NOT NULL UNIQUE, key_prefix varchar(20) NOT NULL,
      scope text NOT NULL DEFAULT 'invoices:read' CHECK (scope='invoices:read'),
      requests_per_minute int NOT NULL DEFAULT 30 CHECK (requests_per_minute BETWEEN 1 AND 60),
      daily_limit int NOT NULL DEFAULT 1000 CHECK (daily_limit BETWEEN 1 AND 10000),
      daily_requests int NOT NULL DEFAULT 0, next_request_at timestamptz NOT NULL DEFAULT now(),
      daily_reset_at timestamptz NOT NULL DEFAULT ((date_trunc('day',now() AT TIME ZONE 'UTC')+interval '1 day') AT TIME ZONE 'UTC'),
      expires_at timestamptz NOT NULL, revoked_at timestamptz NULL, last_used_at timestamptz NULL,
      created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      'CREATE INDEX external_invoice_api_keys_company ON external_invoice_api_keys(company_id,created_at)',
    );
  }
  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE external_invoice_api_keys');
  }
}
