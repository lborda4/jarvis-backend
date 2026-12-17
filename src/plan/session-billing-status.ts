import { trackingToday } from '../admin/company-tracking';
import type { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { normalizeJarvisCredentials } from '../integration/jarvis/helpers/jarvis-credentials.helper';
import type { PlanSubscriptionSnapshot } from './plan-subscription.service';
import { subscriptionAccess } from './subscription-access';

export interface SessionBillingStatus {
  companyId: string;
  checkedAt: string;
  access: ReturnType<typeof subscriptionAccess>[];
  resolutions: { kind: 'electronic_invoice' | 'support_document'; prefix: string; formNumber: string; dateFrom: string | null; dateTo: string | null }[];
  documents: { provider: IntegrationProvider; documentLimit: number | null; documentsUsed: number; remaining: number | null }[];
}

/** Only the selected resolutions and public balances leave the server. Never expose integration credentials. */
export function sessionBillingStatus(companyId: string, rows: { integration: Integration; subscription: PlanSubscriptionSnapshot }[], now = new Date()): SessionBillingStatus {
  const result: SessionBillingStatus = { companyId, checkedAt: now.toISOString(), access: [], resolutions: [], documents: [] };
  for (const { integration, subscription } of rows) {
    if (integration.companyId !== companyId || !integration.active || ![IntegrationProvider.JARVIS, IntegrationProvider.SIIGO].includes(integration.provider)) continue;
    const access = subscriptionAccess(integration, now);
    // Token plans have their own stored account expiration and suspension status.
    if (subscription.expiresAt != null) {
      access.expiresAt = subscription.expiresAt;
      access.expired = now >= new Date(subscription.expiresAt);
    }
    access.status = subscription.status ?? access.status;
    access.notStarted = subscription.notStarted ?? access.notStarted;
    access.canWrite = !access.expired && !access.notStarted && !['SUSPENDED', 'CANCELLED'].includes(access.status ?? '');
    access.daysRemaining = access.expiresAt ? Math.round((Date.parse(trackingToday(new Date(access.expiresAt))) - Date.parse(trackingToday(now))) / 86_400_000) : null;
    result.access.push(access);
    if (subscription.plan || integration.documentLimits) result.documents.push({ provider: integration.provider, documentLimit: subscription.documentLimit, documentsUsed: subscription.documentsUsed, remaining: subscription.remaining });
    if (integration.provider !== IntegrationProvider.JARVIS) continue;
    const selected = normalizeJarvisCredentials(integration.credentials).resolutions;
    for (const kind of ['electronic_invoice', 'support_document'] as const) {
      const resolution = selected?.[kind];
      if (!resolution?.prefix?.trim() || !resolution.formNumber?.trim()) continue;
      result.resolutions.push({ kind, prefix: resolution.prefix.trim(), formNumber: resolution.formNumber.trim(), dateFrom: resolution.dateFrom ?? null, dateTo: resolution.dateTo ?? null });
    }
  }
  return result;
}
