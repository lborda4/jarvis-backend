import { planCommissionValues } from './plan-commission';
import { advisorSaleItems, commissionCop, planSaleTerms, recordAdvisorSale } from '../advisor/advisor-commission';
import type { Plan } from './entities/plan.entity';
const plan = { name: 'Personalizado', code: 'custom', provider: 'SIIGO', salePriceCop: '100000.00', commissionClass: 'CUSTOM', commissionPercentage: '12.50' } as Plan;
it.each([0, 12.5, 100])('valida y conserva el porcentaje %s', percentage => {
  expect(planCommissionValues('CUSTOM', percentage)).toEqual({ commissionClass: 'CUSTOM', commissionPercentage: percentage.toFixed(2) });
});
it.each([undefined, null, '', '12.5', -1, 100.01, NaN, Infinity, 12.345])('rechaza un porcentaje inválido %s', percentage => {
  expect(() => planCommissionValues('CUSTOM', percentage)).toThrow();
});
it('limpia el porcentaje al regresar a una clase estándar y rechaza combinaciones ambiguas', () => {
  expect(planCommissionValues('PLUS', null)).toEqual({ commissionClass: 'PLUS', commissionPercentage: null });
  expect(() => planCommissionValues('BASIC', 12)).toThrow();
});
it('usa el porcentaje personalizado en la venta y la renovación', () => {
  expect(planSaleTerms(plan)).toMatchObject({ commissionRate: 12.5 });
  for (const renewal of [false, true]) expect(advisorSaleItems(plan, [], true, renewal)[0]).toMatchObject({ commissionClass: 'CUSTOM', commissionRate: 12.5 });
  expect(commissionCop(139900, 12.5)).toBe('17487.50');
  expect(planSaleTerms({ ...plan, commissionPercentage: '0.00' }).commissionRate).toBe(0);
  expect(() => planSaleTerms({ ...plan, commissionPercentage: null })).toThrow();
});
it('congela el porcentaje y el valor al registrar una venta', async () => {
  const saved: Record<string, unknown>[] = [];
  const builder = { insert: () => builder, values: value => { saved.push(value); return builder; }, orIgnore: () => builder, execute: async () => ({}) };
  await recordAdvisorSale({ getRepository: () => ({ createQueryBuilder: () => builder }) } as never, { id: 'company', advisorId: 'advisor', name: 'Cliente', nit: '900' } as never, plan, 'operation');
  expect(saved[0]).toMatchObject({ commissionClass: 'CUSTOM', commissionRate: '12.50', commissionCop: '12500.00' });
});
