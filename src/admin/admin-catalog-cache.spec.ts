import { AdminService } from './admin.service';

it('reuses city results without querying the issuer again and separates explicit companies', async () => {
  const companies = { findByNit: jest.fn().mockResolvedValue({ id: 'issuer' }) };
  const catalogs = { getMunicipalities: jest.fn(async companyId => [{ code: companyId, name: 'Ciudad' }]) };
  const service = new AdminService({} as never, companies as never, {} as never, {} as never, {} as never, catalogs as never, {} as never, {} as never);
  expect(await service.listCities()).toEqual(await service.listCities());
  expect(companies.findByNit).toHaveBeenCalledTimes(1);
  expect(catalogs.getMunicipalities).toHaveBeenCalledTimes(1);
  expect((await service.listCities('company-a')).items[0].code).toBe('company-a');
  expect((await service.listCities('company-b')).items[0].code).toBe('company-b');
  expect(catalogs.getMunicipalities).toHaveBeenCalledTimes(3);
});
