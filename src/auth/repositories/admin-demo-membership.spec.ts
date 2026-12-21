import { UserCompaniesRepository } from './user-companies.repository';

it('links every existing company to an active administrator before loading the selector', async () => {
  const repository = { query: jest.fn().mockResolvedValue([]), find: jest.fn().mockResolvedValue([]) };
  Object.assign(repository, { manager: { transaction: async work => work(repository) } });
  await new UserCompaniesRepository(repository as never).findAllByUserId('admin', true);
  expect(repository.query).toHaveBeenCalledWith(expect.stringContaining("u.active=true AND u.role='admin'"), ['admin']);
  const sql = repository.query.mock.calls[1][0];
  expect(sql).toContain('CROSS JOIN companies c');
  expect(sql).not.toContain('c.id=$2');
  expect(sql).not.toContain('is_demo');
  expect(sql).toContain('ON CONFLICT DO NOTHING');
  expect(sql).toContain('NOT EXISTS');
  expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'admin' } }));
});
it('returns the memberships including newly added companies on each selector load', async () => {
  const repository = { query: jest.fn().mockResolvedValue([]), find: jest.fn().mockResolvedValueOnce([{ companyId: 'old' }]).mockResolvedValueOnce([{ companyId: 'old' }, { companyId: 'new' }]) };
  Object.assign(repository, { manager: { transaction: async work => work(repository) } });
  const links = new UserCompaniesRepository(repository as never);
  expect(await links.findAllByUserId('admin', true)).toHaveLength(1);
  expect(await links.findAllByUserId('admin', true)).toHaveLength(2);
  expect(repository.query).toHaveBeenCalledTimes(4);
});
it.each(['user', 'advisor'])('does not create memberships for a normal %s listing', async id => {
  const repository = { query: jest.fn(), find: jest.fn().mockResolvedValue([]) };
  await new UserCompaniesRepository(repository as never).findAllByUserId(id);
  expect(repository.query).not.toHaveBeenCalled();
  expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: id } }));
});
