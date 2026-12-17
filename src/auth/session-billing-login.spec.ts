import { AuthService } from './auth.service';
import { UserRole } from './enums/user-role.enum';
import { buildAuthMeResponse, buildAuthTokensResponse } from './mappers/auth-response.mapper';
import type { Company } from '../company/entities/company.entity';
import type { User } from './entities/user.entity';

jest.mock('bcrypt', () => ({ compare: jest.fn().mockResolvedValue(true) }));
const status = { companyId: 'company', checkedAt: '2026-12-16T15:00:00Z', access: [], documents: [], resolutions: [] };
function setup() {
  const company = { id: 'company', name: 'Client', nit: '901485265' } as Company;
  const user = { id: 'user', name: 'Client', email: 'user@example.test', role: UserRole.USER, active: true } as User;
  const users = { findById: jest.fn().mockResolvedValue(user), findByEmail: jest.fn().mockResolvedValue(user) };
  const links = { findAllByUserId: jest.fn().mockResolvedValue([{ company }]), findByUserIdAndCompanyId: jest.fn().mockResolvedValue({ company }) };
  const plan = { getSessionBillingStatus: jest.fn().mockResolvedValue(status), getSubscription: jest.fn() };
  const service = new AuthService({} as never, { signAsync: jest.fn().mockResolvedValue('signed') } as never, { get: () => 'secret' } as never, users as never, links as never, plan as never, {} as never);
  return { service, company, user, plan, links };
}

it('includes billing information in login, session restoration and company switch responses', async () => {
  const f = setup();
  expect((await f.service.login({ email: f.user.email, password: 'password' })).user.billingStatus).toEqual(status);
  expect((await f.service.getMe({ userId: 'user', email: f.user.email, companyId: 'company' })).user.billingStatus).toEqual(status);
  const switched = await f.service.switchCompany({ userId: 'user', email: f.user.email, companyId: 'old' }, { companyId: 'company' });
  expect(switched.user.billingStatus).toEqual(status);
  expect(f.plan.getSessionBillingStatus).toHaveBeenCalledTimes(3);
  expect(f.plan.getSubscription).not.toHaveBeenCalled();
});

it('does not attach another company summary to either auth response', () => {
  const f = setup(); const foreign = { ...status, companyId: 'foreign' };
  expect(buildAuthMeResponse(f.user, f.company, [], null, foreign).user.billingStatus).toBeUndefined();
  expect(buildAuthTokensResponse('access', 'refresh', f.user, f.company, [], null, foreign).user.billingStatus).toBeUndefined();
});

it('keeps login available if the billing summary cannot be loaded, without inventing values', async () => {
  const f = setup(); f.plan.getSessionBillingStatus.mockRejectedValue(new Error('database unavailable'));
  expect((await f.service.login({ email: f.user.email, password: 'password' })).user.billingStatus).toBeUndefined();
});
