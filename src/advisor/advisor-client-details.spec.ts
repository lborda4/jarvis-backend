import { AdvisorPortalService } from './advisor-portal.service';
import { Company } from '../company/entities/company.entity';

function setup() {
  const companies: any[] = [
    { id: 'own', advisorId: 'advisor', isDemo: false, nextPymeToken: 'private-token', commercialActivity: [{ id: 'payment', kind: 'PAYMENT', amountCop: 139900 }, { id: 'note', kind: 'COMMENT', text: 'Nota interna' }] },
    { id: 'other', advisorId: 'another', isDemo: false },
    { id: 'demo', advisorId: 'advisor', isDemo: true },
  ];
  const findOne = jest.fn(async ({ where }) => companies.find(item => item.id === where.id && item.advisorId === where.advisorId && item.isDemo === where.isDemo) ?? null);
  const db: any = { getRepository: entity => entity === Company ? { findOne } : null };
  const summary = { id: 'own', name: 'Cliente', nextPymeToken: null, technicalKey: null, inviteCode: '', idSoftware: null, integrations: [] };
  const admin = { advisorCompanySummary: jest.fn(async () => summary) };
  const sales = { report: jest.fn(async () => ({ pending: [{ id: 'pending', companyId: 'own' }], paid: [] })) };
  const service = new AdvisorPortalService(db, admin as never, sales as never, {} as never);
  return { service, findOne, admin, sales };
}
it('reuses the sanitized admin company summary and scopes payments to this advisor and company', async () => {
  const f = setup(); const result = await f.service.clientDetails('own', 'advisor');
  expect(f.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'own', advisorId: 'advisor', isDemo: false } }));
  expect(f.admin.advisorCompanySummary).toHaveBeenCalledTimes(1);
  expect(f.sales.report).toHaveBeenCalledWith(undefined, 'advisor', 'own');
  expect(result.activity).toEqual([{ id: 'payment', kind: 'PAYMENT', amountCop: 139900 }]);
  expect(result.payments.pending).toEqual([{ id: 'pending', companyId: 'own' }]);
  expect(JSON.stringify(result)).not.toContain('private-token');
  expect(JSON.stringify(result)).not.toContain('Nota interna');
});
it.each(['other', 'demo', 'missing'])('rejects access to %s before retrieving company details or payments', async companyId => {
  const f = setup();
  await expect(f.service.clientDetails(companyId, 'advisor')).rejects.toThrow('cartera');
  expect(f.admin.advisorCompanySummary).not.toHaveBeenCalled(); expect(f.sales.report).not.toHaveBeenCalled();
});
