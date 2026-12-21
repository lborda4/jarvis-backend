import { BillingPaymentsService } from './billing-payments.service';
import { BillingService, billingSnapshot } from './billing.service';
import { BillingOrder } from './billing-order.entity';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';

function fixture() {
  const company: any = {
    id: 'company',
    advisorId: 'advisor',
    name: 'Empresa',
    nit: '900',
    commercialActivity: [],
    createdAt: new Date(),
    billingMonths: 12,
  };
  const plan: any = {
    id: 'plan',
    provider: IntegrationProvider.JARVIS,
    commercialTerms: { modules: ['BILLING'], billingMonths: 12 },
    documentLimit: 50,
  };
  const integration: any = {
    companyId: company.id,
    company,
    provider: IntegrationProvider.JARVIS,
    active: true,
    plan,
    planId: 'plan',
    subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: new Date(),
    jarvisDocumentCycle: { id: 'cycle' },
  };
  const order: any = {
    id: 'order',
    companyId: company.id,
    advisorId: company.advisorId,
    status: 'PAYMENT_REPORTED',
    kind: 'TOP_UP',
    amountCents: '2500000',
    currency: 'COP',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 86400000),
    items: [
      {
        provider: 'JARVIS',
        code: 'documents_10',
        kind: 'TOP_UP',
        name: '10 documentos',
        units: 10,
        amountCents: 2500000,
        planId: 'plan',
      },
    ],
    snapshot: billingSnapshot(company, [integration]),
    paymentReport: { reference: 'CLIENT-001', paidOn: '2026-11-30', notes: '' },
    paidAt: null,
    verifiedBy: null,
    providerPaymentId: null,
  };
  const saleUpdate = jest.fn();
  let orderPatch: any;
  const orders: any = {
    findOne: jest.fn(async () => order),
    findOneBy: jest.fn(async () => order),
    findOneByOrFail: jest.fn(async () => order),
    save: jest.fn(async (value) => value),
    createQueryBuilder: () => ({
      update() {
        return this;
      },
      set(patch) {
        orderPatch = patch;
        return this;
      },
      where() {
        return this;
      },
      execute: async () => {
        if (order.status !== 'COMPLETED') Object.assign(order, orderPatch);
      },
    }),
  };
  const companies = { findOne: jest.fn(async () => company), save: jest.fn() };
  const repositories = new Map<any, any>([
    [BillingOrder, orders],
    [Company, companies],
    [Integration, { find: async () => [integration] }],
    [
      AdvisorSale,
      {
        createQueryBuilder: () => ({
          update() {
            return this;
          },
          set() {
            return this;
          },
          where() {
            return this;
          },
          execute: saleUpdate,
        }),
      },
    ],
  ]);
  const manager: any = { getRepository: (entity) => repositories.get(entity) };
  const db: any = { ...manager, transaction: async (work) => work(manager) };
  const billing = new BillingService(db, {} as never, {} as never, {} as never);
  const admin = {
    applyCompanyJarvisTopUp: jest.fn(async () => ({
      operation: { status: 'APPLIED' },
    })),
    applyBillingRenewal: jest.fn(),
  };
  const service = new BillingPaymentsService(db, billing, admin as never);
  return {
    service,
    order,
    company,
    integration,
    orders,
    saleUpdate,
    admin,
    companies,
  };
}
it('never activates based on a client report or a mismatched bank amount', async () => {
  const f = fixture();
  await expect(f.service.activate('order', 'admin')).rejects.toThrow(
    'Primero confirma',
  );
  await expect(
    f.service.confirm('order', 'admin', {
      reference: 'BANK-1',
      amountCents: 1,
    }),
  ).rejects.toThrow('coincidir');
  expect(f.order.paidAt).toBeNull();
  expect(f.order.status).toBe('PAYMENT_REPORTED');
  expect(f.admin.applyCompanyJarvisTopUp).not.toHaveBeenCalled();
});
it('confirms the bank movement and settles the stable top-up operation exactly once', async () => {
  const f = fixture();
  const result = await f.service.confirm('order', 'admin', {
    reference: 'BANK-1',
    amountCents: 2500000,
  });
  expect(result.status).toBe('COMPLETED');
  expect(f.order.providerPaymentId).toBe('BANK:BANK-1');
  expect(f.order.verifiedBy).toBe('admin');
  expect(f.admin.applyCompanyJarvisTopUp).toHaveBeenCalledWith(
    'company',
    { operationId: 'billing-order', topUpCodes: ['documents_10'] },
    { planId: 'plan', cycleId: 'cycle' },
  );
  const timestamp = f.order.paidAt;
  await f.service.confirm('order', 'other-admin', {
    reference: 'bank-1',
    amountCents: 2500000,
  });
  expect(f.admin.applyCompanyJarvisTopUp).toHaveBeenCalledTimes(1);
  expect(f.saleUpdate).toHaveBeenCalledTimes(1);
  expect(f.company.commercialActivity).toHaveLength(1);
  expect(f.order.paidAt).toBe(timestamp);
  expect(f.order.verifiedBy).toBe('admin');
  await expect(
    f.service.confirm('order', 'admin', {
      reference: 'ANOTHER',
      amountCents: 2500000,
    }),
  ).rejects.toThrow('otro movimiento');
});
it('keeps the verified bank payment when the provider result is uncertain', async () => {
  const f = fixture();
  f.admin.applyCompanyJarvisTopUp.mockResolvedValue({
    operation: { status: 'UNCERTAIN' },
  });
  const result = await f.service.confirm('order', 'admin', {
    reference: 'BANK-1',
    amountCents: 2500000,
  });
  expect(result.status).toBe('FAILED');
  expect(f.order.paidAt).toBeInstanceOf(Date);
  expect(f.order.reviewMessage).toContain('proveedor');
  expect(f.saleUpdate).not.toHaveBeenCalled();
  expect(f.company.commercialActivity).toEqual([]);
  await f.service.activate('order', 'admin');
  expect(
    f.admin.applyCompanyJarvisTopUp.mock.calls.map((call) => call[1]),
  ).toEqual([
    { operationId: 'billing-order', topUpCodes: ['documents_10'] },
    { operationId: 'billing-order', topUpCodes: ['documents_10'] },
  ]);
});
it('blocks stale-plan activation without forgetting that the money was received', async () => {
  const f = fixture();
  f.integration.jarvisDocumentCycle.id = 'another-cycle';
  const result = await f.service.confirm('order', 'admin', {
    reference: 'BANK-1',
    amountCents: 2500000,
  });
  expect(result.status).toBe('FAILED');
  expect(result.paidAt).not.toBeNull();
  expect(result.reviewMessage).toContain('cambiaron');
  expect(f.admin.applyCompanyJarvisTopUp).not.toHaveBeenCalled();
});
it('rejects an unverified report with a reason, and cannot reject a verified receipt', async () => {
  const f = fixture();
  await f.service.reject('order', 'El movimiento no aparece en el banco.');
  expect(f.order.status).toBe('AWAITING_PAYMENT');
  expect(f.order.reviewMessage).toContain('no aparece');
  expect(f.order.paymentReport.reference).toBe('CLIENT-001');
  f.order.status = 'PAYMENT_REPORTED';
  f.order.paidAt = new Date();
  await expect(
    f.service.reject('order', 'Otro motivo válido.'),
  ).rejects.toThrow('todavía no');
});
it('does not accept a duplicate bank transaction used on another purchase', async () => {
  const f = fixture();
  f.orders.save.mockRejectedValue(
    Object.assign(new Error('unique'), { code: '23505' }),
  );
  await expect(
    f.service.confirm('order', 'admin', {
      reference: 'BANK-1',
      amountCents: 2500000,
    }),
  ).rejects.toThrow('otra compra');
  expect(f.admin.applyCompanyJarvisTopUp).not.toHaveBeenCalled();
});
it('uses the original verifying administrator to settle a renewal on retries', async () => {
  const f = fixture();
  f.order.kind = 'RENEWAL';
  await f.service.confirm('order', 'admin', {
    reference: 'BANK-1',
    amountCents: 2500000,
  });
  expect(f.admin.applyBillingRenewal).toHaveBeenCalledWith(f.order, 'admin');
  expect(f.admin.applyCompanyJarvisTopUp).not.toHaveBeenCalled();
});

it.each([undefined, '11111111-1111-4111-8111-111111111111'])('incluye soportes confirmados solo al consultar una empresa; company=%s', async companyId => {
  const repository = { count: jest.fn(async (_options: any) => 1), find: jest.fn(async (_options: any) => []) };
  const db = { getRepository: () => repository };
  const service = new BillingPaymentsService(db as never, {} as never, {} as never);
  await service.list('1', companyId);
  const where = repository.count.mock.calls[0][0].where;
  expect(where.status.value.includes('COMPLETED')).toBe(Boolean(companyId));
  expect(where.companyId).toBe(companyId);
  expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({ where, take: 10 }));
});
