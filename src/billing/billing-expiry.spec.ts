import { BillingService } from './billing.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';

const term = {
  startsAt: '2026-11-15T05:00:00.000Z',
  endsAt: '2027-11-15T05:00:00.000Z',
  checkedAt: '2026-11-30T05:00:00.000Z',
};
function fixture() {
  const company: any = {
    id: 'company',
    nit: '900123456',
    name: 'Empresa',
    nextPymeToken: 'company-token',
    isDemo: false,
    createdAt: new Date('2026-01-01'),
    commercialActivity: [],
  };
  const stored: any = {
    id: 'integration',
    companyId: company.id,
    provider: IntegrationProvider.JARVIS,
    active: true,
    plan: { id: 'legacy', name: 'Anterior', commercialTerms: null },
    subscriptionStatus: 'ACTIVE',
    subscriptionStartedAt: new Date('2026-01-01'),
    createdAt: new Date('2026-01-01'),
    jarvisCertificateTerm: null,
    jarvisDocumentCycle: {
      id: 'existing-cycle',
      startedAt: '2026-01-01T05:00:00Z',
    },
    topUpOperations: [{ id: 'existing-top-up' }],
  };
  const issuer = { nextPymeToken: 'issuer-token' };
  const companies = {
    findOne: jest.fn(async ({ where }: any) =>
      where.id === company.id ? company : issuer,
    ),
  };
  const integrations = {
    find: jest.fn(async () => [{ ...stored }]),
    findOne: jest.fn(async () => ({ ...stored })),
    update: jest.fn(async (_id, values) => {
      Object.assign(stored, values);
    }),
  };
  const manager = {
    getRepository: (entity: any): any =>
      entity === Company
        ? companies
        : entity === Integration
          ? integrations
          : { find: async () => [] },
  };
  const db: any = {
    ...manager,
    manager,
    transaction: async (work: any) => work(manager),
  };
  const nextPyme = { getCertificateTerm: jest.fn(async () => term) };
  const service = new BillingService(
    db,
    {
      getSubscription: async () => ({
        documentLimit: 50,
        documentsUsed: 5,
        remaining: 45,
      }),
    } as never,
    { available: false } as never,
    nextPyme as never,
  );
  return { service, company, stored, nextPyme, integrations, companies, issuer };
}

it('obtiene y persiste el vencimiento faltante y no vuelve a consultar al entrar otra vez', async () => {
  const f = fixture();
  const before = {
    start: f.stored.subscriptionStartedAt,
    cycle: f.stored.jarvisDocumentCycle,
    topUps: f.stored.topUpOperations,
  };
  const result = await f.service.overview('company');
  expect(result.subscriptions[0].access.expiresAt).toBe(term.endsAt);
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith(
    '900123456',
    'issuer-token',
  );
  expect(f.integrations.update).toHaveBeenCalledWith('integration', {
    jarvisCertificateTerm: term,
  });
  expect(f.stored.subscriptionStartedAt).toEqual(before.start);
  expect(f.stored.jarvisDocumentCycle).toEqual(before.cycle);
  expect(f.stored.topUpOperations).toEqual(before.topUps);
  await f.service.overview('company');
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledTimes(1);
});
it('no consulta nada adicional cuando ya está guardado el vencimiento del certificado', async () => {
  const f = fixture();
  f.stored.jarvisCertificateTerm = term;
  expect((await f.service.overview('company')).subscriptions[0].access.expiresAt).toBe(term.endsAt);
  expect(f.nextPyme.getCertificateTerm).not.toHaveBeenCalled();
  expect(f.integrations.update).not.toHaveBeenCalled();
});
it('consulta el certificado aunque el plan calcule un aniversario desde la creación', async () => {
  const f = fixture();
  f.stored.plan.commercialTerms = { billingMonths: 12, modules: ['BILLING'], employeeLimit: null };
  const result = await f.service.overview('company');
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith('900123456', 'issuer-token');
  expect(result.subscriptions[0].access.expiresAt).toBe(term.endsAt);
  expect(f.integrations.update).toHaveBeenCalledWith('integration', { jarvisCertificateTerm: term });
});
it('no presenta la fecha calculada desde la creación si NextPyme no devuelve el certificado', async () => {
  const f = fixture();
  f.stored.plan.commercialTerms = { billingMonths: 12, modules: ['BILLING'], employeeLimit: null };
  f.nextPyme.getCertificateTerm.mockRejectedValueOnce(new Error('Unavailable'));
  expect((await f.service.overview('company')).subscriptions[0].access.expiresAt).toBeNull();
  expect(f.integrations.update).not.toHaveBeenCalled();
});
it('comparte la consulta entre cargas simultáneas y usa el emisor cuando no hay token propio', async () => {
  const f = fixture();
  f.company.nextPymeToken = null;
  let release!: (value: typeof term) => void;
  f.nextPyme.getCertificateTerm.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const requests = [
    f.service.overview('company'),
    f.service.overview('company'),
  ];
  for (let i = 0; i < 20 && !release; i++) await Promise.resolve();
  expect(release).toBeDefined();
  release(term);
  await Promise.all(requests);
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledTimes(1);
  expect(f.nextPyme.getCertificateTerm).toHaveBeenCalledWith(
    '900123456',
    'issuer-token',
  );
});
it('conserva una fecha guardada mientras la consulta estaba en curso', async () => {
  const f = fixture();
  const saved = { ...term, endsAt: '2028-11-15T05:00:00.000Z' };
  f.nextPyme.getCertificateTerm.mockImplementation(async () => {
    f.stored.jarvisCertificateTerm = saved;
    return term;
  });
  expect(
    (await f.service.overview('company')).subscriptions[0].access.expiresAt,
  ).toBe(saved.endsAt);
  expect(f.integrations.update).not.toHaveBeenCalled();
});
it('mantiene disponible el panel si el certificado no está disponible y permite reintentar', async () => {
  const f = fixture();
  f.nextPyme.getCertificateTerm.mockRejectedValueOnce(new Error('Unavailable'));
  expect(
    (await f.service.overview('company')).subscriptions[0].access.expiresAt,
  ).toBeNull();
  expect(f.integrations.update).not.toHaveBeenCalled();
  expect(
    (await f.service.overview('company')).subscriptions[0].access.expiresAt,
  ).toBe(term.endsAt);
});
it('no consulta certificados reales en la empresa demo', async () => {
  const f = fixture();
  f.company.isDemo = true;
  await f.service.overview('company');
  expect(f.nextPyme.getCertificateTerm).not.toHaveBeenCalled();
});

it('never uses the customer token when the Jarvis issuer token is missing', async () => {
  const f = fixture(); f.issuer.nextPymeToken = '';
  expect((await f.service.overview('company')).subscriptions[0].access.expiresAt).toBeNull();
  expect(f.nextPyme.getCertificateTerm).not.toHaveBeenCalled();
  expect(f.integrations.update).not.toHaveBeenCalled();
});
