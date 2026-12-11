import type { Integration } from '../integration/entities/integration.entity';
import { certificateExpiration, trackingToday } from '../admin/company-tracking';
import type { JarvisTopUp } from './jarvis-top-ups';
import { randomUUID } from 'crypto';

export interface JarvisDocumentCycle { id: string; startedAt: string; }

export function startJarvisDocumentCycle(integration: Integration, now = new Date()) {
  integration.jarvisDocumentCycle = { id: randomUUID(), startedAt: now.toISOString() };
}

export function jarvisConsumptionStart(integration: Integration): Date {
  const period = jarvisSubscriptionPeriod(integration);
  const cycle = integration.jarvisDocumentCycle;
  return cycle && new Date(cycle.startedAt) > period.start ? new Date(cycle.startedAt) : period.start;
}

export interface JarvisTopUpOperation {
  id: string;
  periodStart: string;
  createdAt: string;
  status: 'PROCESSING' | 'APPLIED' | 'FAILED' | 'UNCERTAIN';
  topUps: JarvisTopUp[];
  initialDocuments?: number;
  requestedTopUpCodes?: string[];
  cycleId?: string;
}

/** A recharge belongs to the subscription period; it never starts a new one. */
export function jarvisSubscriptionPeriod(integration: Integration, now = new Date()) {
  const certificate = integration.jarvisCertificateTerm;
  const expiration = certificateExpiration(certificate);
  if (certificate && expiration) {
    const certifiedStart = new Date(certificate.startsAt);
    const start = Number.isFinite(certifiedStart.getTime()) ? certifiedStart : integration.subscriptionStartedAt ?? integration.createdAt;
    const end = expiration;
    return { start, key: trackingToday(start), end, expired: now >= end, notStarted: now < start };
  }
  const renewal = integration.company?.trackingPeriodStart;
  const start = renewal && renewal <= trackingToday(now)
    ? new Date(renewal + 'T00:00:00-05:00')
    : integration.subscriptionStartedAt ?? integration.createdAt;
  const key = trackingToday(start);
  return { start, key, end: null, expired: false, notStarted: false };
}

export function jarvisDocumentLimit(integration: Integration): number | null {
  const period = jarvisSubscriptionPeriod(integration);
  if (period.expired || period.notStarted) return 0;
  const base = integration.plan?.documentLimit ?? null;
  if (base === null) return null;
  const credits = jarvisAppliedTopUps(integration)
    .filter(item => item.kind === 'DOCUMENTS' && item.units > 0)
    .reduce((sum, item) => sum + item.units, 0);
  const ordered = jarvisPendingInitialTopUps(integration).reduce((sum, item) => sum + item.units, 0);
  return base + credits + ordered;
}

/** Manual document debits consume capacity without reducing the purchased quota. */
export function jarvisManualDocumentsUsed(integration: Integration): number {
  return jarvisAppliedTopUps(integration)
    .filter(item => item.kind === 'DOCUMENTS' && item.units < 0)
    .reduce((sum, item) => sum - item.units, 0);
}

function jarvisAppliedTopUps(integration: Integration): JarvisTopUp[] {
  const period = jarvisSubscriptionPeriod(integration);
  return (integration.topUpOperations ?? [])
    .filter(operation => operation.status === 'APPLIED' && (integration.jarvisDocumentCycle
      ? operation.cycleId === integration.jarvisDocumentCycle.id
      : integration.jarvisCertificateTerm
      ? new Date(operation.createdAt) >= period.start && new Date(operation.createdAt) < period.end!
      : operation.periodStart === period.key))
    .flatMap(operation => operation.topUps);
}

/** The initial commercial order is visible before payment or external activation. */
export function jarvisPendingInitialTopUps(integration: Integration): JarvisTopUp[] {
  if (!(integration.pendingInitialDocuments > 0)) return [];
  const applied = new Map<string, number>();
  for (const item of jarvisAppliedTopUps(integration)) {
    const key = `${item.code}:${item.units}`;
    applied.set(key, (applied.get(key) ?? 0) + 1);
  }
  return (integration.commercialTopUps ?? []).filter(item => {
    if (item.kind !== 'DOCUMENTS') return false;
    const key = `${item.code}:${item.units}`, count = applied.get(key) ?? 0;
    if (!count) return true;
    applied.set(key, count - 1);
    return false;
  });
}
