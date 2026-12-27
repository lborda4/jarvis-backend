import { AdminService } from './admin.service';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { subscriptionAccess } from '../plan/subscription-access';

const term = { startsAt: '2026-12-16T03:00:00Z', endsAt: '2027-12-16T03:00:00Z', checkedAt: '2026-12-16T12:00:00Z' };
function setup() {
  const integration = {
    id: 'integration', companyId: 'company', provider: IntegrationProvider.JARVIS, active: true,
    credentials: {}, plan: null, jarvisCertificateTerm: null,
    subscriptionStartedAt: new Date('2026-11-01T12:00:00Z'),
    jarvisDocumentCycle: { id: 'existing-cycle', startedAt: '2026-11-01T12:00:00Z' },
    pendingInitialDocuments: 47, topUpOperations: [], commercialTopUps: [],
  } as unknown as Integration;
  const company = { id: 'company', nit: '901485265', name: 'Client', nextPymeToken: 'company-token',
    createdAt: new Date('2026-12-15T12:00:00Z'), integrations: [integration] } as Company;
  const client = { getCertificateTerm: jest.fn().mockResolvedValue(term) };
  const companies = {
    findAllWithIntegrations: async () => [structuredClone(company)],
    findById: async () => structuredClone(company),
    findByNit: jest.fn().mockResolvedValue({ nextPymeToken: 'global-token' }),
  };
  const subscriptions = { resolveIncludedDocumentTypes: () => [], assignPlan: jest.fn(), getSubscription: jest.fn() };
  const integrationRepository = {
    findOne: jest.fn(async ({ where }: { where: { id: string; companyId: string; active: boolean } }) =>
      structuredClone(company.integrations?.find(value => value.id === where.id && value.companyId === where.companyId && value.active === where.active) ?? null)),
    update: jest.fn(async (where: { id: string }, patch: Partial<Integration>) => {
      Object.assign(company.integrations!.find(value => value.id === where.id)!, structuredClone(patch));
    }),
  };
  const manager = { getRepository: (entity: unknown) => entity === Company
    ? { findOne: async () => structuredClone(company) } : integrationRepository };
  const dataSource = { transaction: jest.fn(async (run: (value: typeof manager) => Promise<unknown>) => run(manager)) };
  const makeService = () => new AdminService(dataSource as never, companies as never,
    {} as never, { findAllByCompanyId: async () => structuredClone(company.integrations) } as never,
    subscriptions as never, {} as never, {} as never, client as never);
  return { service: makeService(), makeService, client, company, companies, integration, subscriptions, integrationRepository, dataSource };
}

it('persists a missing certificate and reuses it after restarting without changing the plan or document cycle', async () => {
  const { service, makeService, client, company, integration, subscriptions, integrationRepository } = setup();
  const before = structuredClone(integration);
  const { items } = await service.listCompanies('admin');
  expect(items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(items[0].integrations[0].jarvisCertificateTerm).toEqual(term);
  expect(integrationRepository.update).toHaveBeenCalledWith({ id: 'integration', companyId: company.id }, { jarvisCertificateTerm: term });
  expect(integration).toEqual({ ...before, jarvisCertificateTerm: term });
  const detail = await makeService().companyDetails(company.id);
  expect(detail.company.subscriptionDueDate).toBe('2027-12-15');
  expect(subscriptionAccess(integration, new Date('2026-12-27T12:00:00Z')).expiresAt).toBe(new Date(term.endsAt).toISOString());
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(client.getCertificateTerm).toHaveBeenCalledWith(company.nit, 'company-token');
  expect(subscriptions.assignPlan).not.toHaveBeenCalled();
});

it('uses the global token for the target company NIT when its own token is missing', async () => {
  const { service, client, company, companies, integration } = setup();
  company.nextPymeToken = null;
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(companies.findByNit).toHaveBeenCalledWith('902086460');
  expect(client.getCertificateTerm).toHaveBeenCalledWith(company.nit, 'global-token');
  expect(integration.jarvisCertificateTerm).toEqual(term);
});

it('persists and exposes the certificate for Siigo companies too', async () => {
  const { service, integration } = setup();
  integration.provider = IntegrationProvider.SIIGO;
  const { items } = await service.listCompanies('admin');
  expect(items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(items[0].integrations[0].jarvisCertificateTerm).toEqual(term);
  expect(integration.jarvisCertificateTerm).toEqual(term);
});

it('stores the same company certificate for both active providers in one lookup', async () => {
  const { service, client, company, integration, integrationRepository } = setup();
  company.integrations!.push({ ...integration, id: 'siigo', provider: IntegrationProvider.SIIGO });
  const { items } = await service.listCompanies('admin');
  expect(items[0].integrations.every(value => value.jarvisCertificateTerm?.endsAt === term.endsAt)).toBe(true);
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(integrationRepository.update).toHaveBeenCalledTimes(2);
});

it('preserves a previously stored valid certificate date without querying NextPyme or saving it again', async () => {
  const { service, client, integration, integrationRepository } = setup();
  integration.jarvisCertificateTerm = term;
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
  expect(integrationRepository.update).not.toHaveBeenCalled();
});

it('repairs and persists an invalid stored expiry', async () => {
  const { service, integration } = setup();
  integration.jarvisCertificateTerm = { ...term, endsAt: 'invalid' };
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
  expect(integration.jarvisCertificateTerm).toEqual(term);
});

it.each(['demo', 'bold', 'inactive', 'no-integration'])('does not query certificates for %s', async kind => {
  const { service, client, company, integration } = setup();
  if (kind === 'demo') company.isDemo = true;
  if (kind === 'bold') integration.provider = IntegrationProvider.BOLD;
  if (kind === 'inactive') integration.active = false;
  if (kind === 'no-integration') company.integrations = [];
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBeNull();
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
});

it('keeps dates unknown if neither company nor global authentication is configured', async () => {
  const { service, client, company, companies, integrationRepository } = setup();
  company.nextPymeToken = null;
  companies.findByNit.mockResolvedValue(null);
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBeNull();
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
  expect(integrationRepository.update).not.toHaveBeenCalled();
});

it('keeps the list available on upstream failure without guessing from creation plus billing months', async () => {
  const { service, client, company, integrationRepository } = setup();
  company.billingMonths = 12;
  client.getCertificateTerm.mockRejectedValue(new Error('upstream unavailable'));
  const { items } = await service.listCompanies('admin');
  expect(items[0].subscriptionDueDate).toBeNull();
  expect(items[0].integrations[0].jarvisCertificateTerm).toBeNull();
  expect(integrationRepository.update).not.toHaveBeenCalled();
});

it('does not publish an unpersisted date when the database write fails', async () => {
  const { service, integrationRepository, integration } = setup();
  integrationRepository.update.mockRejectedValue(new Error('database unavailable'));
  const { items } = await service.listCompanies('admin');
  expect(items[0].subscriptionDueDate).toBeNull();
  expect(items[0].integrations[0].jarvisCertificateTerm).toBeNull();
  expect(integration.jarvisCertificateTerm).toBeNull();
});

it('coalesces simultaneous lookups and database writes', async () => {
  const { service, client, integrationRepository } = setup();
  const results = await Promise.all([service.listCompanies('admin'), service.listCompanies('admin')]);
  expect(results.map(value => value.items[0].subscriptionDueDate)).toEqual(['2027-12-15', '2027-12-15']);
  expect(client.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(integrationRepository.update).toHaveBeenCalledTimes(1);
});

it('discards a response if the company connection changes during the request', async () => {
  const { service, client, company, integrationRepository } = setup();
  client.getCertificateTerm.mockImplementation(async () => {
    company.nextPymeToken = 'updated-token';
    return term;
  });
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBeNull();
  expect(integrationRepository.update).not.toHaveBeenCalled();
});

it('preserves a certificate another request saved while NextPyme was being queried', async () => {
  const { service, client, integration, integrationRepository } = setup();
  const newer = { ...term, endsAt: '2028-12-16T03:00:00Z', checkedAt: '2026-12-16T13:00:00Z' };
  client.getCertificateTerm.mockImplementation(async () => {
    integration.jarvisCertificateTerm = newer;
    return term;
  });
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2028-12-15');
  expect(integration.jarvisCertificateTerm).toEqual(newer);
  expect(integrationRepository.update).not.toHaveBeenCalled();
});
