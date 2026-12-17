import type { SessionBillingStatus } from '../../plan/session-billing-status';
import { Company } from '../../company/entities/company.entity';
import { DEFAULT_JARVIS_MODULES } from '../../company/jarvis-modules';
import { User } from '../entities/user.entity';
import {
  AuthCompanyDto,
  AuthMeResponseDto,
  AuthTokensResponseDto,
  AuthUserDto,
  DocumentQuotaNoticeDto,
} from '../dto/auth.dto';

export function mapCompanyToAuthCompanyDto(company: Company): AuthCompanyDto {
  return {
    id: company.id,
    name: company.name,
    nit: company.nit,
    ...(company.isDemo ? { isDemo: true } : {}),
    jarvisModules: company.jarvisModules ?? [...DEFAULT_JARVIS_MODULES],
  };
}

export function mapUserToAuthUserDto(
  user: User,
  company: Company | null,
): AuthUserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    company: company ? mapCompanyToAuthCompanyDto(company) : null,
  };
}

export function buildAuthTokensResponse(
  accessToken: string,
  refreshToken: string,
  user: User,
  company: Company | null,
  companies: Company[] = company ? [company] : [],
  documentQuotaNotice?: DocumentQuotaNoticeDto | null,
  billingStatus?: SessionBillingStatus | null,
): AuthTokensResponseDto {
  const companyDto = company ? mapCompanyToAuthCompanyDto(company) : null;
  const companiesDto = companies.map(mapCompanyToAuthCompanyDto);

  return {
    accessToken,
    refreshToken,
    user: { ...mapUserToAuthUserDto(user, company), ...(billingStatus && billingStatus.companyId === company?.id ? { billingStatus } : {}) },
    company: companyDto,
    companies: companiesDto,
    ...(documentQuotaNotice ? { documentQuotaNotice } : {}),
  };
}

export function buildAuthMeResponse(
  user: User,
  company: Company | null,
  companies: Company[] = company ? [company] : [],
  documentQuotaNotice?: DocumentQuotaNoticeDto | null,
  billingStatus?: SessionBillingStatus | null,
): AuthMeResponseDto {
  const companyDto = company ? mapCompanyToAuthCompanyDto(company) : null;

  return {
    user: { ...mapUserToAuthUserDto(user, company), ...(billingStatus && billingStatus.companyId === company?.id ? { billingStatus } : {}) },
    company: companyDto,
    companies: companies.map(mapCompanyToAuthCompanyDto),
    ...(documentQuotaNotice ? { documentQuotaNotice } : {}),
  };
}
