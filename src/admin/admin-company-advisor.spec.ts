import { AdminService } from './admin.service';
import { Company } from '../company/entities/company.entity';
import { Advisor } from '../auth/entities/advisor.entity';
import { UserRole } from '../auth/enums/user-role.enum';

const oldAdvisor = '10000000-0000-4000-8000-000000000001';
const newAdvisor = '10000000-0000-4000-8000-000000000002';
function setup() {
  const company: any = { id: 'client', name: 'Empresa', advisorId: oldAdvisor, commercial: 'Anterior', isDemo: false,
    commercialActivity: [{ id: 'payment', kind: 'PAYMENT' }], integrations: [{ id: 'plan' }] };
  const target = { id: newAdvisor, user: { name: 'Ana', role: UserRole.ADVISOR, active: true } };
  const save = jest.fn(async value => value);
  const companyRepo = { findOne: jest.fn(async () => company), save };
  const advisorRepo = { findOne: jest.fn(async ({ where }) => where.id === newAdvisor ? target : null) };
  const manager = { getRepository: jest.fn(entity => { if (entity === Company) return companyRepo; if (entity === Advisor) return advisorRepo; throw Error('Assignment must not change sales, memberships or payments'); }) };
  const db = { transaction: async work => work(manager) };
  const service = new AdminService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  jest.spyOn(service, 'companyDetails').mockImplementation(async () => ({ company, activity: company.commercialActivity }));
  return { service, company, save, target, companyRepo, advisorRepo };
}
it('edita contacto y comercial en la misma transacción conservando pagos y planes', async () => {
  const f = setup(), activity = f.company.commercialActivity, integrations = f.company.integrations;
  const result = await f.service.updateCompanyProfile('client', { name: 'Empresa', advisorId: newAdvisor, expectedAdvisorId: oldAdvisor, commercial: 'Nombre falsificado', responsible: { name: 'Contacto', phone: '3105551234', email: '' } });
  expect(result.company).toMatchObject({ advisorId: newAdvisor, commercial: 'Ana', responsible: { name: 'Contacto' } });
  expect(f.company.commercialActivity).toBe(activity); expect(f.company.integrations).toBe(integrations);
  expect(f.companyRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
  expect(f.save).toHaveBeenCalledTimes(1);
});
it('permite quitar el comercial y conserva el historial', async () => {
  const f = setup();
  await f.service.updateCompanyProfile('client', { name: 'Empresa', advisorId: null, expectedAdvisorId: oldAdvisor });
  expect(f.company).toMatchObject({ advisorId: null, commercial: null });
  expect(f.company.commercialActivity).toHaveLength(1); expect(f.advisorRepo.findOne).not.toHaveBeenCalled();
});
it('rechaza asignaciones que cambiaron desde que se abrió el cliente', async () => {
  const f = setup();
  await expect(f.service.updateCompanyProfile('client', { name: 'Empresa', advisorId: newAdvisor, expectedAdvisorId: null })).rejects.toThrow('cambió');
  expect(f.save).not.toHaveBeenCalled(); expect(f.company.advisorId).toBe(oldAdvisor);
});
it('rechaza comerciales inexistentes, usuarios que no son comerciales y empresas demo', async () => {
  for (const kind of ['missing', 'not-advisor', 'demo', 'invalid']) {
    const f = setup();
    if (kind === 'not-advisor') f.target.user.role = UserRole.USER;
    if (kind === 'demo') f.company.isDemo = true;
    const id = kind === 'missing' ? oldAdvisor : kind === 'invalid' ? 'incorrect' : newAdvisor;
    await expect(f.service.updateCompanyProfile('client', { name: 'Empresa', advisorId: id, expectedAdvisorId: oldAdvisor })).rejects.toThrow();
    expect(f.save).not.toHaveBeenCalled();
  }
});
