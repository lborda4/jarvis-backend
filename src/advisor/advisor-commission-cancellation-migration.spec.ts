import { CancelUnlinkedAdvisorCommissions1798100000000 } from '../migrations/1798100000000-CancelUnlinkedAdvisorCommissions';

it('backfills only former advisor commissions without a settled payout', async () => {
  const runner = { query: jest.fn().mockResolvedValue([]) };
  await new CancelUnlinkedAdvisorCommissions1798100000000().up(runner as never);
  expect(runner.query.mock.calls[0][0]).toContain('ADD COLUMN commission_cancelled_at');
  const sql = runner.query.mock.calls[1][0];
  expect(sql).toContain('company.advisor_id IS DISTINCT FROM sale.advisor_id');
  expect(sql).toContain('NOT EXISTS (SELECT 1 FROM advisor_commission_payout_items item WHERE item.sale_id = sale.id)');
  expect(sql).not.toMatch(/DELETE|commission_cop\s*=/i);
});
