import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
const id = '11111111-1111-4111-8111-111111111101';
function setup() {
  const plan = { id, provider: IntegrationProvider.SIIGO, active: true, name: 'Plan' };
  const repository = { findOne: jest.fn().mockResolvedValue(plan), save: jest.fn(async value => value) };
  const query = jest.fn().mockResolvedValue([]);
  const transaction = jest.fn(async action => action({ getRepository: () => repository, query }));
  const plans = { findAllActive: jest.fn(async () => plan.active ? [plan] : []) };
  const service = new AdminService({ transaction } as never, {} as never, plans as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  return { service, repository, query, transaction, plan, plans };
}
it.each([IntegrationProvider.JARVIS, IntegrationProvider.SIIGO])('elimina del catálogo %s y renueva su caché sin borrar el registro', async provider => {
  const f = setup(); f.plan.provider = provider;
  expect((await f.service.listPlans()).items).toHaveLength(1);
  expect(await f.service.deletePlan(id)).toEqual({ deleted: true });
  expect(f.repository.save).toHaveBeenCalledWith(expect.objectContaining({ id, active: false }));
  expect((await f.service.listPlans()).items).toHaveLength(0);
  expect(f.repository.findOne).toHaveBeenCalledWith({ where: { id }, lock: { mode: 'pessimistic_write' } });
});
it('no elimina planes con clientes, incluyendo integraciones inactivas', async () => {
  const f = setup(); f.query.mockResolvedValueOnce([{ exists: 1 }]);
  await expect(f.service.deletePlan(id)).rejects.toBeInstanceOf(ConflictException);
  expect(f.plan.active).toBe(true); expect(f.repository.save).not.toHaveBeenCalled();
  expect(f.query.mock.calls[0][0]).not.toContain('active');
});
it('no elimina planes con pagos o renovaciones pendientes', async () => {
  const f = setup(); f.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ exists: 1 }]);
  await expect(f.service.deletePlan(id)).rejects.toBeInstanceOf(ConflictException);
  expect(f.repository.save).not.toHaveBeenCalled();
  expect(f.query.mock.calls[1][1]).toEqual([JSON.stringify([{ planId: id }]), id]);
});
it('rechaza identificadores inválidos antes de consultar', async () => {
  const f = setup(); await expect(f.service.deletePlan('bad')).rejects.toBeInstanceOf(BadRequestException);
  expect(f.transaction).not.toHaveBeenCalled();
});
it('informa un plan inexistente', async () => {
  const f = setup(); f.repository.findOne.mockResolvedValue(null);
  await expect(f.service.deletePlan(id)).rejects.toBeInstanceOf(NotFoundException);
});
it('permite repetir la solicitud sin volver a guardar', async () => {
  const f = setup(); f.plan.active = false;
  expect(await f.service.deletePlan(id)).toEqual({ deleted: true });
  expect(f.repository.save).not.toHaveBeenCalled(); expect(f.query).not.toHaveBeenCalled();
});
it('rechaza planes de otros proveedores', async () => {
  const f = setup(); f.plan.provider = IntegrationProvider.BOLD;
  await expect(f.service.deletePlan(id)).rejects.toBeInstanceOf(BadRequestException);
  expect(f.repository.save).not.toHaveBeenCalled();
});
