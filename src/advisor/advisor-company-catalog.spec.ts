import { AdvisorPortalService } from './advisor-portal.service';
import { AdminService } from '../admin/admin.service';
import { NextPymeMasterCatalogService } from '../integration/jarvis/nextpyme/nextpyme-master-catalog.service';

function setup() {
  const issuer = { id: 'issuer', nextPymeToken: 'central-token' };
  const companies = { findByNit: jest.fn().mockResolvedValue(issuer), findById: jest.fn(async id => id === 'issuer' ? issuer : { nextPymeToken: 'own-token' }) };
  const client = { fetchMasterTable: jest.fn().mockResolvedValue([{ id: 149, code: '11001', name: 'Bogotá' }]) };
  const catalogs = new NextPymeMasterCatalogService(client as never, companies as never, {} as never);
  const plans = { findAllActive: jest.fn().mockResolvedValue([{ id: 'siigo', provider: 'SIIGO' }, { id: 'jarvis', provider: 'JARVIS' }, { id: 'bold', provider: 'BOLD' }]) };
  const admin = new AdminService({} as never, companies as never, plans as never, {} as never, {} as never, catalogs, {} as never, {} as never);
  const portal = new AdvisorPortalService({} as never, admin, {} as never, {} as never);
  return { portal, admin, companies, client, plans };
}

it('loads company creation cities without requiring the advisor to select an operational company', async () => {
  const f = setup();
  const catalog = await f.portal.catalog();
  expect(catalog.cities).toEqual([{ code: '11001', name: 'Bogotá' }]);
  expect(catalog.plans.map(plan => plan.id)).toEqual(['siigo', 'jarvis']);
  expect(f.companies.findByNit).toHaveBeenCalledWith('902086460');
  expect(f.client.fetchMasterTable).toHaveBeenCalledWith('municipalities', 'central-token');
});

it('retains company-specific tokens when a company is explicitly supplied', async () => {
  const f = setup();
  await f.admin.listCities('operational');
  expect(f.companies.findByNit).not.toHaveBeenCalled();
  expect(f.client.fetchMasterTable).toHaveBeenCalledWith('municipalities', 'own-token');
});

it('keeps the creation form available with an explicit warning when optional cities fail', async () => {
  const f = setup(); f.client.fetchMasterTable.mockRejectedValueOnce(new Error('Provider unavailable'));
  const result = await f.portal.catalog();
  expect(result.cities).toEqual([]);
  expect(result.plans).toHaveLength(2);
  expect(result).toHaveProperty('warnings', [expect.stringContaining('ciudades')]);
  await expect(f.portal.catalog()).resolves.toMatchObject({ cities: [{ code: '11001', name: 'Bogotá' }], warnings: [] });
});

it('allows creating Siigo companies without an issuer configured for the optional city catalog', async () => {
  const f = setup(); f.companies.findByNit.mockResolvedValue(null);
  const result = await f.portal.catalog();
  expect(result.plans).toHaveLength(2);
  expect(result.cities).toEqual([]);
  expect(result).toHaveProperty('warnings', [expect.stringContaining('ciudades')]);
});

it('does not hide plan loading failures', async () => {
  const f = setup(); f.plans.findAllActive.mockRejectedValue(new Error('Plans unavailable'));
  await expect(f.portal.catalog()).rejects.toThrow('Plans unavailable');
});
