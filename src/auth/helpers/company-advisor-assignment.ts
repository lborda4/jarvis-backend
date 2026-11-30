import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Company } from '../../company/entities/company.entity';

/** Changes the portfolio only; historical sales keep their original advisor. Caller holds the company row lock. */
export function applyCompanyAdvisor(company: Company, advisorId: string | null, commercial: string | null, expectedAdvisorId?: string | null) {
  if (company.isDemo) throw new BadRequestException('La empresa demo es compartida y no se asigna a un comercial.');
  if (expectedAdvisorId !== undefined && expectedAdvisorId !== null && typeof expectedAdvisorId !== 'string')
    throw new BadRequestException('La asignación esperada no es válida.');
  if (expectedAdvisorId !== undefined && expectedAdvisorId !== (company.advisorId ?? null))
    throw new ConflictException('El comercial de esta empresa cambió. Actualiza antes de reasignarla.');
  company.advisorId = advisorId;
  company.commercial = advisorId ? commercial : null;
}
