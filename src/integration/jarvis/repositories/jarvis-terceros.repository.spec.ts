import { JarvisTercerosRepository } from './jarvis-terceros.repository';
it('consulta la sucursal principal al omitirla y una sucursal explícita sin mezclar empresas', async () => {
  const repository = { findOne: jest.fn().mockResolvedValue(null) };
  const service = new JarvisTercerosRepository(repository as never);
  await service.findByCompanyAndDocument('company-a', 'NIT', '900123');
  expect(repository.findOne).toHaveBeenLastCalledWith({ where: { companyId: 'company-a', documentType: 'NIT', documentNumber: '900123', branchCode: 0 } });
  await service.findByCompanyAndDocument('company-b', 'NIT', '900123', 7);
  expect(repository.findOne).toHaveBeenLastCalledWith({ where: { companyId: 'company-b', documentType: 'NIT', documentNumber: '900123', branchCode: 7 } });
});
