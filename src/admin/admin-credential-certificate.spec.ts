
jest.mock('../integration/jarvis/helpers/jarvis-billing-operation', () => ({ withBillingOperation: (_db: unknown, _id: string, _kind: string, work: () => Promise<unknown>) => work() }));
import { AdminService } from './admin.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { subscriptionAccess } from '../plan/subscription-access';

const term = { startsAt: '2026-01-01T15:00:00Z', endsAt: '2027-01-01T15:00:00Z', checkedAt: '2026-12-16T15:00:00Z' };
function setup() {
  const integration: any = { id: 'integration', provider: 'JARVIS', active: true, credentials: { id_software: 'software' }, plan: null,
    subscriptionStartedAt: new Date('2026-01-10T15:00:00Z'), jarvisDocumentCycle: { id: 'cycle', startedAt: '2026-01-10T15:00:00Z' }, topUpOperations: [{ id: 'topup', status: 'APPLIED', cycleId: 'cycle' }], createdAt: new Date('2026-01-01T15:00:00Z') };
  const company: any = { id: 'client', nit: '901485265', advisorId: 'advisor', nextPymeToken: 'old-token', createdAt: new Date('2026-01-01T15:00:00Z'), integrations: [integration] };
  const companies = { findOne: jest.fn(async () => company), save: jest.fn(async value => value) };
  const integrations = { find: jest.fn(async () => [integration]), save: jest.fn(async value => value) };
  const manager: any = { query: jest.fn(async () => []), getRepository: (entity: unknown) => entity === Company ? companies : entity === Integration ? integrations : null };
  const db: any = { transaction: (work: any) => work(manager) };
  const nextPyme = { getCertificateTerm: jest.fn().mockResolvedValue(term), configureProductionEnvironment: jest.fn(), configureBillingEnvironment: jest.fn() };
  const subscriptions = { resolveIncludedDocumentTypes: () => [], assignPlan: jest.fn() };
  const service = new AdminService(db, { findById: async () => company, findByNit: async () => ({ nextPymeToken: 'global-token' }) } as never, {} as never, {} as never, subscriptions as never, {} as never, {} as never, nextPyme as never);
  return { service, company, integration, companies, integrations, nextPyme, subscriptions };
}

it.each(['token', 'software', 'advisor'])('persists the certificate when saving %s and exposes it to the customer access response', async field => {
  const f = setup();
  const cycle = structuredClone(f.integration.jarvisDocumentCycle);
  const operations = structuredClone(f.integration.topUpOperations);
  const startedAt = f.integration.subscriptionStartedAt;
  if (field === 'token') await f.service.updateNextPymeToken('client', { nextPymeToken: ' new-token ' }, 'admin');
  if (field === 'software') await f.service.updateIdSoftware('client', { idSoftware: ' new-software ' }, 'admin');
  if (field === 'advisor') await f.service.updateAdvisorClientCredentials('client', 'advisor', { nextPymeToken: 'new-token', idSoftware: 'new-software' });
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith('901485265', 'global-token');
  expect(f.integrations.save).toHaveBeenCalledWith(expect.objectContaining({ jarvisCertificateTerm: term }));
  expect(subscriptionAccess(f.integration, new Date('2026-12-25T15:00:00Z'))).toMatchObject({ expiresAt: new Date(term.endsAt).toISOString(), expired: false, daysRemaining: 7 });
  expect(subscriptionAccess(f.integration, new Date(term.endsAt))).toMatchObject({ expiresAt: new Date(term.endsAt).toISOString(), expired: true, canWrite: false });
  expect(f.integration.jarvisDocumentCycle).toEqual(cycle);
  expect(f.integration.topUpOperations).toEqual(operations);
  expect(f.integration.subscriptionStartedAt).toBe(startedAt);
  expect(f.subscriptions.assignPlan).not.toHaveBeenCalled();
});

it.each(['token', 'software', 'advisor'])('does not persist credentials or a guessed expiry if the certificate lookup fails (%s)', async field => {
  const f = setup();
  f.nextPyme.getCertificateTerm.mockRejectedValue(new Error('unavailable'));
  const work = field === 'token' ? f.service.updateNextPymeToken('client', { nextPymeToken: 'new-token' }, 'admin')
    : field === 'software' ? f.service.updateIdSoftware('client', { idSoftware: 'new-software' }, 'admin')
    : f.service.updateAdvisorClientCredentials('client', 'advisor', { nextPymeToken: 'new-token', idSoftware: 'new-software' });
  await expect(work).rejects.toThrow('No se guardó la configuración');
  expect(f.companies.save).not.toHaveBeenCalled();
  expect(f.integrations.save).not.toHaveBeenCalled();
});

it.each(['JARVIS', 'SIIGO'])('fetches and saves expiry on the first token save without software ID (%s)', async provider => {
  const f = setup(); f.integration.provider = provider; f.integration.credentials = {}; f.company.nextPymeToken = null;
  await f.service.updateNextPymeToken('client', { nextPymeToken: 'new-customer-token' }, 'admin');
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith('901485265', 'global-token');
  expect(f.company.nextPymeToken).toBe('new-customer-token');
  expect(f.integration.jarvisCertificateTerm).toEqual(term);
  expect(f.integrations.save).toHaveBeenCalledWith(expect.objectContaining({ jarvisCertificateTerm: term }));
});

it('fetches expiry when an advisor saves the first token without software ID', async () => {
  const f = setup(); f.integration.provider = 'SIIGO'; f.integration.credentials = {}; f.company.nextPymeToken = null;
  await f.service.updateAdvisorClientCredentials('client', 'advisor', { nextPymeToken: 'new-customer-token' });
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith('901485265', 'global-token');
  expect(f.integration.jarvisCertificateTerm).toEqual(term);
});

it('does not query certificates when the customer token is removed', async () => {
  const f = setup(); f.integration.jarvisCertificateTerm = term;
  await f.service.updateNextPymeToken('client', { nextPymeToken: null }, 'admin');
  expect(f.integration.jarvisCertificateTerm).toBeNull();
  expect(f.nextPyme.getCertificateTerm).not.toHaveBeenCalled();
});
