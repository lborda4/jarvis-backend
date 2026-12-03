import { UserCompaniesRepository } from './user-companies.repository';
import { SHARED_DEMO_COMPANY_ID } from '../../advisor/shared-demo.constants';

it('ensures only active administrators receive the shared demo membership before listing companies', async () => {
  const repository = { query: jest.fn().mockResolvedValue([]), find: jest.fn().mockResolvedValue([]) };
  Object.assign(repository, {manager: {transaction: async (work: (manager: unknown) => Promise<void>) => work(repository)}});
  const links = new UserCompaniesRepository(repository as never);
  await links.findAllByUserId('admin', true);
  expect(repository.query).toHaveBeenCalledWith(expect.stringContaining("u.active=true AND u.role='admin'"), ['admin', SHARED_DEMO_COMPANY_ID]);
  const sql = repository.query.mock.calls[1][0];
  expect(sql).toContain('c.is_demo=true');
  expect(sql).toContain('ON CONFLICT DO NOTHING');
  expect(sql).toContain('NOT EXISTS');
  expect(repository.query).toHaveBeenCalledTimes(2);
  expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({where:{userId:'admin'}}));
});

it('does not add memberships during normal user and advisor listings', async () => {
  const repository = { query: jest.fn(), find: jest.fn().mockResolvedValue([]) };
  await new UserCompaniesRepository(repository as never).findAllByUserId('user');
  expect(repository.query).not.toHaveBeenCalled();
});
