import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ReserveJarvisDraftNumbers1797700000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE IF NOT EXISTS jarvis_document_number_reservations (
      draft_id uuid PRIMARY KEY,
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      document_kind varchar(32) NOT NULL,
      prefix varchar(100) NOT NULL,
      number bigint NOT NULL CHECK (number > 0 AND number < 9007199254740991),
      form_number text,
      to_number bigint,
      status varchar(16) NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED','SENDING','SENT','UNCERTAIN')),
      history_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (company_id, document_kind, prefix, number)
    )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE IF EXISTS jarvis_document_number_reservations');
  }
}
