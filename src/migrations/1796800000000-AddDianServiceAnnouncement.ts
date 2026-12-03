import { MigrationInterface, QueryRunner } from 'typeorm';
export class AddDianServiceAnnouncement1796800000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE dian_service_announcement (
      id smallint PRIMARY KEY CHECK (id=1), active boolean NOT NULL DEFAULT false,
      severity varchar(10) NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning','error')),
      title varchar(120) NOT NULL, message varchar(1500) NOT NULL,
      version integer NOT NULL DEFAULT 0 CHECK (version>=0),
      updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NULL
    )`);
    await queryRunner.query('INSERT INTO dian_service_announcement (id,title,message) VALUES (1,$1,$2)', [
      'Intermitencia en servicios DIAN',
      'Informamos que la DIAN presenta intermitencias en sus servicios, lo que puede generar demoras en la emisión y validación de documentos electrónicos.\n\nTe informaremos por este medio cuando se restablezca el servicio.',
    ]);
  }
  async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE dian_service_announcement'); }
}
