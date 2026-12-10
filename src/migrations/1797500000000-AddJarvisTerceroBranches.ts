import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddJarvisTerceroBranches1797500000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE "jarvis_terceros" ADD COLUMN IF NOT EXISTS "branch_code" integer NOT NULL DEFAULT 0');
    await runner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='jarvis_terceros'::regclass AND conname='CHK_jarvis_terceros_branch_code') THEN
        ALTER TABLE "jarvis_terceros" ADD CONSTRAINT "CHK_jarvis_terceros_branch_code" CHECK ("branch_code" >= 0);
      END IF;
    END $$`);
    await runner.query('DROP INDEX IF EXISTS "IDX_jarvis_terceros_company_document"');
    await runner.query('CREATE UNIQUE INDEX "IDX_jarvis_terceros_company_document" ON "jarvis_terceros" ("company_id", "document_type", "document_number", "branch_code")');
  }
  async down(runner: QueryRunner) {
    const rows = await runner.query('SELECT 1 FROM "jarvis_terceros" WHERE "branch_code" <> 0 LIMIT 1');
    if (rows.length) throw new Error('Hay sucursales creadas. No se puede revertir sin perder su identificación.');
    await runner.query('DROP INDEX IF EXISTS "IDX_jarvis_terceros_company_document"');
    await runner.query('CREATE UNIQUE INDEX "IDX_jarvis_terceros_company_document" ON "jarvis_terceros" ("company_id", "document_type", "document_number")');
    await runner.query('ALTER TABLE "jarvis_terceros" DROP CONSTRAINT IF EXISTS "CHK_jarvis_terceros_branch_code"');
    await runner.query('ALTER TABLE "jarvis_terceros" DROP COLUMN "branch_code"');
  }
}
