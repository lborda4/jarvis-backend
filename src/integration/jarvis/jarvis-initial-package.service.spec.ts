import { BadGatewayException } from '@nestjs/common';
import { Company } from '../../company/entities/company.entity';
import { Integration } from '../entities/integration.entity';
import { Plan } from '../../plan/entities/plan.entity';
import { AdvisorSale } from '../../advisor/advisor-sale.entity';
import { jarvisDocumentLimit } from '../../plan/jarvis-subscription';
import { listJarvisTopUps } from '../../plan/jarvis-top-ups';
import { NextPymePackageRejectedException } from './nextpyme/nextpyme-api.client';
import { JarvisInitialPackageService } from './jarvis-initial-package.service';

beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-09T17:00:00Z')));
afterEach(() => jest.useRealTimers());

function setup(used = 0) {
  const startedAt = new Date('2026-12-01T12:00:00Z');
  const topUp = listJarvisTopUps().find(item => item.code === 'documents_250')!;
  const plan = { id: 'plan', provider: 'JARVIS', code: 'initial50', name: 'Plan de 50', documentLimit: 50,
    commissionClass: 'PRO', commercialTerms: { priceCop: 100000, billingMonths: 12, modules: ['BILLING'] } };
  let company = { id: 'company', nit: '901230858', name: 'T-IMPORTEC', advisorId: 'advisor', nextPymeToken: 'customer-token', commercialActivity: [] } as unknown as Company;
  let integration = { id: 'integration', companyId: 'company', provider: 'JARVIS', active: true, planId: 'plan', subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: startedAt, createdAt: startedAt, jarvisDocumentCycle: { id: 'cycle-000000000001', startedAt: startedAt.toISOString() },
    commercialTopUps: [topUp], pendingInitialDocuments: 51, topUpOperations: [] } as unknown as Integration;
  let sales = [
    { id: 'plan-sale', operationKey: 'initial-JARVIS', kind: 'PLAN', productCode: plan.code, productName: plan.name, priceCop: '100000.00', commissionCop: '20000.00' },
    { id: 'topup-sale', operationKey: 'initial-JARVIS', kind: 'TOP_UP', productCode: topUp.code, productName: topUp.name, priceCop: '300000.00', commissionCop: '60000.00' },
  ].map(sale => ({ ...sale, companyId: 'company', advisorId: 'advisor', provider: 'JARVIS', activation: 'APPLIED', createdAt: startedAt, paidAt: null, paidBy: null })) as unknown as AdvisorSale[];
  let queue = Promise.resolve();
  const paymentWrites = jest.fn();
  const platform = { nextPymeToken: 'platform-token' };
  const db = {
    getRepository: jest.fn(entity => {
      expect(entity).toBe(Company);
      return { findOne: jest.fn(async () => platform) };
    }),
    transaction: jest.fn(work => {
      const result = queue.then(async () => {
        const draftCompany = structuredClone(company), draftIntegration = structuredClone(integration), draftSales = structuredClone(sales);
          const result = await work({ getRepository: entity => {
            if (entity === Company) return { findOne: async () => draftCompany, save: async () => draftCompany };
            if (entity === Integration) return { findOne: async () => draftIntegration, update: async (_id, changes) => Object.assign(draftIntegration, changes) };
            if (entity === Plan) return { findOne: async () => plan };
            if (entity === AdvisorSale) return {
              find: async () => draftSales,
              save: async sale => { paymentWrites(sale.id); return sale; },
              createQueryBuilder: () => {
                let value: any;
                const query = { insert: () => query, values: input => { value = input; return query; }, orIgnore: () => query,
                  execute: async () => {
                    if (!draftSales.some(sale => sale.kind === value.kind && sale.productCode === value.productCode)) draftSales.push({ ...value, id: 'restored-sale', createdAt: startedAt });
                  } };
                return query;
              },
            };
            throw new Error('Repositorio inesperado');
          } });
          company = draftCompany; integration = draftIntegration; sales = draftSales;
          return result;
      });
      queue = result.then(() => undefined, () => undefined);
      return result;
    }),
  };
  const current = () => ({ ...integration, plan, company }) as unknown as Integration;
  const subscriptions = { getSubscription: jest.fn(async () => {
    const limit = jarvisDocumentLimit(current());
    return { documentLimit: limit, documentsUsed: used, remaining: limit === null ? null : Math.max(0, limit - used) };
  }) };
  const nextPyme = { assignDocumentPackage: jest.fn(async (_payload, _token) => {
    expect(integration.topUpOperations.at(-1)?.status).toBe('PROCESSING');
    return { success: true };
  }) };
  const service = new JarvisInitialPackageService(db as never, subscriptions as never, nextPyme as never);
  return { service, nextPyme, subscriptions, current, platform, paymentWrites,
    sales: () => sales, company: () => company,
    mutate: (fields: Partial<Integration>) => Object.assign(integration, fields),
    removeTopUpSale: () => { sales = sales.filter(sale => sale.kind !== 'TOP_UP'); },
  };
}

it('muestra 300 antes del pago y guardar la configuración conserva las dos compras pendientes, asigna 301 y conserva el cupo en 300', async () => {
  const f = setup();
  expect(jarvisDocumentLimit(f.current())).toBe(300);
  expect(f.sales().every(sale => sale.paidAt === null)).toBe(true);
  await f.service.complete('company', 'user-1');
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledTimes(1);
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledWith({ user_identification_number: 901230858, absolut_documents: 301, absolut_start_plan_date: '2026-12-09 12:00:00' }, 'platform-token');
  expect(f.current().pendingInitialDocuments).toBe(0);
  expect(jarvisDocumentLimit(f.current())).toBe(300);
  expect(f.sales().every(sale => sale.paidAt === null && sale.paidBy === null)).toBe(true);
  expect(f.company().commercialActivity).toEqual([]);
  expect(f.sales().map(sale => sale.commissionCop)).toEqual(['20000.00', '60000.00']);
});

it('si se consumieron 10, envía los 290 disponibles más uno sin reiniciar el consumo', async () => {
  const f = setup(10);
  await f.service.complete('company', 'user-1');
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledWith(expect.objectContaining({ absolut_documents: 291 }), 'platform-token');
  expect(jarvisDocumentLimit(f.current())).toBe(300);
  expect(f.current().jarvisDocumentCycle?.startedAt).toBe('2026-12-01T12:00:00.000Z');
});

it('no duplica documentos, ventas ni pagos al guardar dos veces, incluso simultáneamente', async () => {
  const f = setup();
  await Promise.allSettled([f.service.complete('company', 'user-1'), f.service.complete('company', 'user-1')]);
  await f.service.complete('company', 'another-user');
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledTimes(1);
  expect(f.paymentWrites).not.toHaveBeenCalled();
  expect(f.sales()).toHaveLength(2);
  expect(f.company().commercialActivity).toHaveLength(0);
  expect(f.sales().every(sale => sale.paidBy === null && sale.paidAt === null)).toBe(true);
});

it('recupera el registro comercial faltante de la recarga del pedido guardado sin confirmar su pago', async () => {
  const f = setup(); f.removeTopUpSale();
  await f.service.complete('company', 'user-1');
  expect(f.sales()).toHaveLength(2);
  expect(f.sales().find(sale => sale.kind === 'TOP_UP')).toMatchObject({ productCode: 'documents_250', paidBy: null, paidAt: null });
  expect(f.paymentWrites).not.toHaveBeenCalled();
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledWith(expect.objectContaining({ absolut_documents: 301 }), 'platform-token');
});

it('un resultado incierto conserva el total comercial y no repite el paquete al guardar de nuevo', async () => {
  const f = setup(); f.nextPyme.assignDocumentPackage.mockRejectedValue(new BadGatewayException('timeout'));
  await expect(f.service.complete('company', 'user-1')).rejects.toThrow('pendiente de confirmar');
  await expect(f.service.complete('company', 'user-1')).rejects.toThrow('pendiente de confirmar');
  expect(f.nextPyme.assignDocumentPackage).toHaveBeenCalledTimes(1);
  expect(jarvisDocumentLimit(f.current())).toBe(300);
  expect(f.current().pendingInitialDocuments).toBe(51);
  expect(f.current().topUpOperations[0].status).toBe('UNCERTAIN');
});

it('un rechazo confirmado muestra el error y mantiene el paquete pendiente sin fingir activación', async () => {
  const f = setup(); f.nextPyme.assignDocumentPackage.mockRejectedValue(new NextPymePackageRejectedException('HTTP 422'));
  await expect(f.service.complete('company', 'user-1')).rejects.toThrow('rechazó');
  expect(f.current().topUpOperations[0].status).toBe('FAILED');
  expect(f.current().pendingInitialDocuments).toBe(51);
  expect(jarvisDocumentLimit(f.current())).toBe(300);
});

it('no envía un paquete sin el token propio o sin el token de plataforma', async () => {
  const f = setup(); f.company().nextPymeToken = '';
  await expect(f.service.complete('company', 'user-1')).rejects.toThrow('token de NextPyme de la empresa');
  expect(f.nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
  f.company().nextPymeToken = 'customer-token'; f.platform.nextPymeToken = '';
  await expect(f.service.complete('company', 'user-1')).rejects.toThrow('JARVIS COLOMBIA');
  expect(f.nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
});

it('no asigna documentos a demos ni vuelve a habilitar un paquete inicial ya aplicado', async () => {
  const f = setup(); f.company().isDemo = true;
  await f.service.complete('company', 'user-1');
  expect(f.nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
  f.company().isDemo = false; f.mutate({ pendingInitialDocuments: 0 });
  await f.service.complete('company', 'user-1');
  expect(f.nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
});

it('no marca como pagado el pedido de otro ciclo al guardar la configuración de una renovación', async () => {
  const f = setup(); f.mutate({ pendingInitialDocuments: 0, jarvisDocumentCycle: { id: 'renewal', startedAt: '2026-12-09T12:00:00Z' } });
  await f.service.complete('company', 'user-1');
  expect(f.paymentWrites).not.toHaveBeenCalled();
  expect(f.company().commercialActivity).toHaveLength(0);
});

 it('conserva un pago confirmado previamente por admin al guardar la configuración', async () => {
  const f = setup();
  const paidAt = new Date('2026-12-08T17:00:00Z');
  f.sales()[0].paidAt = paidAt; f.sales()[0].paidBy = 'admin';
  await f.service.complete('company', 'advisor');
  expect(f.sales()[0]).toMatchObject({ paidAt, paidBy: 'admin' });
  expect(f.sales()[1]).toMatchObject({ paidAt: null, paidBy: null });
  expect(f.paymentWrites).not.toHaveBeenCalled();
  expect(f.company().commercialActivity).toEqual([]);
});
