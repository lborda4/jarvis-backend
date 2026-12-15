import { listJarvisTopUps } from '../plan/jarvis-top-ups';
import { AdminService } from '../admin/admin.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { UserCompany } from '../auth/entities/user-company.entity';
import { AdvisorSale } from './advisor-sale.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { CompanyPersonType } from '../company/enums/company-person-type.enum';
import { ElectronicDocumentType } from '../electronic-document/enums/electronic-document-type.enum';
import type { Advisor } from '../auth/entities/advisor.entity';

function setup() {
  let company: Record<string, unknown>, integration: Record<string, unknown>, sale: Record<string, unknown>;
  const sales: Record<string, unknown>[] = [];
  const plan = { id: 'plan', name: 'Siigo Plus', code: 'siigo-plus', provider: IntegrationProvider.SIIGO, commissionClass: 'PLUS', salePriceCop: '100000.00', active: true };
  const advisor = { id: 'advisor', user: { email: 'advisor@example.com', name: 'Laura' } } as Advisor;
  const companyRepo = { create: value => ({ id: 'company', createdAt: new Date(), ...value }), save: jest.fn(async value => { company = value; return value; }), findOne: jest.fn(async () => ({ ...company, integrations: [integration] })) };
  const integrations = { findOne: jest.fn(async () => null), create: value => ({ id: 'integration', ...value }), save: jest.fn(async value => { integration = value; return value; }) };
  const links = { findOne: jest.fn(), create: value => value, save: jest.fn() };
  const builder = { insert: () => builder, values: value => { sale = value; sales.push(value); return builder; }, orIgnore: () => builder, execute: jest.fn() };
  const manager = { getRepository: entity => entity === Company ? companyRepo : entity === Integration ? integrations : entity === UserCompany ? links : entity === AdvisorSale ? { createQueryBuilder: () => builder } : null };
  const db = { transaction: jest.fn(async work => work(manager)) };
  const service = new AdminService(db as never, { findByNit: async () => null } as never, { findById: async () => plan } as never, {} as never,
    { normalizeDocumentTypes: values => values ?? [], resolveIncludedDocumentTypes: () => [] } as never, {} as never, {} as never, {} as never);
  const input = { name: 'Cliente', nit: '900123456', registrationEmail: 'client@example.com', personType: CompanyPersonType.LEGAL_ENTITY,
    integrations: [IntegrationProvider.SIIGO], siigoPlanId: 'plan', includedDocumentTypes: [ElectronicDocumentType.SUPPORT_DOCUMENT], commercial: 'Forged owner' };
  return { service, input, advisor, plan, links, db, companyRepo, sales, sale: () => sale };
}
it('reuses company creation, assigning the advisor without granting operational company membership', async () => {
  const f = setup(); const result = await f.service.createCompany(f.input, 'advisor-user', f.advisor);
  expect(result.company).toMatchObject({ advisorId: 'advisor', commercial: 'Laura', registrationEmail: 'client@example.com' });
  expect(f.links.findOne).not.toHaveBeenCalled(); expect(f.links.save).not.toHaveBeenCalled();
  expect(f.sale()).toMatchObject({ advisorId: 'advisor', priceCop: '100000.00', commissionRate: '15.00', commissionCop: '15000.00', paidAt: null });
});
it('rejects unconfigured prices/classes and Bold before creating a company', async () => {
  const f = setup(); f.plan.commissionClass = null as never;
  await expect(f.service.createCompany(f.input, 'advisor-user', f.advisor)).rejects.toThrow('clase'); expect(f.db.transaction).not.toHaveBeenCalled();
  await expect(f.service.createCompany({ ...f.input, integrations: [IntegrationProvider.BOLD] }, 'advisor-user', f.advisor)).rejects.toThrow('Siigo o Jarvis');
  expect(f.companyRepo.save).not.toHaveBeenCalled();
});

it('creates an advisor Jarvis company with document and payroll top-ups without a token or digital certificate', async () => {
  const f = setup();
  Object.assign(f.plan, { provider: IntegrationProvider.JARVIS, documentLimit: 50,
    commercialTerms: { priceCop: 230000, billingMonths: 12, employeeLimit: 2, modules: ['BILLING', 'PAYROLL'] } });
  const nextPyme = { getCertificateTerm: jest.fn().mockRejectedValue(new Error('Certificate unavailable')), configureProductionEnvironment: jest.fn(), assignDocumentPackage: jest.fn() };
  Object.assign(f.service, { nextPymeApiClient: nextPyme });
  const result = await f.service.createCompany({ ...f.input, integrations: [IntegrationProvider.JARVIS], jarvisPlanId: 'plan',
    jarvisTopUpCodes: ['documents_250', 'payroll_1'] }, 'advisor-user', f.advisor);
  expect(result.company).toMatchObject({ advisorId: 'advisor', commercial: 'Laura', nextPymeToken: null, billingMonths: 12 });
  expect(result.company.integrations[0]).toMatchObject({ jarvisCertificateTerm: null, pendingInitialDocuments: 51,
    commercialTopUps: [expect.objectContaining({ code: 'documents_250' }), expect.objectContaining({ code: 'payroll_1' })] });
  expect(f.links.save).not.toHaveBeenCalled();
  expect(nextPyme.getCertificateTerm).not.toHaveBeenCalled();
  expect(nextPyme.configureProductionEnvironment).not.toHaveBeenCalled();
  expect(nextPyme.assignDocumentPackage).not.toHaveBeenCalled();
  expect(f.sale()).toMatchObject({ advisorId: 'advisor', companyId: 'company' });
  expect(f.sales).toHaveLength(3);
  const catalogPrice = listJarvisTopUps().find(item => item.code === 'documents_250')!.priceCop;
  expect(f.sales.find(sale => sale.productCode === 'documents_250')).toMatchObject({ kind: 'TOP_UP', priceCop: catalogPrice.toFixed(2), commissionRate: '20.00', commissionCop: (catalogPrice * 0.2).toFixed(2), paidAt: null, activation: 'APPLIED' });
});

it.each([IntegrationProvider.SIIGO, IntegrationProvider.JARVIS])('admin crea empresas %s sin asesor ni comisión aunque escriba un comercial o envíe un advisorId', async provider => {
  const f = setup();
  Object.assign(f.plan, { provider, documentLimit: 50 });
  const result = await f.service.createCompany({ ...f.input,
    integrations: [provider], jarvisPlanId: 'plan', commercial: 'Laura',
    advisorId: f.advisor.id,
  } as typeof f.input, 'admin-user');
  expect(result.company.advisorId).toBeNull();
  expect(f.companyRepo.save).toHaveBeenCalledWith(expect.objectContaining({ advisorId: null }));
  expect(f.sales).toHaveLength(0);
  expect(f.links.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'admin-user', companyId: 'company' }));
});
it('no exige configurar comisiones para crear una empresa desde admin', async () => {
  const f = setup(); f.plan.commissionClass = null as never;
  await expect(f.service.createCompany(f.input, 'admin-user')).resolves.toHaveProperty('company.advisorId', null);
  expect(f.sales).toHaveLength(0);
});
