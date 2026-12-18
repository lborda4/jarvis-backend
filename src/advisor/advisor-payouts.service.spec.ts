import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AdvisorPayoutsService, payoutSnapshot } from './advisor-payouts.service';
const requestId = '37f4d313-9d2c-4efc-907a-ff849773bf89';
function fixture() {
  const pending = [{ id: 'sale', amount: '25000.00' }];
  let existing: { advisor_id: string } | undefined;
  const query = jest.fn(async (sql: string) => {
    if (sql.startsWith('SELECT id FROM advisors')) return [{ id: 'advisor' }];
    if (sql.startsWith('SELECT advisor_id')) return existing ? [existing] : [];
    if (sql.includes('SELECT sale.id,')) return pending;
    if (sql.includes('AS total,')) return [{ total: '80000.00', month: '25000.00', paid: '55000.00', pending: '25000.00' }];
    if (sql.includes('SELECT payout.id')) return [];
    return [];
  });
  const manager = { query };
  const transaction = jest.fn(async (first, work?) => (work ?? first)(manager));
  return { service: new AdvisorPayoutsService({ transaction } as never), pending, query, transaction, existing: (id: string) => { existing = { advisor_id: id }; } };
}
it('scopes the balance and uses the Colombian paid-sale month', async () => {
  const f = fixture(); const result = await f.service.summary('advisor');
  expect(result).toMatchObject({ advisorId: 'advisor', totalCommissionCop: 80000, monthCommissionCop: 25000, paidCommissionCop: 55000, pendingCommissionCop: 25000 });
  expect(f.transaction).toHaveBeenCalledWith('REPEATABLE READ', expect.any(Function));
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('AS total,'), ['advisor', expect.stringContaining('T00:00:00-05:00'), expect.stringContaining('T00:00:00-05:00')]);
});
it('locks the payout, snapshots only the displayed eligible sales and retains the audit amounts', async () => {
  const f = fixture(); await f.service.pay('advisor', 'admin', { requestId, snapshot: payoutSnapshot(f.pending) });
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['advisor-payout:advisor']);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE OF sale'), ['advisor']);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO advisor_commission_payouts'), [requestId, 'advisor', 'admin', ['sale']]);
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO advisor_commission_payout_items'), [requestId, ['sale']]);
});
it('rejects a stale balance before writing when another sale is paid or a commission changes', async () => {
  const f = fixture(); const snapshot = payoutSnapshot(f.pending); f.pending.push({ id: 'new-sale', amount: '100.00' });
  await expect(f.service.pay('advisor', 'admin', { requestId, snapshot })).rejects.toBeInstanceOf(ConflictException);
  expect(f.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
});
it('retries the same request without paying newly accrued commissions', async () => {
  const f = fixture(); f.existing('advisor');
  await f.service.pay('advisor', 'admin', { requestId, snapshot: payoutSnapshot([]) });
  expect(f.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
});
it('rejects another advisor request and an empty balance', async () => {
  const f = fixture(); f.existing('another');
  await expect(f.service.pay('advisor', 'admin', { requestId, snapshot: payoutSnapshot([]) })).rejects.toBeInstanceOf(ConflictException);
  const empty = fixture(); empty.pending.length = 0;
  await expect(empty.service.pay('advisor', 'admin', { requestId, snapshot: payoutSnapshot([]) })).rejects.toBeInstanceOf(ConflictException);
});
it('rejects missing advisors and malformed requests', async () => {
  const f = fixture(); f.query.mockResolvedValue([]);
  await expect(f.service.summary('missing')).rejects.toBeInstanceOf(NotFoundException);
  await expect(f.service.pay('advisor', 'admin', { requestId: 'bad', snapshot: '' })).rejects.toBeInstanceOf(BadRequestException);
});
it('snapshot is stable across row order and changes with the commission amount', () => {
  const rows = [{ id: 'b', amount: '1.00' }, { id: 'a', amount: '2.00' }];
  expect(payoutSnapshot(rows)).toBe(payoutSnapshot([...rows].reverse()));
  expect(payoutSnapshot(rows)).not.toBe(payoutSnapshot([{ id: 'b', amount: '2.00' }, rows[1]]));
});

it('excludes cancelled commissions from both the available balance and the payout snapshot', async () => {
  const f = fixture(); await f.service.summary('advisor');
  const queries = f.query.mock.calls.map(([sql]) => sql);
  expect(queries.find(sql => sql.includes('AS total,'))).toContain('sale.commission_cancelled_at IS NULL');
  expect(queries.find(sql => sql.includes('SELECT sale.id,'))).toContain('sale.commission_cancelled_at IS NULL');
});
