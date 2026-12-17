import { sessionBillingStatus } from './session-billing-status';
import { PlanSubscriptionService } from './plan-subscription.service';
import type { Integration } from '../integration/entities/integration.entity';
import type { PlanSubscriptionSnapshot } from './plan-subscription.service';

const now = new Date('2026-12-16T15:00:00Z');
const resolution = { prefix: 'FV', formNumber: '187600000001', dateTo: '2026-12-26', dateFrom: '2025-12-26', fromNumber: 1, toNumber: 100, nextConsecutive: 99, documentTypeLabel: 'Factura electrónica', technicalKey: 'private-key' };
const integration = () => ({ id: 'integration', companyId: 'company', active: true, provider: 'JARVIS', subscriptionStatus: 'ACTIVE', createdAt: now,
  jarvisCertificateTerm: { startsAt: '2025-12-26T15:00:00Z', endsAt: '2026-12-26T15:00:00Z', checkedAt: now.toISOString() },
  credentials: { token_nextpyme: 'private-token', id_software: 'private-software', resolutions: { electronic_invoice: resolution, support_document: { ...resolution, prefix: 'DS' }, credit_note: { ...resolution, prefix: 'NC' } } },
  plan: { id: 'plan', documentLimit: 100 }, includedDocumentTypes: [] } as unknown as Integration);
const subscription = { status: 'ACTIVE', documentLimit: 100, documentsUsed: 94, remaining: 6, plan: { id: 'plan' } } as PlanSubscriptionSnapshot;

it('returns selected resolutions, stored certificate and balances with a strict public allowlist', () => {
  const status = sessionBillingStatus('company', [{ integration: integration(), subscription }], now);
  expect(status.access[0]).toMatchObject({ expiresAt: '2026-12-26T15:00:00.000Z', daysRemaining: 10, canWrite: true });
  expect(status.resolutions.map(item => item.prefix)).toEqual(['FV', 'DS']);
  expect(status.documents).toEqual([{ provider: 'JARVIS', documentLimit: 100, documentsUsed: 94, remaining: 6 }]);
  expect(JSON.stringify(status)).not.toMatch(/private|credentials|technicalKey|id_software|NC/);
});

it('does not expose inactive integrations, foreign companies or non-billing providers', () => {
  const current = integration();
  const rows = [{ ...current, active: false }, { ...current, companyId: 'foreign' }, { ...current, provider: 'BOLD' }].map(value => ({ integration: value as Integration, subscription }));
  expect(sessionBillingStatus('company', rows, now)).toMatchObject({ access: [], documents: [], resolutions: [] });
});

it('keeps missing expiry dates unknown instead of calculating them from plan creation', () => {
  const current = integration(); current.jarvisCertificateTerm = null;
  expect(sessionBillingStatus('company', [{ integration: current, subscription }], now).access[0].expiresAt).toBeNull();
});

it('builds the login snapshot from existing counters without a second subscription lookup', async () => {
  jest.useFakeTimers(); jest.setSystemTime(now);
  try {
    const current = integration();
    const qb = (count: number): any => { const value: any = { getCount: jest.fn().mockResolvedValue(count) }; for (const key of ['where', 'andWhere']) value[key] = jest.fn(() => value); return value; };
    const integrations = { findAllByCompanyId: jest.fn().mockResolvedValue([current]), findByCompanyAndProviderWithPlan: jest.fn() };
    const electronic = { createQueryBuilder: () => qb(3), query: jest.fn().mockResolvedValue([{ used: 0 }]) };
    const service = new PlanSubscriptionService({} as never, integrations as never, electronic as never, { createQueryBuilder: () => qb(90) } as never, { createQueryBuilder: () => qb(1) } as never);
    const result = await service.getSessionBillingStatus('company');
    expect(result.documents[0]).toMatchObject({ documentLimit: 100, documentsUsed: 94, remaining: 6 });
    expect(integrations.findAllByCompanyId).toHaveBeenCalledWith('company');
    expect(integrations.findByCompanyAndProviderWithPlan).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

it('uses stored token-account expiration and suspension consistently, including when there is no expiry', () => {
  const current = integration(); current.provider = 'SIIGO' as never;
  const active = { ...subscription, expiresAt: '2026-12-20T15:00:00Z' };
  expect(sessionBillingStatus('company', [{ integration: current, subscription: active }], now).access[0]).toMatchObject({ daysRemaining: 4, expiresAt: active.expiresAt, canWrite: true });
  const suspended = { ...subscription, status: 'SUSPENDED' as never };
  current.jarvisCertificateTerm = null;
  expect(sessionBillingStatus('company', [{ integration: current, subscription: suspended }], now).access[0]).toMatchObject({ expiresAt: null, canWrite: false, status: 'SUSPENDED' });
});
