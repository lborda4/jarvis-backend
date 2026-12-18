import { BadRequestException } from '@nestjs/common';
import { createAdminPlanValues } from './admin-plan-creation';
import { AdminService } from './admin.service';
import { isSiigoTokenPlan } from '../plan/siigo-token-plan';
import type { CreateAdminPlanRequestDto } from './dto/admin-plan.dto';

const base = (): CreateAdminPlanRequestDto => ({ name: ' Plan nuevo ', product: 'JARVIS', documentLimit: 50, salePriceCop: 100000.5, commissionClass: 'BASIC',
  jarvis: { modules: ['BILLING', 'PAYROLL'], billingMonths: 12, employeeLimit: 2, includesDigitalCertificate: true, includesRadian: true } });
it('crea términos comerciales utilizables por asignación, cupos y comisiones Jarvis', () => {
  const plan = createAdminPlanValues(base());
  expect(plan).toMatchObject({ name: 'Plan nuevo', provider: 'JARVIS', documentLimit: 50, salePriceCop: '100000.50', commissionClass: 'BASIC', active: true,
    commercialTerms: { priceCop: 100000.5, billingMonths: 12, employeeLimit: 2, modules: ['BILLING', 'PAYROLL'] } });
  expect(plan.code).toMatch(/^JARVIS_CUSTOM_[a-f0-9]{32}$/);
  expect(createAdminPlanValues(base()).code).not.toBe(plan.code);
});
it('admite nómina ilimitada sin habilitar documentos ni Radian', () => {
  const request = base(); request.documentLimit = null; request.jarvis = { ...request.jarvis!, modules: ['PAYROLL'], employeeLimit: null, includesRadian: false };
  expect(createAdminPlanValues(request)).toMatchObject({ documentLimit: null, commercialTerms: { modules: ['PAYROLL'], employeeLimit: null } });
});
it('crea Siigo con tipos de documento elegidos y Tu token con identidad y permisos de descargas', () => {
  const { jarvis, ...request } = base();
  const siigo = createAdminPlanValues({ ...request, product: 'SIIGO', includedDocumentTypes: ['SUPPORT_DOCUMENT' as never] });
  expect(siigo).toMatchObject({ provider: 'SIIGO', commercialTerms: null, includedDocumentTypes: ['SUPPORT_DOCUMENT'] });
  expect(isSiigoTokenPlan(siigo)).toBe(false);
  const token = createAdminPlanValues({ ...request, product: 'PURCHASE_DOWNLOADS' });
  expect(token).toMatchObject({ provider: 'SIIGO', documentLimit: 50, includedDocumentTypes: ['PURCHASE_INVOICE'] });
  expect(isSiigoTokenPlan(token)).toBe(true);
  expect(isSiigoTokenPlan({ provider: 'SIIGO', code: 'PURCHASE_DOWNLOADS' })).toBe(true);
});
it.each([{ name: ' ' }, { name: 'x'.repeat(256) }, { product: 'BOLD' }, { commissionClass: null }, { commissionClass: 'INVALID' },
  { salePriceCop: undefined }, { salePriceCop: -1 }, { salePriceCop: 1.234 }, { salePriceCop: NaN }, { salePriceCop: '100' },
  { documentLimit: undefined }, { documentLimit: 0 }, { documentLimit: 1.5 }, { documentLimit: 2147483648 }])('rechaza entradas inválidas %j antes de guardar', invalid => {
  expect(() => createAdminPlanValues({ ...base(), ...invalid } as never)).toThrow(BadRequestException);
});
it.each([{ modules: [] }, { modules: ['UNKNOWN'] }, { billingMonths: 0 }, { billingMonths: '12' }, { employeeLimit: -1 }, { includesDigitalCertificate: 'true' }, { modules: ['PAYROLL'], includesRadian: true }])('valida términos comerciales %j', invalid => {
  const request = base(); request.jarvis = { ...request.jarvis!, ...invalid } as never;
  expect(() => createAdminPlanValues(request)).toThrow(BadRequestException);
});
it('exige tipos válidos en Siigo y evita mezclar términos Jarvis con otros productos', () => {
  const { jarvis, ...request } = base();
  expect(() => createAdminPlanValues({ ...request, product: 'SIIGO', includedDocumentTypes: [] })).toThrow(BadRequestException);
  expect(() => createAdminPlanValues({ ...request, product: 'SIIGO', includedDocumentTypes: ['OTHER' as never] })).toThrow(BadRequestException);
  expect(() => createAdminPlanValues({ ...base(), product: 'PURCHASE_DOWNLOADS' })).toThrow(BadRequestException);
});
it('persiste en el catálogo activo e invalida la caché para ofrecer el plan en asignaciones', async () => {
  const catalog: any[] = [];
  const repository = { create: jest.fn(value => value), save: jest.fn(async value => { const saved = { ...value, id: 'new-plan' }; catalog.push(saved); return saved; }) };
  const plans = { findAllActive: jest.fn(async () => catalog) };
  const service = new AdminService({ getRepository: () => repository } as never, {} as never, plans as never,
    {} as never, {} as never, {} as never, {} as never, {} as never);
  expect((await service.listPlans()).items).toHaveLength(0);
  const result = await service.createPlan(base());
  expect(result.plan).toMatchObject({ id: 'new-plan', name: 'Plan nuevo', salePriceCop: 100000.5 });
  expect((await service.listPlans()).items).toHaveLength(1);
  expect(plans.findAllActive).toHaveBeenCalledTimes(2);
  expect(repository.save).toHaveBeenCalledTimes(1);
});

it.each(['JARVIS', 'SIIGO', 'PURCHASE_DOWNLOADS'] as const)('crea un plan %s con comisión personalizada', product => {
  const request = { ...base(), product, commissionClass: 'CUSTOM' as const, commissionPercentage: 12.5, ...(product !== 'JARVIS' ? { jarvis: undefined, includedDocumentTypes: ['PURCHASE_INVOICE'] as never } : {}) };
  expect(createAdminPlanValues(request)).toMatchObject({ commissionClass: 'CUSTOM', commissionPercentage: '12.50' });
});
