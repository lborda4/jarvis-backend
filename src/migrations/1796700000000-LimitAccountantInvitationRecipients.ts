import { MigrationInterface, QueryRunner } from 'typeorm';
export class LimitAccountantInvitationRecipients1796700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE company_accountant_invite_recipients (
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      email varchar(254) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (company_id, email)
    )`);
    // Keep existing invited recipients, including accepted or expired invitations.
    await queryRunner.query(`INSERT INTO company_accountant_invite_recipients (company_id,email)
      SELECT DISTINCT i.company_id,lower(trim(i.email)) FROM company_registration_invitations i
      JOIN companies c ON c.id=i.company_id
      WHERE c.registration_email IS NULL OR lower(trim(i.email))<>lower(trim(c.registration_email))
      ON CONFLICT DO NOTHING`);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE company_accountant_invite_recipients');
  }
}
