import { ApplyConfirmedPortfolioPrices1797900000000 } from '../migrations/1797900000000-ApplyConfirmedPortfolioPrices';
import { JARVIS_PLAN_PRICES, JARVIS_DOCUMENT_PRICES, JARVIS_PAYROLL_PRICES } from './jarvis-portfolio-prices';
import { listJarvisTopUps } from './jarvis-top-ups';
import { advisorSaleItems, commissionCop } from '../advisor/advisor-commission';
import type { Plan } from './entities/plan.entity';

it('coincide con las filas de precios confirmados del portafolio', () => {
  expect(Object.values(JARVIS_PLAN_PRICES)).toEqual([139900, 139900, 129900, 225900, 720000]);
  expect(JARVIS_DOCUMENT_PRICES).toEqual([[10,25000],[25,45000],[50,80000],[75,117000],[100,150000],[150,202500],[200,240000],[250,275000],[350,350000],[500,400000]]);
  expect(JARVIS_PAYROLL_PRICES).toHaveLength(14);
});
it('aplica los precios de 250 y 500 a las nuevas ventas y sus comisiones sin cambiar las tasas', () => {
  const topUps = listJarvisTopUps().filter(item => ['documents_250','documents_500'].includes(item.code));
  const plan = { name: 'Facturación', code: 'jarvis_billing_initial_annual', commissionClass: 'BASIC', salePriceCop: 139900 } as unknown as Plan;
  const sale = advisorSaleItems(plan, topUps);
  expect(sale.filter(item => item.kind === 'TOP_UP').map(item => [item.priceCop, item.commissionRate, commissionCop(item.priceCop, item.commissionRate)])).toEqual([[275000,20,'55000.00'],[400000,20,'80000.00']]);
});
it('actualiza solo el catálogo de los cinco planes Jarvis, conserva cupos, fechas y ventas anteriores', async () => {
  const query = jest.fn().mockResolvedValue([]);
  await new ApplyConfirmedPortfolioPrices1797900000000().up({ query } as never);
  expect(query.mock.calls.map(([, params]) => params)).toEqual(Object.entries(JARVIS_PLAN_PRICES));
  for (const [sql] of query.mock.calls) {
    expect(sql).toContain("provider='JARVIS'");
    expect(sql).toContain('IS DISTINCT FROM');
    expect(sql).not.toMatch(/advisor_sales|billing_orders|integrations|document_limit|billingMonths|subscription/i);
  }
});
