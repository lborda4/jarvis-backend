import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PurchasesService } from './purchases.service';
import { PurchasesController } from './purchases.controller';

const first = 'c1ac209b-d018-4a11-b1d9-f29ad6f07b16';
const second = 'd1ac209b-d018-4a11-b1d9-f29ad6f07b16';

function setup() {
  const query = jest.fn().mockResolvedValue([]);
  const db = { query, transaction: jest.fn(async work => work({ query })) };
  const nextpyme = { getInvoiceXmlByCufe: jest.fn() };
  const service = new PurchasesService(db as never, nextpyme as never);
  const account = jest.spyOn(service, 'account').mockResolvedValue({} as never);
  return { query, db, nextpyme, service, account };
}

describe('Eliminar registros de Tu token', () => {
  it('elimina solo la selección de la empresa activa y conserva los documentos para el cupo', async () => {
    const { service, db, query, account, nextpyme } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: first }, { id: second }])
      .mockResolvedValueOnce([{ id: first }, { id: second }]);

    expect(await service.remove('company-a', [first, first.toUpperCase(), second])).toEqual({ deleted: 2 });
    expect(account).toHaveBeenCalledWith('company-a', true);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    const [sql, args] = query.mock.calls[3];
    expect(sql).toContain('UPDATE purchase_download_documents SET deleted_at=now()');
    expect(sql).toContain('WHERE company_id=$1 AND id=ANY($2::uuid[])');
    expect(args).toEqual(['company-a', [first, second]]);
    expect(query.mock.calls.some(([statement]) => /DELETE FROM|UPDATE purchase_download_accounts/.test(statement))).toBe(false);
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  });

  it.each([undefined, null, [], 'all', [123], ['invalid'], Array(10001).fill(first)])('rechaza una selección inválida (%#)', async ids => {
    const { service, db } = setup();
    await expect(service.remove('company-a', ids)).rejects.toThrow(BadRequestException);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('rechaza el lote completo si incluye un registro ajeno o inexistente', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: first }]);
    await expect(service.remove('company-a', [first, second])).rejects.toThrow(NotFoundException);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][1]).toEqual(['company-a', [first, second]]);
  });

  it('bloquea la eliminación durante una importación para evitar conflictos con la cola', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'running-job' }]);
    await expect(service.remove('company-a', [first])).rejects.toThrow(/termine la carga/);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual(['company-a']);
  });

  it('permite reintentar la misma eliminación sin descontar el cupo ni fallar', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: first }]).mockResolvedValueOnce([]);
    expect(await service.remove('company-a', [first])).toEqual({ deleted: 0 });
  });

  it('respeta el bloqueo de escritura del plan antes de intentar modificar registros', async () => {
    const { service, db, account } = setup();
    account.mockRejectedValue(new ForbiddenException('El plan está vencido.'));
    await expect(service.remove('company-a', [first])).rejects.toThrow(ForbiddenException);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('toma la empresa del usuario autenticado e ignora una empresa enviada en el cuerpo', async () => {
    const remove = jest.fn().mockResolvedValue({ deleted: 1 });
    const controller = new PurchasesController({ remove } as never);
    await controller.remove({ companyId: 'company-a' } as never, { ids: [first], companyId: 'company-b' } as never);
    expect(remove).toHaveBeenCalledWith('company-a', [first]);
  });

  it('excluye los eliminados del listado, los IDs de selección y la descarga directa', async () => {
    const { service, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await service.ids('company-a', {})).toEqual({ ids: [] });
    expect(await service.list('company-a', { page: '99' })).toMatchObject({ items: [], total: 0, page: 1 });
    await expect(service.document('company-a', first)).rejects.toThrow(NotFoundException);
    for (const [sql] of query.mock.calls) expect(sql).toContain('deleted_at IS NULL');
  });

  it('recupera un CUFE eliminado sin consultar NextPyme ni consumir otro documento', async () => {
    const { service, query, nextpyme } = setup();
    const row = { rowIndex: 1, cufe: 'a'.repeat(96), issuerName: '', errors: [] };
    query.mockResolvedValueOnce([{ id: 'job', company_id: 'company-a', rows: [row] }])
      .mockResolvedValueOnce([{ id: first, deleted_at: '2026-12-18T00:00:00Z' }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'job' }]).mockResolvedValueOnce([]);
    await service.tick();
    expect(row).toMatchObject({ status: 'REUSED', documentId: first });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('SET deleted_at=NULL'), ['company-a', first]);
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO purchase_download_documents'))).toBe(false);
  });
});
