import { SHARED_DEMO_COMPANY_ID } from '../../advisor/shared-demo.constants';
import { RegistrationInvitationService } from './registration-invitation.service';
import { newRegistrationToken, registrationTokenHash } from '../helpers/company-registration.helper';
import { buildWelcomeEmail } from '../helpers/welcome-email.helper';
import { Company } from '../../company/entities/company.entity';
import { User } from '../entities/user.entity';
import { UserCompany } from '../entities/user-company.entity';
import { Integration } from '../../integration/entities/integration.entity';
import { IntegrationProvider } from '../../integration/enums/integration-provider.enum';

function setup() {
  const company = { id: 'company', name: 'Empresa', integrations: [] };
  const repository = { findOne: jest.fn().mockResolvedValue(company), save: jest.fn().mockResolvedValue(company) };
  const users = { findOne: jest.fn().mockResolvedValue(null) };
  const query = jest.fn().mockResolvedValue([]);
  const manager = { query, getRepository: jest.fn(entity => entity === User ? users : repository) };
  const db = { ...manager, transaction: jest.fn(async work => work(manager)) };
  const config = { get: jest.fn().mockReturnValue('https://jarvis.example') };
  const mail = { sendWelcome: jest.fn().mockResolvedValue(true) };
  const service = new RegistrationInvitationService(db as never, config as never, mail as never);
  return { service, repository, users, query, manager, db, config, mail };
}
it('envía enlace con token opaco y guarda únicamente el hash con vencimiento', async () => {
  const { service, query, mail } = setup();
  expect((await service.send('company', 'USER@example.com ', 'admin')).status).toBe('SENT');
  const url = new URL(mail.sendWelcome.mock.calls[0][2]);
  const token = url.searchParams.get('token')!;
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(mail.sendWelcome).toHaveBeenCalledWith('user@example.com', 'Empresa', expect.stringContaining('/registro?token='), false);
  const insert = query.mock.calls.find(([sql]) => sql.startsWith('INSERT'))!;
  expect(insert[0]).toContain("interval '72 hours'");
  expect(insert[1]).toContain(registrationTokenHash(token));
  expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  expect(query.mock.calls[0]).toEqual([expect.stringContaining('WHERE company_id=$1 AND email=$2 AND used_at IS NULL'), ['company', 'user@example.com']]);
});

it('bloquea el reenvío de asesores sobre empresas fuera de su cartera', async () => {
  const { service, repository, mail } = setup();
  repository.findOne.mockResolvedValueOnce(null);

  await expect(service.sendForAdvisor('company', 'client@example.com', 'advisor-user', 'advisor-b')).rejects.toThrow('cartera');
  expect(repository.findOne).toHaveBeenCalledWith({
    where: { id: 'company', advisorId: 'advisor-b', isDemo: false },
    lock: { mode: 'pessimistic_write' },
  });
  expect(mail.sendWelcome).not.toHaveBeenCalled();
});

function accountantSetup(provider = IntegrationProvider.JARVIS) {
  const company = { id: 'company', name: 'Empresa', registrationEmail: 'owner@example.com', responsible: { name: 'Persona a cargo' } };
  const companies = { findOne: jest.fn().mockResolvedValue(company), save: jest.fn() };
  const links = { findOne: jest.fn().mockImplementation(async ({ where }) => where.userId === 'owner' ? { userId: 'owner', companyId: 'company' } : null) };
  const users = { findOne: jest.fn().mockResolvedValue(null) };
  const integrations = { findOne: jest.fn().mockResolvedValue({ companyId: 'company', active: true, provider }) };
  const query = jest.fn().mockResolvedValue([]);
  const manager = { query, getRepository: jest.fn(entity => entity === Company ? companies : entity === UserCompany ? links : entity === User ? users : integrations) };
  const db = { ...manager, transaction: jest.fn(async work => work(manager)) };
  const mail = { sendWelcome: jest.fn().mockResolvedValue(true) };
  const service = new RegistrationInvitationService(db as never, { get: () => 'https://jarvis.example' } as never, mail as never);
  return { service, company, companies, links, users, integrations, query, db, mail };
}
it.each([IntegrationProvider.JARVIS, IntegrationProvider.SIIGO])('invita al contador en %s sin modificar el responsable ni invalidar otros destinatarios', async provider => {
  const { service, company, companies, links, integrations, query, mail } = accountantSetup(provider);
  await expect(service.inviteAccountant('owner', 'company', 'ACCOUNTANT@example.com')).resolves.toMatchObject({ status: 'SENT' });
  expect(links.findOne).toHaveBeenCalledWith({ where: { userId: 'owner', companyId: 'company' } });
  expect(integrations.findOne).toHaveBeenCalledWith({ where: expect.arrayContaining([{ companyId: 'company', active: true, provider }]) });
  expect(company.registrationEmail).toBe('owner@example.com');
  expect(company.responsible.name).toBe('Persona a cargo');
  expect(companies.save).not.toHaveBeenCalled();
  expect(query.mock.calls.find(([sql]) => sql.startsWith('UPDATE company_registration_invitations'))).toEqual([expect.stringContaining('AND email=$2 AND used_at IS NULL'), ['company', 'accountant@example.com']]);
  expect(mail.sendWelcome).toHaveBeenCalledWith('accountant@example.com', 'Empresa', expect.stringContaining('/registro?token='), false);
});
it('rechaza invitar desde una empresa ajena o sin empresa activa', async () => {
  const { service, db, mail } = accountantSetup();
  await expect(service.inviteAccountant('intruder', 'company', 'accountant@example.com')).rejects.toThrow('No tienes acceso');
  await expect(service.inviteAccountant('owner', null, 'accountant@example.com')).rejects.toThrow('Selecciona una empresa');
  expect(db.transaction).not.toHaveBeenCalled(); expect(mail.sendWelcome).not.toHaveBeenCalled();
});
it('exige una integración activa de Siigo o Jarvis', async () => {
  const { service, integrations, mail } = accountantSetup(); integrations.findOne.mockResolvedValue(null);
  await expect(service.inviteAccountant('owner', 'company', 'accountant@example.com')).rejects.toThrow('integración activa');
  expect(mail.sendWelcome).not.toHaveBeenCalled();
});
it('avisa si el correo ya tiene acceso, sin reenviar ni cambiar su cuenta', async () => {
  const { service, users, links, db, mail } = accountantSetup();
  users.findOne.mockResolvedValue({ id: 'accountant' });
  links.findOne.mockResolvedValue({ userId: 'accountant', companyId: 'company' });
  await expect(service.inviteAccountant('owner', 'company', 'accountant@example.com')).rejects.toThrow('ya tiene acceso');
  expect(db.transaction).not.toHaveBeenCalled(); expect(mail.sendWelcome).not.toHaveBeenCalled();
});
it('una cuenta existente de otra empresa puede recibir la invitación', async () => {
  const { service, users, mail } = accountantSetup(); users.findOne.mockResolvedValue({ id: 'accountant' });
  await expect(service.inviteAccountant('owner', 'company', 'accountant@example.com')).resolves.toMatchObject({ status: 'SENT' });
  expect(mail.sendWelcome).toHaveBeenCalledWith('accountant@example.com', 'Empresa', expect.stringContaining('/registro?token='), true);
});
it('una invitación principal existente confirma acceso con la contraseña actual', async () => {
  const { service, users, mail } = setup();
  users.findOne.mockResolvedValue({ id: 'existing-user' });
  await expect(service.send('company', 'existing@example.com', 'admin')).resolves.toEqual({
    status: 'SENT',
    message: expect.stringContaining('contraseña actual'),
  });
  expect(mail.sendWelcome).toHaveBeenCalledWith(
    'existing@example.com',
    'Empresa',
    expect.stringContaining('/registro?token='),
    true,
  );
});
it('al cambiar el destinatario principal revoca su enlace previo y conserva los de otros correos', async () => {
  const { service, query, companies } = accountantSetup();
  await service.send('company', 'newowner@example.com', 'admin');
  expect(query.mock.calls[0][1]).toEqual(['company', 'owner@example.com']);
  expect(query.mock.calls[1][1]).toEqual(['company', 'newowner@example.com']);
  expect(companies.save).toHaveBeenCalledWith(expect.objectContaining({ registrationEmail: 'newowner@example.com' }));
});
it('informa fallo de entrega sin fingir que se envió', async () => {
  const { service, mail } = setup(); mail.sendWelcome.mockResolvedValue(false);
  expect((await service.send('company', 'user@example.com', 'admin')).status).toBe('FAILED');
});
it('sin URL pública no genera invitación ni intenta enviar', async () => {
  const { service, config, query, mail } = setup(); config.get.mockReturnValue('');
  expect((await service.send('company', 'user@example.com', 'admin')).status).toBe('FAILED');
  expect(query).not.toHaveBeenCalled(); expect(mail.sendWelcome).not.toHaveBeenCalled();
});
it('rechaza enlaces vencidos, consumidos o inexistentes con el mismo mensaje', async () => {
  const { service } = setup();
  await expect(service.resolve(newRegistrationToken().token)).rejects.toThrow('no es válido');
  await expect(service.resolve('INVITE123')).rejects.toThrow('no es válido');
});
it('bloquea el enlace en la transacción de registro y filtra expiración y uso', async () => {
  const { service, query, manager } = setup();
  query.mockResolvedValue([{ id: 'invite', company_id: 'company', email: 'user@example.com' }]);
  await expect(service.resolve(newRegistrationToken().token, manager as never)).resolves.toMatchObject({ invitationId: 'invite', email: 'user@example.com' });
  expect(query.mock.calls[0][0]).toContain('used_at IS NULL AND expires_at > now() FOR UPDATE');
});
it('escapa el contenido dinámico del correo de bienvenida', () => {
  const email = buildWelcomeEmail('<Empresa & socios>', 'https://jarvis.example/registro?token=test&x="value"');
  expect(email.html).toContain('&lt;Empresa &amp; socios&gt;');
  expect(email.html).not.toContain('<Empresa & socios>');
  expect(email.html).toContain('72 horas');
  expect(email.text).toContain('https://jarvis.example/registro?token=');
});
it('personaliza el correo para confirmar una empresa con una cuenta existente', () => {
  const email = buildWelcomeEmail('Empresa Nueva', 'https://jarvis.example/registro?token=test', true);
  expect(email.subject).toBe('Confirma el acceso a tu nueva empresa en Jarvis');
  expect(email.text).toContain('contraseña actual');
  expect(email.html).toContain('Confirmar acceso');
  expect(email.html).toContain('No crearemos una contraseña nueva');
});

it('simulates demo invitations without creating registration tokens or sending real messages',async()=>{
  const f=setup();
  await expect(f.service.send(SHARED_DEMO_COMPANY_ID,'demo@example.test','advisor')).resolves.toMatchObject({status:'SENT'});
  expect(f.db.transaction).not.toHaveBeenCalled();expect(f.mail.sendWelcome).not.toHaveBeenCalled();
});

function limitedAccountants() {
  const f=accountantSetup(); const recipients=new Map<string,Set<string>>();
  f.query.mockImplementation(async (sql:string,args:any[]=[])=>{
    const emails=recipients.get(args[0]) ?? new Set<string>();
    if(sql.startsWith('SELECT email FROM company_accountant_invite_recipients'))return [...emails].map(email=>({email}));
    if(sql.startsWith('INSERT INTO company_accountant_invite_recipients')){emails.add(args[1]);recipients.set(args[0],emails);}
    return [];
  });
  return {...f,recipients};
}
it('permite dos correos distintos, bloquea el tercero y permite reenviar sin consumir otro cupo',async()=>{
  const f=limitedAccountants();
  await f.service.inviteAccountant('owner','company','ONE@example.com');
  await f.service.inviteAccountant('owner','company','two@example.com');
  await expect(f.service.inviteAccountant('owner','company','three@example.com')).rejects.toThrow('dos correos distintos');
  expect(f.mail.sendWelcome).toHaveBeenCalledTimes(2);
  await expect(f.service.inviteAccountant('owner','company','one@example.com')).resolves.toMatchObject({status:'SENT'});
  expect(f.mail.sendWelcome).toHaveBeenCalledTimes(3);
  expect(await f.service.accountantInvitations('owner','company')).toEqual({limit:2,remaining:0,emails:['one@example.com','two@example.com']});
  expect(f.companies.findOne).toHaveBeenCalledWith(expect.objectContaining({lock:{mode:'pessimistic_write'}}));
});
it('serializa invitaciones simultáneas de una empresa antes de reservar destinatarios',async()=>{
  const f=limitedAccountants();let tail=Promise.resolve();
  f.db.transaction.mockImplementation(work=>{const next=tail.then(()=>work(f.db as never));tail=next.catch(()=>{});return next;});
  const results=await Promise.allSettled(['a','b','c'].map(email=>f.service.inviteAccountant('owner','company',email+'@example.com')));
  expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(2);
  expect(f.mail.sendWelcome).toHaveBeenCalledTimes(2);
  expect(f.recipients.get('company')?.size).toBe(2);
});
it('no revela los invitados de otra empresa y mantiene el cupo aislado por empresa',async()=>{
  const f=limitedAccountants();
  await expect(f.service.accountantInvitations('intruder','company')).rejects.toThrow('No tienes acceso');
  expect(f.query).not.toHaveBeenCalled();
  f.recipients.set('other',new Set(['a@example.com','b@example.com']));
  expect(await f.service.accountantInvitations('owner','company')).toEqual({limit:2,remaining:2,emails:[]});
});
it('la demo aplica el límite sin generar enlaces de registro ni enviar correos reales',async()=>{
  const f=limitedAccountants();
  for(const email of ['one','two'])await f.service.inviteAccountant('owner',SHARED_DEMO_COMPANY_ID,email+'@example.com');
  await expect(f.service.inviteAccountant('owner',SHARED_DEMO_COMPANY_ID,'third@example.com')).rejects.toThrow('dos correos distintos');
  expect(f.mail.sendWelcome).not.toHaveBeenCalled();
  expect(f.query.mock.calls.some(([sql])=>sql.startsWith('INSERT INTO company_registration_invitations'))).toBe(false);
});
