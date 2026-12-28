import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MekanoIndependentImport1799000000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE mekano_documents (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      cufe varchar(96) NOT NULL, invoice_number text, supplier_name text, supplier_nit text,
      issue_date date, total numeric(20,2) NOT NULL, detail jsonb NOT NULL,
      deleted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,cufe))`);
    await q.query('CREATE INDEX mekano_documents_company_date_idx ON mekano_documents(company_id,issue_date,id)');
    // Snapshot previously visible data once. Future imports and permissions are entirely independent.
    await q.query(`INSERT INTO mekano_documents(id,company_id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,detail,deleted_at)
      SELECT d.id,d.company_id,d.cufe,d.invoice_number,d.supplier_name,d.supplier_nit,d.issue_date,d.total,d.detail,d.deleted_at
      FROM purchase_download_documents d WHERE EXISTS(SELECT 1 FROM mekano_company_access a WHERE a.company_id=d.company_id)
        OR EXISTS(SELECT 1 FROM mekano_document_numbers n WHERE n.document_id=d.id)
        OR EXISTS(SELECT 1 FROM mekano_document_overrides o WHERE o.document_id=d.id)`);
    for (const table of ['mekano_document_numbers', 'mekano_document_overrides']) {
      const constraints: { conname: string }[] = await q.query(`SELECT conname FROM pg_constraint WHERE conrelid=$1::regclass AND confrelid='purchase_download_documents'::regclass AND contype='f'`, [table]);
      for (const { conname } of constraints) await q.query(`ALTER TABLE ${table} DROP CONSTRAINT "${conname.replace(/"/g, '""')}"`);
      await q.query(`ALTER TABLE ${table} ADD CONSTRAINT ${table}_mekano_document_fk FOREIGN KEY(document_id) REFERENCES mekano_documents(id) ON DELETE RESTRICT`);
    }
    await q.query(`CREATE TABLE mekano_import_jobs (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      file_name varchar(255) NOT NULL, rows jsonb NOT NULL,
      status varchar(10) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RUNNING','DONE')),
      lease_id uuid, next_run_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
    await q.query("CREATE UNIQUE INDEX mekano_one_active_import_idx ON mekano_import_jobs(company_id) WHERE status IN ('PENDING','RUNNING')");
    await q.query('CREATE INDEX mekano_import_jobs_queue_idx ON mekano_import_jobs(status,next_run_at)');
  }
  async down(): Promise<void> {
    throw new Error('La separación de documentos Mekano conserva información propia; requiere una migración explícita de datos para revertirse.');
  }
}
