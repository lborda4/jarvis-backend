import { AdminService } from './admin.service';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import type { Company } from '../company/entities/company.entity';
import type { Integration } from '../integration/entities/integration.entity';

const term = { startsAt: '2026-12-16T03:00:00Z', endsAt: '2027-12-16T03:00:00Z', checkedAt: '2026-12-16T12:00:00Z' };
function setup() {
  const integration = { id: 'integration', provider: IntegrationProvider.JARVIS, active: true, credentials: {}, plan: null, jarvisCertificateTerm: null } as unknown as Integration;
  const company = { id: 'company', nit: '901485265', name: 'Client', nextPymeToken: 'company-token', createdAt: new Date('2026-12-15T12:00:00Z'), integrations: [integration] } as Company;
  const client = { getCertificateTerm: jest.fn().mockResolvedValue(term) };
  const subscriptions = { resolveIncludedDocumentTypes: () => [], assignPlan: jest.fn(), getSubscription: jest.fn() };
  const service = new AdminService({} as never, { findAllWithIntegrations: async () => [company], findById: async () => company } as never,
    {} as never, { findAllByCompanyId: async () => [integration] } as never, subscriptions as never, {} as never, {} as never, client as never);
  return { service, client, company, integration, subscriptions };
}

it('completes missing dates from NextPyme in list and detail without changing persisted subscriptions or document cycles', async () => {
  const { service, client, company, integration, subscriptions } = setup();
  const before = structuredClone(integration);
  const { items } = await service.listCompanies('admin');
  const detail = await service.companyDetails(company.id);
  expect(items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(items[0].integrations[0].jarvisCertificateTerm).toEqual(term);
  expect(detail.company.subscriptionDueDate).toBe('2027-12-15');
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(client.getCertificateTerm).toHaveBeenCalledWith(company.nit, 'company-token');
  expect(integration).toEqual(before);
  expect(subscriptions.assignPlan).not.toHaveBeenCalled();
});

it('preserves a previously stored valid certificate date without querying NextPyme', async () => {
  const { service, client, integration } = setup();
  integration.jarvisCertificateTerm = term;
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
});

it('recovers an invalid stored expiry instead of returning a blank date', async () => {
  const { service, integration } = setup();
  integration.jarvisCertificateTerm = { ...term, endsAt: 'invalid' };
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
});

it.each(['without-token', 'demo', 'siigo', 'inactive'])('does not query certificates for %s', async kind => {
  const { service, client, company, integration } = setup();
  if (kind === 'without-token') company.nextPymeToken = null;
  if (kind === 'demo') company.isDemo = true;
  if (kind === 'siigo') integration.provider = IntegrationProvider.SIIGO;
  if (kind === 'inactive') integration.active = false;
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBeNull();
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
});

it('keeps the list available and dates unknown on upstream failure, without falling back to creation plus billing months', async () => {
  const { service, client, company } = setup();
  company.billingMonths = 12;
  client.getCertificateTerm.mockRejectedValue(new Error('upstream unavailable'));
  const { items } = await service.listCompanies('admin');
  expect(items[0].subscriptionDueDate).toBeNull();
  expect(items[0].integrations[0].jarvisCertificateTerm).toBeNull();
});

it('coalesces simultaneous requests but refreshes when the company connection changes', async () => {
  const { service, client, company } = setup();
  await Promise.all([service.listCompanies('admin'), service.listCompanies('admin')]);
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(1);
  company.nextPymeToken = 'new-company-token';
  await service.listCompanies('admin');
  expect(client.getCertificateTerm).toHaveBeenLastCalledWith(company.nit, 'new-company-token');
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(2);
});
