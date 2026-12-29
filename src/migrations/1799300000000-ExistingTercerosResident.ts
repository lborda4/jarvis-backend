import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExistingTercerosResident1799300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'UPDATE jarvis_terceros SET is_non_resident = false WHERE is_non_resident IS NULL',
    );
  }

  async down(): Promise<void> {
    // Se conserva la residencia: no se puede distinguir el dato migrado de una selección manual.
  }
}
