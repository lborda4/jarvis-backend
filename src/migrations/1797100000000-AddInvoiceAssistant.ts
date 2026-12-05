import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInvoiceAssistant1797100000000 implements MigrationInterface {
  name = 'AddInvoiceAssistant1797100000000';
  async up(runner: QueryRunner) {
    await runner.query(`CREATE TABLE invoice_assistant_sessions (
      id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
      status varchar(24) NOT NULL DEFAULT 'COLLECTING' CHECK(status IN ('COLLECTING','THINKING','READY','ISSUING','ISSUED','REVIEW_REQUIRED','CANCELLED')),
      data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
    )`);
    await runner.query('CREATE INDEX invoice_assistant_owner ON invoice_assistant_sessions(user_id,company_id,created_at DESC)');
    await runner.query(`CREATE TABLE invoice_assistant_link_codes (
      code_hash varchar(64) PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',used_at timestamptz
    )`);
    await runner.query('CREATE INDEX invoice_assistant_codes_user ON invoice_assistant_link_codes(user_id,created_at)');
    await runner.query(`CREATE TABLE invoice_assistant_phone_links (
      phone varchar(15) PRIMARY KEY CHECK(phone ~ '^[1-9][0-9]{7,14}$'),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
    )`);
  }
  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE invoice_assistant_phone_links,invoice_assistant_link_codes,invoice_assistant_sessions');
  }
}
