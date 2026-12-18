import { ForbiddenException } from '@nestjs/common';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { ElectronicDocumentType } from '../electronic-document/enums/electronic-document-type.enum';
import { SubscriptionStatus } from './enums/subscription-status.enum';
import { PlanSubscriptionService } from './plan-subscription.service';
import { SubscriptionAccessInterceptor } from './subscription-access.interceptor';
import { IntegrationsService } from '../integration/integrations.service';

const token = { id: 'token', name: 'Tu token', provider: IntegrationProvider.SIIGO, code: 'PURCHASE_DOWNLOADS', documentLimit: 100, includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE] };
const accounting = { ...token, id: 'accounting', code: 'SIIGO_UNLIMITED', name: 'Ilimitado' };
function fixture(previous: any = accounting, target: any = token) {
  const query = jest.fn().mockResolvedValue([]);
  const save = jest.fn(async value => value);
  const manager = { query, getRepository: () => ({ save }) };
  const transaction = jest.fn(async work => work(manager));
  const integration: any = { companyId: 'company', provider: IntegrationProvider.SIIGO, plan: previous, planId: previous.id,
    subscriptionStartedAt: new Date('2026-01-01'), subscriptionStatus: SubscriptionStatus.ACTIVE,
    includedDocumentTypes: [ElectronicDocumentType.SUPPORT_DOCUMENT], documentLimits: { SUPPORT_DOCUMENT: 500 } };
  const repository = { save, findByCompanyAndProviderWithPlan: jest.fn().mockResolvedValue(integration) };
  const service = new PlanSubscriptionService({ findById: jest.fn().mockResolvedValue(target) } as any, repository as any,
    { manager: { query, connection: { transaction } } } as any, {} as any, {} as any);
  return { service, query, save, transaction, integration, repository };
}

describe('Tu token como plan SIIGO', () => {
  it('cambia desde causación de forma atómica, elimina cupos heredados y conserva el inicio de consumo', async () => {
    const f = fixture();
    await f.service.assignPlan({ integration: f.integration, planId: token.id });
    expect(f.transaction).toHaveBeenCalledTimes(1);
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ plan: token, documentLimits: null,
      subscriptionStartedAt: new Date('2026-01-01'), includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE] }));
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO purchase_download_accounts'), ['company', 'token']);
    const upsert = f.query.mock.calls.find(([sql]) => sql.includes('ON CONFLICT'))![0];
    expect(upsert).not.toContain('period_start=');
    expect(upsert).not.toContain('expires_at=');
  });
  it('cambiar a causación revoca las descargas sin borrar documentos ni consumo', async () => {
    const f = fixture(token, accounting);
    await f.service.assignPlan({ integration: f.integration, planId: accounting.id });
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET active=false'), ['company']);
    expect(f.query.mock.calls.some(([sql]) => /DELETE|TRUNCATE/.test(sql))).toBe(false);
  });
  it('muestra consumo de descargas, no documentos causados en Siigo', async () => {
    const f = fixture(token);
    f.query.mockResolvedValue([{ used: 37, active: true, expires_at: null }]);
    expect(await f.service.getSubscription('company', IntegrationProvider.SIIGO)).toMatchObject({ documentLimit: 100, documentsUsed: 37, remaining: 63 });
    expect(f.query).toHaveBeenCalledWith(expect.stringContaining('purchase_download_documents'), ['company']);
  });
  it('el plan de descargas no permite crear documentos contables', async () => {
    const f = fixture(token);
    await expect(f.service.resolveAllowedQuantity({ companyId: 'company', provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE, requestedQuantity: 1 })).rejects.toThrow(ForbiddenException);
  });
  it('descubre SIIGO y su modalidad sin inventar un proveedor separado', async () => {
    const service = new IntegrationsService({ findActiveProvidersByCompanyId: jest.fn().mockResolvedValue([{ provider: 'SIIGO', plan: token }]) } as any);
    expect(await service.getActiveProviders('company')).toEqual({ providers: ['SIIGO'], siigoPlanCode: token.code });
  });
  it.each(['GET', 'POST'])('bloquea %s a la API contable incluso con credenciales antiguas', async method => {
    const next = { handle: jest.fn() };
    const interceptor = new SubscriptionAccessInterceptor({ findActiveProvidersByCompanyId: jest.fn().mockResolvedValue([{ provider: 'SIIGO', plan: token }]) } as any);
    const context = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { companyId: 'company' }, method, url: '/integrations/siigo/accounts' }) }) };
    await expect(interceptor.intercept(context as any, next as any)).rejects.toThrow(ForbiddenException);
    expect(next.handle).not.toHaveBeenCalled();
  });
});

it('asigna un nuevo plan personalizado de Tu token y crea su cuenta de descargas', async () => {
  const custom = { ...token, code: 'PURCHASE_DOWNLOADS_CUSTOM_123' };
  const f = fixture(accounting, custom);
  await f.service.assignPlan({ integration: f.integration, planId: custom.id });
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO purchase_download_accounts'), ['company', custom.id]);
  expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ plan: custom, includedDocumentTypes: ['PURCHASE_INVOICE'] }));
});
