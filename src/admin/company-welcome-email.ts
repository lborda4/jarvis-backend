import type { EntityManager } from 'typeorm';
import type { Company } from '../company/entities/company.entity';

/** Updating the welcome address invalidates unused invitations for the previous address. */
export async function assignWelcomeEmail(
  manager: EntityManager,
  company: Company,
  email: string,
) {
  if (company.registrationEmail && company.registrationEmail !== email) {
    await manager.query(
      'UPDATE company_registration_invitations SET used_at=now() WHERE company_id=$1 AND email=$2 AND used_at IS NULL',
      [company.id, company.registrationEmail],
    );
  }
  company.registrationEmail = email;
}
