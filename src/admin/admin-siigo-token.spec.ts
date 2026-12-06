import { AdminService } from './admin.service';
import { Company } from '../company/entities/company.entity';
import { CompanyPersonType } from '../company/enums/company-person-type.enum';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';

it('crea Tu token desde Siigo sin credenciales ni selección contable y prepara el acceso de descargas en la misma transacción', async () => {
  const plan = { id: 'token-plan', code: 'PURCHASE_DOWNLOADS', name: 'Tu token', provider: IntegrationProvider.SIIGO, includedDocumentTypes: ['PURCHASE_INVOICE'], documentLimit: 100 };
  const company: any = { id: 'company', createdAt: new Date(), integrations: [] };
  const companies = { findByNit: jest.fn().mockResolvedValue(null), findOne: jest.fn().mockResolvedValue(company),
    create: jest.fn(value => ({ ...company, ...value })), save: jest.fn(async value => Object.assign(company, value)) };
  const integrations = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn(value => value),
    save: jest.fn(async value => { company.integrations = [value]; return value; }) };
  const links = { findOne: jest.fn().mockResolvedValue({}), create: jest.fn(), save: jest.fn() };
  const query = jest.fn().mockResolvedValue([]);
  const transaction = jest.fn(async work => work({ query, getRepository: entity => entity === Company ? companies : entity === Integration ? integrations : links }));
  const nextpyme = { configureProductionEnvironment: jest.fn() };
  const service = new AdminService({ transaction } as any, companies as any, { findById: jest.fn().mockResolvedValue(plan) } as any, {} as any,
    { normalizeDocumentTypes: () => [], resolveIncludedDocumentTypes: value => value.includedDocumentTypes } as any, {} as any, {} as any, nextpyme as any);
  const result = await service.createCompany({ registrationEmail: 'client@example.com', nit: '900123456', name: 'Cliente',
    personType: CompanyPersonType.LEGAL_ENTITY, integrations: [IntegrationProvider.SIIGO], siigoPlanId: plan.id }, 'admin');
  expect(result.company.integrations).toHaveLength(1);
  expect(result.company.integrations[0]).toMatchObject({ provider: 'SIIGO', plan: { id: plan.id }, includedDocumentTypes: ['PURCHASE_INVOICE'] });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO purchase_download_accounts'), ['company', plan.id]);
  expect(nextpyme.configureProductionEnvironment).not.toHaveBeenCalled();
});
