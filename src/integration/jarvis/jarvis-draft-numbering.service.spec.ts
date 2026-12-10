import { JarvisDraftNumberingService } from './jarvis-draft-numbering.service';
import { JarvisResolutionKind as Kind } from './enums/jarvis-resolution-kind.enum';

const row = { draft_id: 'draft', company_id: 'company', document_kind: Kind.ELECTRONIC_INVOICE, prefix: 'FE', number: '5', form_number: 'resolution', to_number: '100', status: 'RESERVED' };

it('cinco aperturas consultan el mismo consecutivo sin reservar ni avanzar el contador', async () => {
  const { query, runner, numbering, history, integrations, service } = setup();
  query.mockResolvedValue([row]);
  for (let open = 0; open < 5; open++) expect(await service.find('company', Kind.ELECTRONIC_INVOICE, 'draft')).toMatchObject({ prefix: 'FE', number: 5 });
  expect(query).toHaveBeenCalledTimes(5);
  expect(query).toHaveBeenCalledWith(expect.stringMatching(/^SELECT/), ['draft', 'company', Kind.ELECTRONIC_INVOICE]);
  expect(runner.startTransaction).not.toHaveBeenCalled();
  expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
  expect(history.lastIssuedNumber).not.toHaveBeenCalled();
  expect(integrations.findByCompanyAndProvider).not.toHaveBeenCalled();
});

it('abrir un borrador antiguo sin reserva no consume un número nuevo', async () => {
  const { query, numbering, service } = setup(); query.mockResolvedValue([]);
  expect(await service.find('company', Kind.ELECTRONIC_INVOICE, 'legacy')).toBeUndefined();
  expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
});

it('guardar cinco veces el mismo borrador reutiliza su única reserva', async () => {
  const { query, numbering, service } = setup(); query.mockResolvedValue([row]);
  for (let save = 0; save < 5; save++) expect((await service.reserve('company', Kind.ELECTRONIC_INVOICE, 'draft')).number).toBe(5);
  expect(query).toHaveBeenCalledTimes(5);
  expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
});
function setup() {
  const runner = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn() };
  const query = jest.fn();
  const source = { query, createQueryRunner: jest.fn(() => runner) };
  const numbering = { allocateResolutionNumber: jest.fn().mockResolvedValue({ prefix: 'FE', number: 1, toNumber: 100, formNumber: 'resolution' }), commitResolutionNumber: jest.fn() };
  const history = { lastIssuedNumber: jest.fn().mockResolvedValue(0) };
  const integrations = { findByCompanyAndProvider: jest.fn().mockResolvedValue({ id: 'jarvis' }) };
  const siigo = { allocateNumber: jest.fn(), commitNumber: jest.fn() };
  return { query, runner, numbering, history, integrations, siigo, service: new JarvisDraftNumberingService(source as never, numbering as never, history as never, integrations as never, siigo as never) };
}

it('reserva el quinto número, avanza el contador y usa el mismo bloqueo que la emisión', async () => {
  const { query, runner, numbering, service } = setup();
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'draft' }]).mockResolvedValueOnce([{ number: '4' }]).mockResolvedValueOnce([row]);
  expect(await service.reserve('company', Kind.ELECTRONIC_INVOICE, 'draft')).toMatchObject({ prefix: 'FE', number: 5, formNumber: 'resolution', status: 'RESERVED' });
  expect(numbering.commitResolutionNumber).toHaveBeenCalledWith('company', Kind.ELECTRONIC_INVOICE, 5, 'FE');
  expect(runner.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['jarvis-resolution:company:ELECTRONIC_INVOICE']);
});

it('volver a guardar conserva el número sin consumir otro', async () => {
  const { query, numbering, service } = setup(); query.mockResolvedValueOnce([row]);
  expect((await service.reserve('company', Kind.ELECTRONIC_INVOICE, 'draft')).number).toBe(5);
  expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
});

it('no reserva números para un borrador de otra empresa', async () => {
  const { query, numbering, service } = setup(); query.mockResolvedValueOnce([row]);
  await expect(service.reserve('other', Kind.ELECTRONIC_INVOICE, 'draft')).rejects.toThrow('Borrador no encontrado');
  expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
});

it('rechaza un rango agotado antes de guardar una reserva', async () => {
  const { query, numbering, service } = setup();
  numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'FE', number: 100, toNumber: 100, formNumber: 'resolution' });
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'draft' }]).mockResolvedValueOnce([{ number: '100' }]);
  await expect(service.reserve('company', Kind.ELECTRONIC_INVOICE, 'draft')).rejects.toThrow('Se agotó');
  expect(query).toHaveBeenCalledTimes(3);
});

it('permite emitir un número anterior reservado y reclama el envío de forma atómica', async () => {
  const { query, service } = setup(); query.mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([[{ ...row, status: 'SENDING' }], 1]);
  expect(await service.claim('company', Kind.ELECTRONIC_INVOICE, 'draft')).toEqual({ prefix: 'FE', number: 5, formNumber: 'resolution', toNumber: 100, status: 'SENDING' });
  expect(query.mock.calls[2][0]).toContain("AND status='RESERVED' RETURNING");
});

it('rechaza una reclamación concurrente cuando UPDATE devuelve cero filas con el formato real de TypeORM', async () => {
  const { query, service } = setup();
  query.mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([[], 0]);
  await expect(service.claim('company', Kind.ELECTRONIC_INVOICE, 'draft')).rejects.toThrow('envío en curso');
});

it.each(['SENDING', 'SENT', 'UNCERTAIN'])('bloquea el segundo envío para estado %s', async status => {
  const { query, service } = setup(); query.mockResolvedValueOnce([{ ...row, status }]).mockResolvedValueOnce([]);
  await expect(service.claim('company', Kind.ELECTRONIC_INVOICE, 'draft')).rejects.toThrow('por confirmar');
  expect(query).toHaveBeenCalledTimes(2);
});

it('no vuelve a emitir un número que ya está en el historial', async () => {
  const { query, service } = setup(); query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ id: 'issued' }]);
  await expect(service.claim('company', Kind.ELECTRONIC_INVOICE, 'draft')).rejects.toThrow('por confirmar');
});

it('un error local previo al envío permite corregir conservando la reserva', async () => {
  const { query, service } = setup(); await service.fail('company', Kind.ELECTRONIC_INVOICE, 'draft', false);
  expect(query.mock.calls[0][1]).toEqual(['draft', 'company', Kind.ELECTRONIC_INVOICE, 'RESERVED']);
  expect(query.mock.calls[0][0]).toContain("AND status='SENDING'");
});
