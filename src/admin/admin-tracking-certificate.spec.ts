import { BadGatewayException, BadRequestException, ConflictException, NotFoundException, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminGuard } from './guards/admin.guard';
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
  expect(client.getCertificateTerm).toHaveBeenCalledWith(company.nit, 'global-token');
  expect(subscriptions.assignPlan).not.toHaveBeenCalled();
});

it('uses the Jarvis token for the target NIT even when the target has no token', async () => {
  const { service, client, company, companies, integration } = setup();
  company.nextPymeToken = null;
  expect((await service.listCompanies('admin')).items[0].subscriptionDueDate).toBe('2027-12-15');
  await service.refreshCompanyCertificate(company.id);
  expect(companies.findByNit).toHaveBeenCalledWith('902086460');
  expect(client.getCertificateTerm).toHaveBeenCalledWith(company.nit, 'global-token');
  expect(integration.jarvisCertificateTerm).toEqual(term);
});

it('never falls back to the customer token when the Jarvis token is missing', async () => {
  const { service, client, company, companies } = setup();
  companies.findByNit.mockResolvedValue(null);
  await expect(service.refreshCompanyCertificate(company.id)).rejects.toThrow('JARVIS COLOMBIA');
  expect(client.getCertificateTerm).not.toHaveBeenCalled();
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

it('manually refreshes an existing expiry without reassigning the plan, quotas or document cycle', async () => {
  const f = setup();
  f.integration.jarvisCertificateTerm = { ...term, endsAt: '2027-01-01T15:00:00Z' };
  const before = structuredClone(f.integration);
  const result = await f.service.refreshCompanyCertificate(f.company.id);
  expect(result.company.subscriptionDueDate).toBe('2027-12-15');
  expect(f.integration).toEqual({ ...before, jarvisCertificateTerm: term });
  expect(f.integrationRepository.update).toHaveBeenCalledWith({ id: 'integration', companyId: f.company.id }, { jarvisCertificateTerm: term });
  expect(f.client.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(f.subscriptions.assignPlan).not.toHaveBeenCalled();
  expect((await f.makeService().companyDetails(f.company.id)).company.subscriptionDueDate).toBe('2027-12-15');
  expect(f.client.getCertificateTerm).toHaveBeenCalledTimes(1);
});

it('manually retries immediately after a failed automatic lookup, bypassing the failure cache', async () => {
  const f = setup();
  f.client.getCertificateTerm.mockRejectedValueOnce(new Error('unavailable'));
  expect((await f.service.listCompanies('admin')).items[0].subscriptionDueDate).toBeNull();
  expect((await f.service.refreshCompanyCertificate(f.company.id)).company.subscriptionDueDate).toBe('2027-12-15');
  expect(f.client.getCertificateTerm).toHaveBeenCalledTimes(2);
});

it('performs a new provider lookup for every explicit refresh', async () => {
  const f = setup();
  await f.service.refreshCompanyCertificate(f.company.id);
  const renewed = { ...term, endsAt: '2028-12-16T03:00:00Z' };
  f.client.getCertificateTerm.mockResolvedValueOnce(renewed);
  expect((await f.service.refreshCompanyCertificate(f.company.id)).company.subscriptionDueDate).toBe('2028-12-15');
  expect(f.client.getCertificateTerm).toHaveBeenCalledTimes(2);
  expect(f.integration.jarvisCertificateTerm).toEqual(renewed);
});

it('refreshes Siigo using the Jarvis token and the selected company NIT', async () => {
  const f = setup(); f.integration.provider = IntegrationProvider.SIIGO; f.company.nextPymeToken = ' customer-token-7442 '; f.company.nit = '901987654';
  const result = await f.service.refreshCompanyCertificate(f.company.id);
  expect(result.company.integrations[0].jarvisCertificateTerm).toEqual(term);
  expect(result.company.subscriptionDueDate).toBe('2027-12-15');
  expect(f.client.getCertificateTerm).toHaveBeenCalledWith('901987654', 'global-token');
  expect(f.companies.findByNit).toHaveBeenCalledWith('902086460');
});

it('surfaces a provider error and preserves the saved expiry', async () => {
  const f = setup(); f.integration.jarvisCertificateTerm = term;
  f.client.getCertificateTerm.mockRejectedValue(new BadGatewayException('private response'));
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CERTIFICATE_LOOKUP_FAILED' }) });
  expect(f.integration.jarvisCertificateTerm).toEqual(term);
  expect(f.integrationRepository.update).not.toHaveBeenCalled();
});

it('reports a failed database write without returning a new expiry', async () => {
  const f = setup(); f.integration.jarvisCertificateTerm = term;
  f.integrationRepository.update.mockRejectedValue(new Error('private database failure'));
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CERTIFICATE_SAVE_FAILED' }) });
  expect(f.integration.jarvisCertificateTerm).toEqual(term);
});

it.each(['demo', 'inactive', 'bold', 'no-integration'])('rejects an explicit lookup for %s without calling NextPyme', async kind => {
  const f = setup();
  if (kind === 'demo') f.company.isDemo = true;
  if (kind === 'inactive') f.integration.active = false;
  if (kind === 'bold') f.integration.provider = IntegrationProvider.BOLD;
  if (kind === 'no-integration') f.company.integrations = [];
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toBeInstanceOf(BadRequestException);
  expect(f.client.getCertificateTerm).not.toHaveBeenCalled();
});

it('reports missing company and authentication instead of pretending the refresh succeeded', async () => {
  const missing = setup();
  jest.spyOn(missing.companies, 'findById').mockResolvedValue(null as never);
  await expect(missing.service.refreshCompanyCertificate('missing')).rejects.toBeInstanceOf(NotFoundException);
  const f = setup(); f.company.nextPymeToken = null; f.companies.findByNit.mockResolvedValue(null);
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toBeInstanceOf(BadRequestException);
  expect(f.client.getCertificateTerm).not.toHaveBeenCalled();
});

it('rejects a stale refresh when another request updates the certificate during the lookup', async () => {
  const f = setup();
  const newer = { ...term, endsAt: '2029-12-16T03:00:00Z' };
  f.client.getCertificateTerm.mockImplementation(async () => { f.integration.jarvisCertificateTerm = newer; return term; });
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toBeInstanceOf(ConflictException);
  expect(f.integration.jarvisCertificateTerm).toEqual(newer);
  expect(f.integrationRepository.update).not.toHaveBeenCalled();
});

it('rejects a stale refresh when the connection changes during the lookup', async () => {
  const f = setup();
  f.client.getCertificateTerm.mockImplementation(async () => { f.company.nextPymeToken = 'changed'; return term; });
  await expect(f.service.refreshCompanyCertificate(f.company.id)).rejects.toBeInstanceOf(ConflictException);
  expect(f.integrationRepository.update).not.toHaveBeenCalled();
});

it('exposes the refresh as an admin-only POST bound to the requested company', async () => {
  expect(Reflect.getMetadata(PATH_METADATA, AdminController.prototype.refreshCompanyCertificate)).toBe('companies/:companyId/nextpyme/certificate/refresh');
  expect(Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.refreshCompanyCertificate)).toBe(RequestMethod.POST);
  expect(Reflect.getMetadata(GUARDS_METADATA, AdminController)).toContain(AdminGuard);
  const refreshCompanyCertificate = jest.fn().mockResolvedValue({ company: { id: 'company' } });
  const controller = new AdminController({ refreshCompanyCertificate } as never, {} as never, {} as never);
  await expect(controller.refreshCompanyCertificate('company')).resolves.toEqual({ company: { id: 'company' } });
  expect(refreshCompanyCertificate).toHaveBeenCalledWith('company');
});

it('uses only the Jarvis token, never the customer or integration token', async () => {
  const f = setup();
  f.company.nextPymeToken = ' customer-token-7442 ';
  f.company.nit = '901987654';
  f.integration.credentials = { token_nextpyme: 'different-integration-token' } as never;
  await f.service.refreshCompanyCertificate(f.company.id);
  expect(f.client.getCertificateTerm).toHaveBeenCalledWith('901987654', 'global-token');
  expect(f.companies.findByNit).toHaveBeenCalledWith('902086460');
});

it.each(['AUTHORIZATION', 'NOT_FOUND', 'HTTP_ERROR', 'INVALID_RESPONSE', 'NETWORK_ERROR', 'INVALID_NIT'])('preserves safe certificate failure reason %s without the raw response', async certificateReason => {
  const f = setup();
  f.client.getCertificateTerm.mockRejectedValue(new BadGatewayException({ certificateReason, upstreamStatus: 200, message: 'private-token-and-p12' }));
  try { await f.service.refreshCompanyCertificate(f.company.id); throw new Error('Expected failure'); }
  catch (error) {
    expect(error).toBeInstanceOf(BadGatewayException);
    const response = (error as BadGatewayException).getResponse();
    expect(response).toMatchObject({ code: 'CERTIFICATE_LOOKUP_FAILED', certificateReason, upstreamStatus: 200 });
    expect(JSON.stringify(response)).not.toContain('private-token-and-p12');
  }
});
