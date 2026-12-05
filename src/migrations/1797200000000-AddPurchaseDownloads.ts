import { MigrationInterface, QueryRunner } from 'typeorm';
export class AddPurchaseDownloads1797200000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`INSERT INTO plans(name,code,provider,document_limit,included_document_types,active)
      VALUES('Mis compras','PURCHASE_DOWNLOADS','PURCHASES',NULL,'["PURCHASE_INVOICE"]',true) ON CONFLICT(code) DO NOTHING`);
    await q.query(`CREATE TABLE purchase_download_accounts (
      company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
      plan_id uuid NOT NULL REFERENCES plans(id), active boolean NOT NULL DEFAULT true,
      period_start timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE purchase_download_documents (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      cufe varchar(96) NOT NULL, invoice_number text, supplier_name text, supplier_nit text,
      issue_date date, total numeric(20,2), xml text NOT NULL, detail jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,cufe))`);
    await q.query(`CREATE INDEX purchase_download_documents_company_date ON purchase_download_documents(company_id,issue_date,id)`);
    await q.query(`CREATE TABLE purchase_download_jobs (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      status varchar(20) NOT NULL DEFAULT 'PENDING', rows jsonb NOT NULL,
      lease_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX purchase_download_jobs_pending ON purchase_download_jobs(status,updated_at)`);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE purchase_download_jobs');
    await q.query('DROP TABLE purchase_download_documents');
    await q.query('DROP TABLE purchase_download_accounts');
    await q.query(`DELETE FROM plans WHERE code='PURCHASE_DOWNLOADS' AND NOT EXISTS(SELECT 1 FROM integrations WHERE plan_id=plans.id)`);
  }
}
