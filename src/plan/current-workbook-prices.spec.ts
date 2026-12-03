import { UpdateJarvisWorkbookPrices1796900000000 } from '../migrations/1796900000000-UpdateJarvisWorkbookPrices';
import { jeniusWorkbook } from '../advisor/jenius-workbook.fixture';
import { planSaleTerms, advisorSaleItems, commissionCop } from '../advisor/advisor-commission';
import type { Plan } from './entities/plan.entity';

it('updates every canonical plan price from the current workbook without altering history or capacities', async () => {
  const runner = { query: jest.fn().mockResolvedValue([]) };
  await new UpdateJarvisWorkbookPrices1796900000000().up(runner as never);
  const indices = [0, 0, 7, 22, 23];
  expect(runner.query.mock.calls.map(([, params]) => params[1])).toEqual(indices.map(index => jeniusWorkbook.products[index].priceCop));
  expect(runner.query.mock.calls.map(([, params]) => params[0])).toEqual([
    'jarvis_billing_initial_annual', 'jarvis_billing_regular_annual', 'jarvis_payroll_basic_annual',
    'jarvis_compliance_initial_annual', 'jarvis_compliance_unlimited_annual',
  ]);
  for (const [sql] of runner.query.mock.calls) {
    expect(sql).toContain("provider='JARVIS'");
    expect(sql).toContain('IS DISTINCT FROM');
    expect(sql).not.toMatch(/advisor_sales|billing_orders|document_limit|subscription|commission_class|billingMonths/);
  }
});

it('calculates initial and renewal commissions from the corrected combo price', () => {
  const plan = { code: 'jarvis_compliance_initial_annual', name: 'Combo', commissionClass: 'PRO',
    salePriceCop: '225900.00', commercialTerms: { priceCop: 225900 } } as Plan;
  expect(planSaleTerms(plan).priceCop).toBe(225900);
  const initial = advisorSaleItems(plan)[0];
  const renewal = advisorSaleItems(plan, [], true, true)[0];
  expect(commissionCop(initial.priceCop, initial.commissionRate)).toBe('45180.00');
  expect(commissionCop(renewal.priceCop, renewal.commissionRate)).toBe('22590.00');
});
