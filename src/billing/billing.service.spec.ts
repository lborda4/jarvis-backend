import { BillingService, billingSnapshot } from './billing.service';
import { BillingOrder } from './billing-order.entity';
import { UnconfiguredBillingCheckoutGateway } from './billing-checkout.gateway';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { Plan } from '../plan/entities/plan.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { isSubscriptionMutation } from '../plan/subscription-access';
const companyId = '10000000-0000-4000-8000-000000000001',
  planId = '20000000-0000-4000-8000-000000000001',
  payrollId = '20000000-0000-4000-8000-000000000002';
const requestId = '30000000-0000-4000-8000-000000000001';
function setup() {
  const company: any = {
    id: companyId,
    name: 'Empresa',
    nit: '900',
    isDemo: false,
    advisorId: 'owner',
    createdAt: new Date(),
    billingMonths: 12,
    nextPymeToken: 'secret',
    commercialActivity: [],
  };
  const plan: any = {
    id: planId,
    code: 'billing',
    name: 'Facturación',
    provider: IntegrationProvider.JARVIS,
    active: true,
    commissionClass: 'BASIC',
    documentLimit: 50,
    includedDocumentTypes: [],
    commercialTerms: {
      priceCop: 139900,
      modules: ['BILLING'],
      employeeLimit: null,
      billingMonths: 12,
    },
  };
  const payroll: any = {
    ...plan,
    id: payrollId,
    code: 'payroll',
    name: 'Nómina',
    documentLimit: null,
    commercialTerms: {
      ...plan.commercialTerms,
      priceCop: 259900,
      modules: ['PAYROLL'],
      employeeLimit: 10,
    },
  };
  const integration: any = {
    id: 'integration',
    companyId,
    provider: IntegrationProvider.JARVIS,
    plan,
    planId,
    active: true,
    subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: new Date(),
    jarvisDocumentCycle: { id: 'cycle' },
    company,
    commercialTopUps: [],
  };
  const rows: any[] = [];
  const companies = {
    findOne: jest.fn(async ({ where }) =>
      where.id === companyId ? company : null,
    ),
  };
  const integrations = { find: jest.fn(async () => [integration]) };
  const plans = {
    find: jest.fn(async () => [plan, payroll]),
    findOne: jest.fn(
      async ({ where }) =>
        [plan, payroll].find((item) => item.id === where.id && item.active) ??
        null,
    ),
  };
  const orders: any = {
    create: (value) => ({
      createdAt: new Date(),
      updatedAt: new Date(),
      ...value,
    }),
    save: jest.fn(async (value) => {
      const existing = rows.find((row) => row.id === value.id);
      if (!existing) rows.push(value);
      return value;
    }),
    findOne: jest.fn(
      async ({ where }) =>
        rows.find((row) =>
          Object.entries(where).every(([key, value]: any) =>
            key === 'expiresAt'
              ? row.expiresAt > value.value
              : row[key] === value,
          ),
        ) ?? null,
    ),
    count: jest.fn(
      async ({ where }) =>
        rows.filter((row) => row.companyId === where.companyId).length,
    ),
    find: jest.fn(async ({ where, skip, take }) =>
      rows
        .filter((row) => row.companyId === where.companyId)
        .slice(skip, skip + take),
    ),
  };
  const manager: any = {
    getRepository: (entity) =>
      entity === Company
        ? companies
        : entity === Integration
          ? integrations
          : entity === Plan
            ? plans
            : entity === BillingOrder
              ? orders
              : null,
  };
  const db: any = {
    ...manager,
    manager,
    transaction: async (work) => work(manager),
  };
  const subscriptions = {
    getSubscription: jest.fn(async () => ({
      documentLimit: 50,
      documentsUsed: 10,
      remaining: 40,
    })),
  };
  const service = new BillingService(
    db,
    subscriptions as never,
    new UnconfiguredBillingCheckoutGateway(),
    { getCertificateTerm: jest.fn() } as never,
  );
  const input = () => ({
    clientRequestId: requestId,
    kind: 'TOP_UP' as const,
    topUpCodes: ['documents_10'],
    snapshot: billingSnapshot(company, [integration]),
  });
  return { service, company, plan, payroll, integration, rows, orders, input };
}
it('uses catalog prices and authenticated company while keeping saved purchases unpaid', async () => {
  const f = setup();
  const result = await f.service.create(companyId, 'user', {
    ...f.input(),
    amountCents: 1,
    currency: 'USD',
    companyId: 'other',
    advisorId: 'other',
  } as never);
  expect(result).toMatchObject({
    status: 'AWAITING_PAYMENT',
    amountCents: 2500000,
    currency: 'COP',
    paidAt: null,
  });
  expect(f.rows[0]).toMatchObject({
    companyId,
    requestedBy: 'user',
    advisorId: 'owner',
  });
  expect(f.integration.jarvisDocumentCycle.id).toBe('cycle');
  expect(f.company.commercialActivity).toEqual([]);
  await expect(f.service.checkout(companyId, result.id)).rejects.toThrow(
    'próximamente',
  );
  expect(f.rows[0].status).toBe('AWAITING_PAYMENT');
});
it('deduplicates retries and rejects reuse of a reference with a different purchase', async () => {
  const f = setup(),
    first = await f.service.create(companyId, 'user', f.input());
  expect((await f.service.create(companyId, 'user', f.input())).id).toBe(
    first.id,
  );
  const again = await f.service.create(companyId, 'user', {
    ...f.input(),
    clientRequestId: '30000000-0000-4000-8000-000000000002',
  });
  expect(again.id).toBe(first.id);
  expect(f.rows).toHaveLength(1);
  await expect(
    f.service.create(companyId, 'user', {
      ...f.input(),
      topUpCodes: ['documents_25'],
    }),
  ).rejects.toThrow('referencia');
});
it('rejects demo purchases, incompatible packages, stale cycles and expired-plan topups', async () => {
  const f = setup(),
    input = f.input();
  f.company.isDemo = true;
  await expect(f.service.create(companyId, 'user', input)).rejects.toThrow(
    'demo',
  );
  f.company.isDemo = false;
  await expect(
    f.service.create(companyId, 'user', {
      ...input,
      topUpCodes: ['payroll_1'],
    }),
  ).rejects.toThrow('no corresponde');
  f.integration.jarvisDocumentCycle.id = 'changed';
  await expect(f.service.create(companyId, 'user', input)).rejects.toThrow(
    'período cambiaron',
  );
  f.integration.jarvisCertificateTerm = { startsAt: '2020-01-01T05:00:00Z', endsAt: '2021-01-01T05:00:00Z', checkedAt: '2020-01-01T05:00:00Z' };
  await expect(f.service.create(companyId, 'user', f.input())).rejects.toThrow(
    'Renueva',
  );
});
it('allows an expired company to prepare a renewal without applying it or trusting client prices', async () => {
  const f = setup();
  f.integration.subscriptionStartedAt = new Date('2020-01-01');
  const result = await f.service.create(companyId, 'user', {
    ...f.input(),
    kind: 'RENEWAL',
    topUpCodes: undefined,
    planIds: [payrollId],
  });
  expect(result).toMatchObject({
    amountCents: 25990000,
    status: 'AWAITING_PAYMENT',
  });
  expect(result.items[0]).toMatchObject({
    name: 'Nómina',
    modules: ['PAYROLL'],
  });
  expect(f.integration.plan.id).toBe(planId);
  expect(f.company.trackingLastPaidAt).toBeUndefined();
});
it('does not expose another company orders or allow cancelling confirmed payments', async () => {
  const f = setup(),
    result = await f.service.create(companyId, 'user', f.input());
  await expect(f.service.cancel('another-company', result.id)).rejects.toThrow(
    'no encontrada',
  );
  await expect(
    f.service.checkout('another-company', result.id),
  ).rejects.toThrow('no encontrada');
  expect((await f.service.orders('another-company')).items).toHaveLength(0);
  f.rows[0].status = 'PAID_PENDING_APPROVAL';
  await expect(f.service.cancel(companyId, result.id)).rejects.toThrow(
    'cancelarse',
  );
});
it('accepts jsonb key ordering and scopes pagination without exposing operational credentials', async () => {
  const f = setup(),
    result = await f.service.create(companyId, 'user', f.input());
  f.rows[0].snapshot = {
    integrations: f.rows[0].snapshot.integrations.map((item) => ({
      cycleId: item.cycleId,
      planId: item.planId,
      provider: item.provider,
    })),
    dueDate: f.rows[0].snapshot.dueDate,
  };
  await expect(f.service.checkout(companyId, result.id)).rejects.toThrow(
    'próximamente',
  );
  const list = await f.service.orders(companyId, '99', '10');
  expect(list.page).toBe(1);
  expect(list.total).toBe(1);
  const overview = await f.service.overview(companyId);
  expect(JSON.stringify(overview)).not.toContain('secret');
  expect(overview.checkoutAvailable).toBe(false);
});
it('allows billing routes while a subscription is inactive and still blocks document mutations', () => {
  for (const path of [
    '/billing/orders',
    '/billing/orders/id/checkout',
    '/billing/orders/id/cancel',
  ])
    expect(isSubscriptionMutation('POST', path)).toBe(false);
  expect(isSubscriptionMutation('POST', '/integrations/jarvis/invoices')).toBe(
    true,
  );
});

it('exposes only the bank receiving details and treats client reports as unverified', async () => {
  const f = setup();
  const order = await f.service.create(companyId, 'user', f.input());
  const instructions = await f.service.paymentInstructions(companyId, order.id);
  expect(instructions.bankTransfer.key).toBe('0093651379');
  expect(instructions.bankTransfer.bank).toBe('Bancolombia');
  await expect(
    f.service.paymentInstructions('other-company', order.id),
  ).rejects.toThrow('no encontrada');
  const paidOn = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const result = await f.service.reportPayment(companyId, order.id, {
    reference: 'BANK-CLIENT-1',
    paidOn,
    notes: 'Desde mi banco',
  });
  expect(result.status).toBe('PAYMENT_REPORTED');
  expect(result.paidAt).toBeNull();
  expect(f.rows[0].verifiedBy).toBeFalsy();
  expect(f.company.commercialActivity).toEqual([]);
  await expect(f.service.cancel(companyId, order.id)).rejects.toThrow(
    'cancelarse',
  );
  await expect(
    f.service.reportPayment('other-company', order.id, {
      reference: 'OTHER',
      paidOn,
    }),
  ).rejects.toThrow();
  expect(
    (
      await f.service.reportPayment(companyId, order.id, {
        reference: 'BANK-CLIENT-1',
        paidOn,
      })
    ).id,
  ).toBe(order.id);
  expect(
    (
      await f.service.create(companyId, 'user', {
        ...f.input(),
        clientRequestId: '30000000-0000-4000-8000-000000000009',
      })
    ).id,
  ).toBe(order.id);
  await expect(
    f.service.reportPayment(companyId, order.id, {
      reference: 'BANK-CLIENT-1',
      paidOn: '2099-01-01',
    }),
  ).rejects.toThrow('fecha');
});
