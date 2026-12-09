import { RestoreInitialAdvisorTopUps1797400000000 } from '../migrations/1797400000000-RestoreInitialAdvisorTopUps';

it('recupera el precio guardado de la recarga de 250 sin cambiar pagos, estado de empresa ni asignaciones externas', async () => {
  const query = jest.fn().mockResolvedValueOnce([{ companyId: 'company', companyName: 'Cliente', companyNit: '901230858', advisorId: 'advisor', createdAt: '2026-12-09T12:00:00Z',
    topUps: [{ code: 'documents_250', name: 'Recarga 250 documentos', kind: 'DOCUMENTS', units: 250, priceCop: 287000, commissionClass: 'PRO' },
      { code: 'payroll_1', name: 'Empleado', kind: 'PAYROLL_EMPLOYEES', priceCop: 20000 }] }]).mockResolvedValue([]);
  await new RestoreInitialAdvisorTopUps1797400000000().up({ query } as never);
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[1][0]).toContain('ON CONFLICT(source_key) DO NOTHING');
  expect(query.mock.calls[1][0]).toContain('NULL,NULL');
  expect(query.mock.calls[1][1]).toEqual([expect.any(String), 'advisor', 'company', 'Cliente', '901230858', 'documents_250', 'Recarga 250 documentos', '287000.00', 'PRO', 20, '57400.00', '2026-12-09T12:00:00Z']);
  expect(query.mock.calls.map(call => call[0]).join(' ')).not.toMatch(/UPDATE|DELETE/);
});
