import { BadRequestException } from '@nestjs/common';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';
export function trackingToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find(value => value.type === type)?.value;
  return [part('year'), part('month'), part('day')].join('-');
}
export function certificateExpiration(term?: { endsAt?: string | null } | null): Date | null {
  if (!term?.endsAt?.trim()) return null;
  const date = new Date(term.endsAt);
  return Number.isFinite(date.getTime()) ? date : null;
}
export function companyCertificateExpiration(company: { integrations?: readonly { active?: boolean; jarvisCertificateTerm?: { endsAt?: string | null } | null }[] }): Date | null {
  for (const item of company.integrations ?? []) {
    if (item.active === false) continue;
    const expiration = certificateExpiration(item.jarvisCertificateTerm);
    if (expiration) return expiration;
  }
  return null;
}
export function companyTrackingDueDate(company: { createdAt?: Date; billingMonths?: number | null; billingCycle?: BillingCycle | null; trackingPeriodStart?: string | null; integrations?: readonly { active?: boolean; jarvisCertificateTerm?: { endsAt?: string | null } | null }[] }): string | null {
  const expiration = companyCertificateExpiration(company);
  return expiration ? trackingToday(expiration) : null;
}
export function billingMonthsFromCycle(cycle: BillingCycle | null | undefined): number | null {
  return cycle === 'ANNUAL' ? 12 : cycle === 'MONTHLY' ? 1 : null;
}
export function normalizeCompanyTracking(commercial: unknown, billingCycle: unknown, billingMonths?: unknown) {
  if (commercial != null && (typeof commercial !== 'string' || commercial.trim().length > 120)) throw new BadRequestException('El comercial debe tener hasta 120 caracteres.');
  const months = billingMonths !== undefined ? billingMonths : billingMonthsFromCycle(billingCycle as BillingCycle);
  if (typeof months !== 'number' || !Number.isInteger(months) || months < 1 || months > 1200) throw new BadRequestException('Indica una cantidad entera de meses entre 1 y 1200.');
  return { commercial: typeof commercial === 'string' ? commercial.trim() || null : null, billingMonths: months, billingCycle: months === 12 ? 'ANNUAL' as const : months === 1 ? 'MONTHLY' as const : null };
}
