import type { MigrationInterface, QueryRunner } from 'typeorm';
export class TerceroDocumentIdentificationId1799100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE jarvis_terceros ADD COLUMN type_document_identification_id integer');
    await q.query('ALTER TABLE jarvis_terceros ADD CONSTRAINT jarvis_terceros_document_identification_positive CHECK(type_document_identification_id IS NULL OR type_document_identification_id > 0)');
  }
  async down(q: QueryRunner): Promise<void> { await q.query('ALTER TABLE jarvis_terceros DROP COLUMN type_document_identification_id'); }
}
