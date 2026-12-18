import { BadRequestException, ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { Company } from '../../company/entities/company.entity';

/** Validates the portfolio change. Use changeCompanyAdvisor to persist commission cancellation as well. */
export function applyCompanyAdvisor(company: Company, advisorId: string | null, commercial: string | null, expectedAdvisorId?: string | null) {
  if (company.isDemo) throw new BadRequestException('La empresa demo es compartida y no se asigna a un comercial.');
  if (expectedAdvisorId !== undefined && expectedAdvisorId !== null && typeof expectedAdvisorId !== 'string')
    throw new BadRequestException('La asignación esperada no es válida.');
  if (expectedAdvisorId !== undefined && expectedAdvisorId !== (company.advisorId ?? null))
    throw new ConflictException('El comercial de esta empresa cambió. Actualiza antes de reasignarla.');
  company.advisorId = advisorId;
  company.commercial = advisorId ? commercial : null;
}

/** Caller holds the company row lock; serialize cancellations with advisor payouts. */
export async function changeCompanyAdvisor(manager: EntityManager, company: Company, advisorId: string | null,
  commercial: string | null, expectedAdvisorId?: string | null) {
  const previousAdvisorId = company.advisorId;
  applyCompanyAdvisor(company, advisorId, commercial, expectedAdvisorId);
  if (!previousAdvisorId || previousAdvisorId === advisorId) return;
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`advisor-payout:${previousAdvisorId}`]);
  await manager.query(`UPDATE advisor_sales sale SET commission_cancelled_at = now()
    WHERE sale.company_id = $1 AND sale.advisor_id = $2 AND sale.commission_cancelled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM advisor_commission_payout_items item WHERE item.sale_id = sale.id)`,
    [company.id, previousAdvisorId]);
}
