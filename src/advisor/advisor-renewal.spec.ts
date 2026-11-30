import { AdminService } from '../admin/admin.service';
import { AdvisorSalesService } from './advisor-sales.service';
import { Plan } from '../plan/entities/plan.entity';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { AdvisorSale } from './advisor-sale.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { companyTrackingDueDate } from '../admin/company-tracking';

function setup() {
  const company: any = { id: 'client', advisorId: 'owner', name: 'Cliente', nit: '900', createdAt: new Date('2025-11-20T12:00:00Z'), billingMonths: 12, billingCycle: 'ANNUAL', nextPymeToken: null };
  const plan: any = { id: 'plan', code: 'initial', name: 'Plan', provider: IntegrationProvider.JARVIS, commissionClass: 'BASIC', documentLimit: 50,
    commercialTerms: { priceCop: 139900, billingMonths: 12, modules: ['BILLING'], employeeLimit: null } };
  const integration: any = { id: 'integration', companyId: company.id, active: true, plan, planId: plan.id, provider: IntegrationProvider.JARVIS,
    jarvisDocumentCycle: { id: 'original-cycle', startedAt: company.createdAt.toISOString() }, subscriptionStartedAt: company.createdAt, commercialTopUps: [{ code: 'old' }] };
  company.integrations = [integration];
  const rows: any[] = [];
  const catalog = [plan, { ...plan, id: 'payroll-plan', code: 'payroll', name: 'Nómina Plus', commissionClass: 'PLUS', documentLimit: 0, commercialTerms: { ...plan.commercialTerms, priceCop: 200000, modules: ['PAYROLL'], employeeLimit: 10 } }];
  const companies = { findOne: jest.fn(async ({where}) => where.id === company.id && (!where.advisorId || where.advisorId === company.advisorId) ? company : null), save: jest.fn(async value => value) };
  const integrations = { find: jest.fn(async () => company.integrations), findOne: jest.fn(async () => integration), save: jest.fn(async value => value), update: jest.fn() };
  const sales: any = { find: jest.fn(async ({where}) => rows.filter(row => row.companyId === where.companyId && !row.paidAt && (!where.advisorId || row.advisorId === where.advisorId))), findOneBy: jest.fn(async ({id}) => rows.find(row => row.id === id) ?? null), findOne: jest.fn(async ({where}) => rows.find(row => row.id === where.id) ?? null), save: jest.fn(async value => value),
    createQueryBuilder: () => {
      let mode='insert', value: any, sourceKey: string;
      const qb: any = { insert: () => {mode='insert';return qb}, values: input => {value=input;return qb}, orIgnore:()=>qb,
        update:()=>{mode='update';return qb}, set:input=>{value=input;return qb}, where:(_sql,params)=>{sourceKey=params.sourceKey;return qb}, execute:async()=>{
          if(mode==='insert' && !rows.some(row=>row.sourceKey===value.sourceKey)) rows.push({ id:'sale-'+rows.length,createdAt:new Date(),...value });
          if(mode==='update') rows.filter(row=>row.sourceKey===sourceKey&&!row.paidAt).forEach(row=>Object.assign(row,value));
        } };
      return qb;
    } };
  const db: any = { getRepository: entity => entity===Company?companies:entity===Integration?integrations:entity===AdvisorSale?sales:entity===Plan?{findOne:async({where})=>catalog.find(plan=>plan.id===where.id)??null}:null };
  db.transaction=jest.fn(async work=>work(db));
  const nextPyme={getCertificateTerm:jest.fn(),assignDocumentPackage:jest.fn()};
  const admin=new AdminService(db,{findById:async()=>company,findAllWithIntegrations:async()=>[company]} as never,{} as never,
    {findByCompanyAndProviderWithPlan:async()=>integration} as never,{resolveIncludedDocumentTypes:()=>[],getSubscription:async()=>({remaining:50,documentsUsed:0,documentLimit:50})} as never,{} as never,{} as never,nextPyme as never);
  const service=new AdvisorSalesService(db,admin);
  const input=()=>({expectedDueDate:companyTrackingDueDate(company),expectedJarvisCycleId:integration.jarvisDocumentCycle.id});
  return {company,plan,integration,rows,admin,service,input,nextPyme,companies,catalog};
}

it('reports a renewal once with half the initial rate and no payment or subscription activation', async()=>{
  const f=setup(),original=f.input();
  await f.admin.requestAdvisorRenewal('client','owner',original);
  await f.admin.requestAdvisorRenewal('client','owner',original);
  expect(f.rows).toHaveLength(1);
  expect(f.rows[0]).toMatchObject({advisorId:'owner',commissionStage:'RENEWAL',commissionRate:'5.00',commissionCop:'6995.00',paidAt:null,paidBy:null});
  expect(f.rows[0].renewalRequest).toMatchObject({...original,billingMonths:12,planId:'plan'});
  expect(f.input()).toEqual(original);
  expect(f.company.trackingLastPaidAt).toBeUndefined();
  expect(f.nextPyme.getCertificateTerm).not.toHaveBeenCalled();
});

it('only lets the owning advisor report renewals and rejects a stale period', async()=>{
  const f=setup();
  await expect(f.admin.requestAdvisorRenewal('client','other',f.input())).rejects.toThrow('cartera');
  await expect(f.admin.requestAdvisorRenewal('client','owner',{...f.input(),expectedDueDate:'2000-01-01'})).rejects.toThrow('vencimiento');
  await expect(f.admin.requestAdvisorRenewal('client','owner',{...f.input(),expectedJarvisCycleId:'stale'})).rejects.toThrow('período');
  expect(f.rows).toHaveLength(0);
});

it('admin approval renews the company and recognizes the original commission once in the approval month', async()=>{
  const f=setup(),original=f.input();
  await f.admin.requestAdvisorRenewal('client','owner',original);
  await f.service.registerPayment(f.rows[0].id,'administrator');
  const paidAt=f.rows[0].paidAt;
  expect(f.rows).toHaveLength(1);
  expect(f.rows[0]).toMatchObject({paidBy:'administrator',paidAt:expect.any(Date),commissionCop:'6995.00'});
  expect(f.company.trackingLastPaidAt).toBeInstanceOf(Date);
  expect(f.input().expectedJarvisCycleId).not.toBe(original.expectedJarvisCycleId);
  expect(f.input().expectedDueDate).toBeNull();
  expect(f.integration.commercialTopUps).toEqual([]);
  await f.service.registerPayment(f.rows[0].id,'another-admin');
  expect(f.rows[0].paidAt).toBe(paidAt);
  expect(f.company.commercialActivity).toHaveLength(1);
  expect(f.nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
});

it.each(['owner','plan','cycle'])('rejects approval if the %s changed after the report', async change=>{
  const f=setup();await f.admin.requestAdvisorRenewal('client','owner',f.input());
  if(change==='owner')f.company.advisorId='reassigned';
  if(change==='plan'){f.integration.plan={...f.plan,id:'other'};f.integration.planId='other'}
  if(change==='cycle')f.integration.jarvisDocumentCycle.id='new-cycle';
  await expect(f.service.registerPayment(f.rows[0].id,'admin')).rejects.toThrow();
  expect(f.rows[0].paidAt).toBeNull();
  expect(f.company.trackingLastPaidAt).toBeUndefined();
});

it('quotes a selected payroll plan and only applies it when administration approves payment', async () => {
  const f = setup(), original = f.input();
  await f.admin.requestAdvisorRenewal('client', 'owner', { ...original, planIds: ['payroll-plan'] });
  expect(f.rows[0]).toMatchObject({ productName: 'Nómina Plus', priceCop: '200000.00', commissionRate: '7.50', commissionCop: '15000.00', paidAt: null });
  expect(f.integration.planId).toBe('plan');
  expect(f.company.jarvisModules).toBeUndefined();
  await f.service.registerPayment(f.rows[0].id, 'admin');
  expect(f.integration.planId).toBe('payroll-plan');
  expect(f.company.jarvisModules).toEqual(['PAYROLL']);
  expect(f.rows).toHaveLength(1);
  expect(f.rows[0]).toMatchObject({ commissionCop: '15000.00', paidAt: expect.any(Date), paidBy: 'admin' });
});
it('rejects invalid and conflicting selections without replacing an existing renewal quote', async () => {
  const f = setup();
  await expect(f.admin.requestAdvisorRenewal('client', 'owner', { ...f.input(), planIds: ['unknown'] })).rejects.toThrow('planes activos');
  await expect(f.admin.requestAdvisorRenewal('client', 'owner', { ...f.input(), planIds: ['plan', 'payroll-plan'] })).rejects.toThrow('un plan');
  await f.admin.requestAdvisorRenewal('client', 'owner', { ...f.input(), planIds: ['plan'] });
  await expect(f.admin.requestAdvisorRenewal('client', 'owner', { ...f.input(), planIds: ['payroll-plan'] })).rejects.toThrow('pendiente');
  expect(f.rows).toHaveLength(1);
  expect(f.rows[0].paidAt).toBeNull();
});
it('prevents administrator tracking from creating an unreported advisor renewal', async () => {
  const f = setup();
  await expect(f.admin.updateCompanyTracking('client', { ...f.input(), billingMonths: 12, paymentReceived: true }, 'admin')).rejects.toThrow('comercial debe reportar');
  expect(f.rows).toHaveLength(0);
});

it('authorizes all selected integrations together and clears their pending balance once', async () => {
  const f = setup();
  const siigo: any = { ...f.plan, id: 'siigo', code: 'siigo', name: 'Siigo', provider: IntegrationProvider.SIIGO, commercialTerms: null, salePriceCop: '100000', commissionClass: 'PRO' };
  f.catalog.push(siigo);
  f.company.integrations.push({ ...f.integration, id: 'siigo-integration', provider: IntegrationProvider.SIIGO, planId: siigo.id, plan: siigo });
  await f.admin.requestAdvisorRenewal('client', 'owner', { ...f.input(), planIds: ['payroll-plan', 'siigo'] });
  expect(f.rows).toHaveLength(2);
  expect(f.rows.reduce((sum, row) => sum + Number(row.priceCop), 0)).toBe(300000);
  expect(f.rows.every(row => !row.paidAt)).toBe(true);
  await f.service.registerPayment(f.rows[1].id, 'admin');
  expect(f.rows.filter(row => !row.paidAt)).toHaveLength(0);
  expect(f.rows.reduce((sum, row) => sum + Number(row.commissionCop), 0)).toBe(25000);
  const paymentDates = f.rows.map(row => row.paidAt);
  await f.service.registerPayment(f.rows[0].id, 'admin');
  expect(f.rows.map(row => row.paidAt)).toEqual(paymentDates);
  expect(f.company.commercialActivity).toHaveLength(1);
});

it('can report a later renewal with an unchanged or absent certificate expiry without duplicating the previous sale', async () => {
  const f = setup();
  await f.admin.requestAdvisorRenewal('client', 'owner', f.input());
  await f.service.registerPayment(f.rows[0].id, 'admin');
  expect(f.input().expectedDueDate).toBeNull();
  await f.admin.requestAdvisorRenewal('client', 'owner', f.input());
  await f.admin.requestAdvisorRenewal('client', 'owner', f.input());
  expect(f.rows).toHaveLength(2);
  expect(f.rows[0].paidAt).not.toBeNull();
  expect(f.rows[1].paidAt).toBeNull();
});
