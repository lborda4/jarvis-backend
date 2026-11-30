import { companyTrackingDueDate, normalizeCompanyTracking } from './company-tracking';
import { AdminService } from './admin.service';

describe('Company tracking', () => {
  it.each([0, -1, 1.5, '3', null, NaN, Infinity, 1201])('rejects invalid month count %s', months => {
    expect(() => normalizeCompanyTracking('Laura', undefined, months)).toThrow('meses');
  });
  it('gives explicit months precedence over the legacy cycle', () => {
    expect(normalizeCompanyTracking(' Laura ', 'ANNUAL', 3)).toEqual({ commercial: 'Laura', billingMonths: 3, billingCycle: null });
  });
  it('saves plan periodicity without inventing a certificate expiration', async () => {
    const company = { id: 'company', name: 'Cliente', createdAt: new Date('2026-01-31T15:00:00Z'), integrations: [], billingCycle: 'ANNUAL' };
    const companies = { findById: jest.fn().mockResolvedValue(company), save: jest.fn(), findAllWithIntegrations: jest.fn().mockResolvedValue([company]) };
    const service = new AdminService({ transaction: async work => work({ getRepository: () => ({ findOne: companies.findById, save: companies.save }) }) } as never, companies as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const result = await service.updateCompanyTracking('company', { commercial: 'Laura', billingMonths: 3 });
    expect(companies.save).toHaveBeenCalledWith(expect.objectContaining({ billingMonths: 3, billingCycle: null }));
    expect(result.company.billingMonths).toBe(3);
    expect(result.company.subscriptionDueDate).toBeNull();
  });

  it('validates cycle and sales representative before saving', () => {
    expect(normalizeCompanyTracking(' Laura ', 'ANNUAL')).toEqual({ commercial: 'Laura', billingCycle: 'ANNUAL', billingMonths: 12 });
    expect(() => normalizeCompanyTracking('Laura', 'WEEKLY')).toThrow();
    expect(() => normalizeCompanyTracking('x'.repeat(121), 'MONTHLY')).toThrow();
  });
  it('persists configuration without restarting the creation date or changing plan access', async () => {
    const company = { id: 'company', name: 'Cliente', createdAt: new Date('2026-01-31T15:00:00Z'), integrations: [] };
    const companies = { findById: jest.fn().mockResolvedValue(company), save: jest.fn().mockResolvedValue(company), findAllWithIntegrations: jest.fn().mockResolvedValue([company]) };
    const service = new AdminService({ transaction: async work => work({ getRepository: () => ({ findOne: companies.findById, save: companies.save }) }) } as never, companies as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const result = await service.updateCompanyTracking('company', { commercial: 'Laura', billingCycle: 'MONTHLY' });
    expect(companies.save).toHaveBeenCalledWith(expect.objectContaining({ commercial: 'Laura', billingCycle: 'MONTHLY', createdAt: new Date('2026-01-31T15:00:00Z') }));
    expect(result.company.subscriptionDueDate).toBeNull();
    expect(result.company.integrations).toEqual([]);
  });
  it('rejects unknown companies', async () => {
    const companies = { findById: jest.fn().mockResolvedValue(null), save: jest.fn() };
    const service = new AdminService({ transaction: async work => work({ getRepository: () => ({ findOne: companies.findById, save: companies.save }) }) } as never, companies as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    await expect(service.updateCompanyTracking('missing', { billingCycle: 'MONTHLY' })).rejects.toThrow('Empresa no encontrada');
    expect(companies.save).not.toHaveBeenCalled();
  });
});

it('uses only active saved certificates for company tracking, including Colombia dates', () => {
  const company = { createdAt: new Date('2020-01-01'), billingMonths: 12, trackingPeriodStart: '2026-01-01', integrations: [] as any[] };
  expect(companyTrackingDueDate(company)).toBeNull();
  company.integrations = [{ active: true, jarvisCertificateTerm: { endsAt: '2027-11-30T03:00:00Z' } }];
  expect(companyTrackingDueDate(company)).toBe('2027-11-29');
  company.integrations[0].active = false;
  expect(companyTrackingDueDate(company)).toBeNull();
  company.integrations[0] = { active: true, jarvisCertificateTerm: { endsAt: 'invalid' } };
  expect(companyTrackingDueDate(company)).toBeNull();
});
