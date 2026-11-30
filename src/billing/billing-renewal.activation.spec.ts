import { AdminService } from '../admin/admin.service';
import { BillingOrder } from './billing-order.entity';
import { billingSnapshot } from './billing.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { Plan } from '../plan/entities/plan.entity';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';

beforeEach(() =>
  jest.useFakeTimers().setSystemTime(new Date('2026-11-30T17:00:00Z')),
);
afterEach(() => jest.useRealTimers());
function fixture(advisor = false) {
  const company: any = {
    id: 'company',
    nit: '900',
    name: 'Empresa',
    createdAt: new Date('2025-01-01T12:00:00Z'),
    advisorId: advisor ? 'advisor' : null,
    commercial: 'Comercial',
    billingMonths: 12,
    trackingPeriodStart: '2025-01-01',
    commercialActivity: [],
    nextPymeToken: null,
  };
  const oldPlan: any = {
    id: 'old',
    active: true,
    provider: IntegrationProvider.JARVIS,
    documentLimit: 25,
    includedDocumentTypes: [],
    commercialTerms: {
      priceCop: 139900,
      billingMonths: 12,
      modules: ['BILLING'],
      employeeLimit: null,
    },
  };
  const plan: any = {
    ...oldPlan,
    id: 'new',
    code: 'combo',
    name: 'Plan combinado',
    commissionClass: 'BASIC',
    documentLimit: 50,
    commercialTerms: {
      priceCop: 230000,
      billingMonths: 12,
      modules: ['BILLING', 'PAYROLL'],
      employeeLimit: 2,
    },
  };
  const integration: any = {
    id: 'integration',
    companyId: company.id,
    active: true,
    provider: IntegrationProvider.JARVIS,
    plan: oldPlan,
    planId: 'old',
    subscriptionStartedAt: company.createdAt,
    subscriptionStatus: 'ACTIVE',
    includedDocumentTypes: [],
    jarvisDocumentCycle: { id: 'old-cycle' },
    commercialTopUps: [],
    company,
  };
  const order: any = {
    id: 'bank-order',
    kind: 'RENEWAL',
    companyId: 'company',
    advisorId: company.advisorId,
    verifiedBy: 'admin',
    paidAt: new Date('2026-11-29T17:00:00Z'),
    status: 'PAID_PENDING_APPROVAL',
    amountCents: '23000000',
    snapshot: billingSnapshot(company, [integration]),
    items: [
      {
        provider: 'JARVIS',
        kind: 'PLAN',
        code: plan.code,
        name: plan.name,
        planId: plan.id,
        amountCents: 23000000,
      },
    ],
  };
  const sales: any[] = [];
  let inserting: any,
    patch: any,
    writing = false;
  const qb: any = {
    insert() {
      writing = true;
      return this;
    },
    update() {
      writing = false;
      return this;
    },
    set(value) {
      patch = value;
      return this;
    },
    where() {
      return this;
    },
    values(value) {
      inserting = value;
      return this;
    },
    orIgnore() {
      return this;
    },
    execute: async () => {
      if (writing) sales.push(inserting);
      else sales.forEach((sale) => Object.assign(sale, patch));
    },
  };
  const saleRepository: any = {
    find: async () => [],
    createQueryBuilder: () => qb,
    update: async (_where, patch) =>
      sales.forEach((sale) => Object.assign(sale, patch)),
  };
  const companies = { findOne: async () => company, save: async () => company };
  const integrations = {
    findOne: async () => integration,
    find: async () => [integration],
    save: async () => {
      integration.planId = integration.plan.id;
    },
    update: async () => {},
  };
  const orders = {
    findOneByOrFail: async () => order,
    findOne: async () => order,
    update: async (_id, patch) => Object.assign(order, patch),
  };
  const plans = {
    findOne: async ({ where }) => (where.id === plan.id ? plan : oldPlan),
  };
  const repositories = new Map<any, any>([
    [Company, companies],
    [Integration, integrations],
    [BillingOrder, orders],
    [Plan, plans],
    [AdvisorSale, saleRepository],
  ]);
  const db: any = {
    getRepository: (entity) => repositories.get(entity),
    transaction: (work) =>
      work({ getRepository: (entity) => repositories.get(entity) }),
  };
  const service = new AdminService(
    db,
    {
      findById: async () => company,
      findAllWithIntegrations: async () => [
        { ...company, integrations: [integration] },
      ],
    } as never,
    {} as never,
    { findByCompanyAndProviderWithPlan: async () => integration } as never,
    {
      resolveIncludedDocumentTypes: () => [],
      getSubscription: async () => ({
        documentLimit: 50,
        documentsUsed: 0,
        remaining: 50,
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, company, integration, order, plan, sales };
}
it.each([false, true])(
  'activates a verified bank renewal once, including plan/module changes (advisor: %s)',
  async (advisor) => {
    const f = fixture(advisor);
    await f.service.applyBillingRenewal(f.order, 'admin');
    expect(f.integration.planId).toBe('new');
    expect(f.integration.jarvisDocumentCycle.id).not.toBe('old-cycle');
    expect(f.company.jarvisModules).toEqual(['BILLING', 'PAYROLL']);
    expect(f.order.activationAppliedAt).toBeInstanceOf(Date);
    expect(f.company.commercialActivity).toHaveLength(1);
    expect(f.company.commercialActivity[0].amountCop).toBe(230000);
    const cycle = f.integration.jarvisDocumentCycle.id,
      due = f.company.trackingPeriodStart;
    await f.service.applyBillingRenewal(f.order, 'another-admin');
    expect(f.integration.jarvisDocumentCycle.id).toBe(cycle);
    expect(f.company.trackingPeriodStart).toBe(due);
    expect(f.company.commercialActivity).toHaveLength(1);
    if (advisor) {
      expect(f.sales).toHaveLength(1);
      expect(f.sales[0].commissionRate).toBe('5.00');
      expect(f.sales[0].paidBy).toBe('admin');
    }
  },
);
it('does not activate a bank renewal before verification or with changed quoted prices', async () => {
  const f = fixture();
  f.order.paidAt = null;
  await expect(f.service.applyBillingRenewal(f.order, 'admin')).rejects.toThrow(
    'confirma el ingreso',
  );
  expect(f.integration.planId).toBe('old');
  f.order.paidAt = new Date();
  f.plan.commercialTerms.priceCop++;
  await expect(f.service.applyBillingRenewal(f.order, 'admin')).rejects.toThrow(
    'catálogo',
  );
  expect(f.integration.planId).toBe('old');
});
