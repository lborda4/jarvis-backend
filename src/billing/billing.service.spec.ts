import { BillingService, billingSnapshot } from './billing.service';
import { BillingOrder } from './billing-order.entity';
import { UnconfiguredBillingCheckoutGateway } from './billing-checkout.gateway';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { Plan } from '../plan/entities/plan.entity';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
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
  const initialSales = { find: jest.fn(async (): Promise<any[]> => []) };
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
            : entity === AdvisorSale
              ? initialSales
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
  return { service, company, plan, payroll, integration, rows, orders, input, initialSales };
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
it('incluye el pedido inicial con su recarga y consulta únicamente las ventas de la empresa autenticada', async () => {
  const f = setup();
  const sale = { id: 'plan-sale', operationKey: 'initial-JARVIS', provider: 'JARVIS', kind: 'PLAN', productCode: 'initial', productName: 'Inscripción de 50 documentos', priceCop: '139900.00', createdAt: new Date('2026-01-01T15:00:00Z'), paidAt: null, commissionCop: 'secret-commission', paidBy: 'private-admin' };
  f.initialSales.find.mockResolvedValueOnce([sale, { ...sale, id: 'topup-sale', kind: 'TOP_UP', productCode: 'documents_250', productName: 'Recarga de 250 documentos', priceCop: '200000.00' }]);
  const overview = await f.service.overview(companyId);
  expect(f.initialSales.find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId }) }));
  expect(overview.initialPurchases).toEqual([{
    id: 'initial-JARVIS', provider: 'JARVIS', createdAt: '2026-01-01T15:00:00.000Z', paymentStatus: 'UNPAID', amountCents: 33990000,
    items: [
      { id: 'plan-sale', kind: 'PLAN', code: 'initial', name: 'Inscripción de 50 documentos', amountCents: 13990000 },
      { id: 'topup-sale', kind: 'TOP_UP', code: 'documents_250', name: 'Recarga de 250 documentos', amountCents: 20000000 },
    ],
  }]);
  expect(JSON.stringify(overview.initialPurchases)).not.toMatch(/commission|paidBy|private-admin|secret/);
  expect(f.rows).toEqual([]);
  expect(f.company.commercialActivity).toEqual([]);
});
it.each([
  [null, null, 'UNPAID'],
  [new Date(), null, 'PARTIALLY_PAID'],
  [new Date(), new Date(), 'PAID'],
])('conserva el estado real de pago del plan y la recarga inicial (%s, %s)', async (planPaid, topUpPaid, status) => {
  const f = setup();
  const sale = { id: 'initial', operationKey: 'initial-JARVIS', provider: 'JARVIS', kind: 'PLAN', productCode: 'original', productName: 'Nombre y precio originales', priceCop: '123.45', createdAt: new Date(), paidAt: planPaid };
  f.initialSales.find.mockResolvedValueOnce([sale, { ...sale, id: 'topup', kind: 'TOP_UP', paidAt: topUpPaid }, { ...sale, id: 'later', operationKey: 'billing-later' }]);
  f.plan.commercialTerms.priceCop = 999999;
  const overview = await f.service.overview(companyId);
  expect(overview.initialPurchases).toHaveLength(1);
  expect(overview.initialPurchases[0]).toMatchObject({ paymentStatus: status, amountCents: 24690 });
  expect(overview.initialPurchases[0].items).toHaveLength(2);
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

it('muestra las recargas del plan Básico anterior y prepara su pago sin activar documentos', async () => {
  const f = setup();
  f.plan.commercialTerms = null;
  f.plan.code = 'jarvis_basic';
  f.plan.name = 'Básico';
  const overview = await f.service.overview(companyId);
  expect(overview.topUps.map(item => item.code)).toEqual(['documents_10', 'documents_25', 'documents_50', 'documents_100', 'documents_250', 'documents_500']);
  const order = await f.service.create(companyId, 'user', { ...f.input(), snapshot: overview.snapshot });
  expect(order).toMatchObject({ status: 'AWAITING_PAYMENT', paidAt: null, amountCents: 2500000 });
  expect(order.items[0]).toMatchObject({ code: 'documents_10', units: 10, planId });
  expect(f.integration.planId).toBe(planId);
  expect(f.integration.jarvisDocumentCycle.id).toBe('cycle');
  expect(f.company.commercialActivity).toEqual([]);
  expect(f.integration.topUpOperations).toBeUndefined();
});

const receiptFile = (content = '%PDF-1.7 receipt') => ({ originalname: '../comprobante.pdf', buffer: Buffer.from(content), mimetype: 'application/pdf' }) as Express.Multer.File;
const receiptPaidOn = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
it('guarda el comprobante sin referencia y no expone su contenido ni confirma el ingreso', async () => {
  const f = setup(), order = await f.service.create(companyId, 'user', f.input());
  const report = await f.service.reportPayment(companyId, order.id, { paidOn: receiptPaidOn(), notes: 'Mi transferencia' }, receiptFile());
  expect(report).toMatchObject({ status: 'PAYMENT_REPORTED', paidAt: null, paymentReport: { reference: '', receipt: { name: 'comprobante.pdf', mimeType: 'application/pdf', size: 16 } } });
  expect(JSON.stringify(report)).not.toContain('dataBase64');
  expect(f.rows[0].paymentReport.receipt.dataBase64).toBe(receiptFile().buffer.toString('base64'));
  expect(f.rows[0].verifiedBy).toBeFalsy();
  expect(f.company.commercialActivity).toEqual([]);
  const again = await f.service.reportPayment(companyId, order.id, { paidOn: receiptPaidOn() }, receiptFile('%PDF-different'));
  expect(again.paymentReport?.receipt?.size).toBe(16);
});
it('descarga el comprobante solo para su empresa o por la ruta administrativa', async () => {
  const f = setup(), order = await f.service.create(companyId, 'user', f.input());
  await f.service.reportPayment(companyId, order.id, { paidOn: receiptPaidOn() }, receiptFile());
  await expect(f.service.paymentReceipt(order.id, 'other-company')).rejects.toThrow('No se encontró');
  for (const owner of [companyId, undefined]) {
    const result = await f.service.paymentReceipt(order.id, owner), chunks: Buffer[] = [];
    for await (const chunk of result.getStream()) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(receiptFile().buffer);
    expect(result.getHeaders().type).toBe('application/pdf');
  }
});
it.each([
  undefined,
  receiptFile('executable disguised as PDF'),
  { ...receiptFile(), buffer: Buffer.alloc(10 * 1024 * 1024 + 1) },
])('rechaza el comprobante ausente, falso o demasiado grande sin reportar el pago', async file => {
  const f = setup(), order = await f.service.create(companyId, 'user', f.input());
  await expect(f.service.reportPayment(companyId, order.id, { paidOn: receiptPaidOn() }, file as Express.Multer.File)).rejects.toThrow();
  expect(f.rows[0].status).toBe('AWAITING_PAYMENT');
  expect(f.rows[0].paymentReport).toBeFalsy();
});
it('acepta comprobantes PNG y JPEG y rechaza cargas para otra empresa', async () => {
  for (const [content, mimeType] of [[Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png'], [Buffer.from('ffd8ffe0ffd9', 'hex'), 'image/jpeg']] as const) {
    const f = setup(), order = await f.service.create(companyId, 'user', f.input());
    const file = { ...receiptFile(), buffer: content, originalname: 'comprobante.png' };
    await expect(f.service.reportPayment('other-company', order.id, { paidOn: receiptPaidOn() }, file)).rejects.toThrow();
    expect((await f.service.reportPayment(companyId, order.id, { paidOn: receiptPaidOn() }, file)).paymentReport?.receipt?.mimeType).toBe(mimeType);
  }
});
