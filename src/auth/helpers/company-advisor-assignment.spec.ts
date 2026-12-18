import { changeCompanyAdvisor } from './company-advisor-assignment';
import type { Company } from '../../company/entities/company.entity';

function setup(advisorId: string | null = 'old') {
  const company = { id: 'company', advisorId, commercial: 'Anterior' } as Company;
  const manager = { query: jest.fn().mockResolvedValue([]) };
  return { company, manager };
}
it.each([null, 'new'])('cancels unsettled commissions when removing or replacing the advisor with %s', async next => {
  const f = setup();
  await changeCompanyAdvisor(f.manager as never, f.company, next, next ? 'Nuevo' : null, 'old');
  expect(f.company.advisorId).toBe(next);
  expect(f.manager.query.mock.calls[0]).toEqual([expect.stringContaining('pg_advisory_xact_lock'), ['advisor-payout:old']]);
  expect(f.manager.query.mock.calls[1]).toEqual([expect.stringContaining('NOT EXISTS (SELECT 1 FROM advisor_commission_payout_items'), ['company', 'old']]);
  expect(f.manager.query.mock.calls[1][0]).toContain('commission_cancelled_at IS NULL');
});
it.each([null, 'old'])('does not cancel commissions when the assignment stays at %s', async advisorId => {
  const f = setup(advisorId);
  await changeCompanyAdvisor(f.manager as never, f.company, advisorId, 'Nombre');
  expect(f.manager.query).not.toHaveBeenCalled();
});
it('does not restore old commissions when assigning a previously unlinked client', async () => {
  const f = setup(null);
  await changeCompanyAdvisor(f.manager as never, f.company, 'new', 'Nuevo');
  expect(f.manager.query).not.toHaveBeenCalled();
});
it('rejects a stale assignment before cancelling anything', async () => {
  const f = setup();
  await expect(changeCompanyAdvisor(f.manager as never, f.company, null, null, 'other')).rejects.toThrow('cambió');
  expect(f.manager.query).not.toHaveBeenCalled();
  expect(f.company.advisorId).toBe('old');
});
