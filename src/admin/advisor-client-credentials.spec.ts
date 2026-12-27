import { AdminService } from './admin.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
jest.mock('../integration/jarvis/helpers/jarvis-billing-operation', () => ({ withBillingOperation: jest.fn(async (_db, _id, _kind, work) => work()) }));

function setup() {
  const integration: any = { id: 'integration', provider: 'JARVIS', active: true, credentials: { id_software: 'old-id', other: 'preserved' } };
  const company: any = { id: 'client', advisorId: 'owner', isDemo: false, nextPymeToken: 'private-existing-token', integrations: [integration] };
  const companies = { findOne: jest.fn(async () => company), save: jest.fn(async value => value) };
  const integrations = { find: jest.fn(async () => [integration]), save: jest.fn(async value => value) };
  const query = jest.fn(async () => [] as any[]);
  const manager: any = { query, getRepository: entity => entity === Company ? companies : entity === Integration ? integrations : null };
  const db: any = { transaction: work => work(manager) };
  const nextPyme = { getCertificateTerm: jest.fn().mockResolvedValue({ startsAt: '2026-01-01T15:00:00Z', endsAt: '2027-01-01T15:00:00Z', checkedAt: '2026-12-16T15:00:00Z' }), configureProductionEnvironment: jest.fn().mockResolvedValue({ success: true }), configureBillingEnvironment: jest.fn().mockResolvedValue({ success: true }) };
  const service = new AdminService(db, { findById: jest.fn(async () => company), findByNit: jest.fn(async () => ({ nextPymeToken: 'global-token' })) } as never, {} as never, {} as never, {} as never, {} as never, {} as never, nextPyme as never);
  return { service, company, integration, companies, integrations, nextPyme, query };
}
it('exposes only credential status and the software ID to the assigned advisor', async () => {
  const f = setup();
  const result = await f.service.advisorClientCredentials('client', 'owner');
  expect(result).toEqual({ hasNextPymeToken: true, nextPymeTokenHint: '**oken', idSoftware: 'old-id' });
  expect(JSON.stringify(result)).not.toContain('private-existing-token');
});
it.each([
  ['secret-1234', '**1234'], [' secret-ABCD ', '**ABCD'], ['1234', '**'], ['12', '**'], ['', null], [null, null],
])('devuelve solo la terminación enmascarada del token (%s)', async (token, hint) => {
  const f = setup(); f.company.nextPymeToken = token;
  const result = await f.service.advisorClientCredentials('client', 'owner');
  expect(result.nextPymeTokenHint).toBe(hint);
  expect(result).not.toHaveProperty('nextPymeToken');
  if (token?.trim()) expect(JSON.stringify(result)).not.toContain(`"${token.trim()}"`);
});
it('rejects other advisors and demo companies before writing or calling NextPyme', async () => {
  const f = setup();
  await expect(f.service.updateAdvisorClientCredentials('client', 'other', { nextPymeToken: 'new' })).rejects.toThrow('cartera');
  f.company.isDemo = true;
  await expect(f.service.advisorClientCredentials('client', 'owner')).rejects.toThrow('cartera');
  expect(f.companies.findOne).not.toHaveBeenCalled();
  expect(f.nextPyme.configureProductionEnvironment).not.toHaveBeenCalled();
});
it('preserves the token when blank and changes only the requested software ID', async () => {
  const f = setup();
  await f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: ' ', idSoftware: ' new-id ' });
  expect(f.company.nextPymeToken).toBe('private-existing-token');
  expect(f.integration.credentials).toEqual({ id_software: 'new-id', other: 'preserved' });
  expect(f.companies.save).not.toHaveBeenCalled();
  expect(f.nextPyme.configureProductionEnvironment).not.toHaveBeenCalled();
});
it.each([1, 2])('validates a new token in its current billing environment %s before saving', async environment => {
  const f = setup(); f.query.mockResolvedValue([{ configuration: { current: environment } }]);
  const result = await f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: ' new-private-token ', idSoftware: 'new-id' });
  if (environment === 2) expect(f.nextPyme.configureBillingEnvironment).toHaveBeenCalledWith(2, 'new-private-token');
  else expect(f.nextPyme.configureProductionEnvironment).toHaveBeenCalledWith('new-private-token');
  expect(f.company.nextPymeToken).toBe('new-private-token');
  expect(JSON.stringify(result)).not.toContain('private-token');
});
it('rechecks the owner under lock before touching provider credentials', async () => {
  const f = setup(); f.companies.findOne.mockResolvedValueOnce(null);
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: 'new' })).rejects.toThrow('cartera');
  expect(f.companies.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'client', advisorId: 'owner', isDemo: false }, lock: { mode: 'pessimistic_write' } }));
  expect(f.nextPyme.configureProductionEnvironment).not.toHaveBeenCalled();
});
it('does not persist fields when NextPyme rejects the new token', async () => {
  const f = setup(); f.nextPyme.configureProductionEnvironment.mockRejectedValueOnce(new Error('Rejected'));
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: 'new', idSoftware: 'new' })).rejects.toThrow('Rejected');
  expect(f.companies.save).not.toHaveBeenCalled(); expect(f.integrations.save).not.toHaveBeenCalled();
});
it('validates editable field types and lengths', async () => {
  const f = setup();
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { idSoftware: 123 } as never)).rejects.toThrow('Revisa');
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: 'x'.repeat(8193) })).rejects.toThrow('Revisa');
});

it('guarda el correo de bienvenida del cliente propio sin modificar credenciales ni enviar correos', async () => {
  const f = setup(); f.company.registrationEmail = 'anterior@example.com';
  await f.service.updateAdvisorClientCredentials('client', 'owner', { registrationEmail: ' NUEVO@Example.com ' });
  expect(f.company.registrationEmail).toBe('nuevo@example.com');
  expect(f.company.advisorId).toBe('owner');
  expect(f.company.nextPymeToken).toBe('private-existing-token');
  expect(f.integration.credentials).toEqual({ id_software: 'old-id', other: 'preserved' });
  expect(f.companies.save).toHaveBeenCalledWith(f.company);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('company_registration_invitations'), ['client', 'anterior@example.com']);
  expect(f.nextPyme.configureProductionEnvironment).not.toHaveBeenCalled();
  expect(f.integrations.save).not.toHaveBeenCalled();
});
it('no cambia el correo de clientes ajenos ni si la asignación cambió durante la operación', async () => {
  const f = setup(); f.company.registrationEmail = 'original@example.com';
  await expect(f.service.updateAdvisorClientCredentials('client', 'other', { registrationEmail: 'nuevo@example.com' })).rejects.toThrow('cartera');
  f.companies.findOne.mockResolvedValueOnce(null);
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { registrationEmail: 'nuevo@example.com' })).rejects.toThrow('cartera');
  expect(f.company.registrationEmail).toBe('original@example.com');
  expect(f.companies.save).not.toHaveBeenCalled(); expect(f.query).not.toHaveBeenCalled();
});
it.each(['inválido', '', null, 123, 'a'.repeat(255) + '@example.com'])('rechaza correos de bienvenida inválidos: %j', async registrationEmail => {
  const f = setup();
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { registrationEmail } as never)).rejects.toThrow('correo');
  expect(f.companies.save).not.toHaveBeenCalled(); expect(f.query).not.toHaveBeenCalled();
});
it('conserva invitaciones cuando el correo no cambia y no guarda un correo si NextPyme rechaza otro campo', async () => {
  const f = setup(); f.company.registrationEmail = 'original@example.com';
  await f.service.updateAdvisorClientCredentials('client', 'owner', { registrationEmail: 'original@example.com' });
  expect(f.query).not.toHaveBeenCalled();
  f.nextPyme.configureProductionEnvironment.mockRejectedValueOnce(new Error('Rejected'));
  await expect(f.service.updateAdvisorClientCredentials('client', 'owner', { nextPymeToken: 'new', registrationEmail: 'nuevo@example.com' })).rejects.toThrow('Rejected');
  expect(f.company.registrationEmail).toBe('original@example.com');
});
