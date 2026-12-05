import { AuthService } from './auth.service';
import { UserRole } from './enums/user-role.enum';
import { AuthenticatedUserResolverService } from './services/authenticated-user-resolver.service';
import { isPanelRequest } from './helpers/panel-request.helper';

jest.mock('bcrypt', () => ({ compare: jest.fn().mockResolvedValue(true) }));

function setup(role = UserRole.ADMIN) {
  const user = { id: 'user', name: 'Usuario', email: 'user@example.test', role, active: true, passwordChangedAt: null as Date | null };
  const users = { findById: jest.fn(async () => user), findByEmail: jest.fn(async () => user), findForAuthentication: jest.fn(async () => user) };
  const links = { findAllByUserId: jest.fn().mockResolvedValue([]), findByUserIdAndCompanyId: jest.fn(), findForAuthentication: jest.fn() };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed'), verifyAsync: jest.fn().mockResolvedValue({ sub: user.id, type: 'refresh', companyId: 'previous-demo' }) };
  const quota = { getSubscription: jest.fn() };
  const auth = new AuthService({} as never, jwt as never, { get: () => 'secret' } as never, users as never, links as never, quota as never, {} as never);
  const resolver = new AuthenticatedUserResolverService(users as never, links as never);
  return { user, users, links, jwt, quota, auth, resolver };
}

it.each([UserRole.ADMIN, UserRole.ADVISOR])('abre y renueva el panel %s sin leer empresas, demo ni cuotas', async role => {
  const f = setup(role);
  expect((await f.auth.login({ email: f.user.email, password: 'password' })).companies).toEqual([]);
  expect((await f.auth.getMe({ userId: f.user.id, email: f.user.email, companyId: null })).companies).toEqual([]);
  await f.auth.refresh({ refreshToken: 'refresh', context: 'panel' });
  expect(f.jwt.signAsync).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: 'previous-demo' }), expect.anything());
  expect(f.links.findAllByUserId).not.toHaveBeenCalled();
  expect(f.links.findByUserIdAndCompanyId).not.toHaveBeenCalled();
  expect(f.quota.getSubscription).not.toHaveBeenCalled();
});

it.each([UserRole.ADMIN, UserRole.ADVISOR])('ignora la empresa de un token anterior solo en el panel %s', async role => {
  const f = setup(role);
  expect(await f.resolver.resolve({ sub: f.user.id, email: f.user.email, companyId: 'previous-demo', type: 'access' }, { panel: true })).toMatchObject({ companyId: null });
  expect(f.links.findForAuthentication).not.toHaveBeenCalled();
  await expect(f.resolver.resolve({ sub: f.user.id, email: f.user.email, companyId: 'previous-demo', type: 'access' })).rejects.toThrow();
  expect(f.links.findForAuthentication).toHaveBeenCalledWith(f.user.id, 'previous-demo');
});

it('carga las empresas y concede la demo administrativa únicamente al pedir el selector', async () => {
  const f = setup();
  f.links.findAllByUserId.mockResolvedValue([{ company: { id: 'demo', nit: '123', name: 'Demo', isDemo: true } }]);
  await f.auth.login({ email: f.user.email, password: 'password' });
  expect(f.links.findAllByUserId).not.toHaveBeenCalled();
  expect(await f.auth.listAvailableCompanies({ userId: f.user.id, email: f.user.email })).toMatchObject({ companies: [{ id: 'demo', isDemo: true }] });
  expect(f.links.findAllByUserId).toHaveBeenCalledWith(f.user.id, true);
});

it('no permite a un usuario normal saltarse el vínculo de empresa usando contexto de panel', async () => {
  const f = setup(UserRole.USER);
  await expect(f.resolver.resolve({ sub: f.user.id, email: f.user.email, companyId: 'foreign', type: 'access' }, { panel: true })).rejects.toThrow();
  await expect(f.auth.refresh({ refreshToken: 'refresh', context: 'panel' })).rejects.toThrow();
});

it('mantiene las comprobaciones de usuario activo y revocación de sesión en el panel', async () => {
  const f = setup();
  f.user.active = false;
  await expect(f.resolver.resolve({ sub: f.user.id, email: f.user.email, type: 'access' }, { panel: true })).rejects.toThrow();
  f.user.active = true;
  f.user.passwordChangedAt = new Date('2026-01-02');
  await expect(f.resolver.resolve({ sub: f.user.id, email: f.user.email, type: 'access', iat: 1 }, { panel: true })).rejects.toThrow();
});

it('limita la resolución sin empresa a las rutas del panel y al selector explícito', () => {
  for (const url of ['/admin', '/admin/companies', '/advisor/dashboard', '/auth/me?context=panel', '/auth/companies']) expect(isPanelRequest({ url })).toBe(true);
  for (const url of ['/administration', '/advisor-tools', '/auth/me', '/auth/switch-company', '/products?context=panel']) expect(isPanelRequest({ url })).toBe(false);
});
