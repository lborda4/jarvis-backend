import { DOWNLOAD_JSON } from '../electronic-document/mappers/nextpyme-json-download.fixture';
import { DOWNLOAD_XML } from '../electronic-document/mappers/invoice-xml-download.fixture';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PurchasesService, purchaseNit, validatePurchaseOwnership } from './purchases.service';
describe('Tu token: aislamiento y procesamiento sin IA', () => {
  let db: any, nextpyme: any, service: PurchasesService;
  beforeEach(() => {
    db = { query: jest.fn(), transaction: jest.fn(async work => work(db)) };
    nextpyme = { getInvoiceXmlByCufe: jest.fn() };
    service = new PurchasesService(db, nextpyme);
  });
  afterEach(() => { service.onModuleDestroy(); jest.useRealTimers(); });
  it('rechaza XML de otra empresa o de otro CUFE', () => {
    expect(purchaseNit('900.123.456-7')).toBe('900123456');
    expect(() => validatePurchaseOwnership({ cufe: 'abc', buyer: { documentNumber: '900123456' } }, '900.123.456-7', 'ABC')).not.toThrow();
    expect(() => validatePurchaseOwnership({ cufe: 'abc', buyer: { documentNumber: '999999999' } }, '900123456', 'abc')).toThrow(ForbiddenException);
    expect(() => validatePurchaseOwnership({ cufe: 'other', buyer: { documentNumber: '900123456' } }, '900123456', 'abc')).toThrow(ForbiddenException);
  });
  it('el plan vencido permite descargas pero bloquea nuevas cargas', async () => {
    db.query.mockResolvedValue([{ expires_at: '2020-01-01', document_limit: 100, used: 2 }]);
    expect((await service.status('company')).expired).toBe(true);
    await expect(service.account('company', true)).rejects.toThrow(ForbiddenException);
    expect(db.query.mock.calls[0][0]).toContain("i.provider='SIIGO'");
  });
  it('no permite entrar a una empresa sin el plan activo', async () => {
    db.query.mockResolvedValue([]);
    await expect(service.status('company')).rejects.toThrow(ForbiddenException);
  });
  it('solo entrega el XML si pertenece a la empresa activa', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({} as any);
    db.query.mockResolvedValue([]);
    await expect(service.document('company-A', 'document-B')).rejects.toThrow(NotFoundException);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('company_id=$1 AND id=$2'), ['company-A', 'document-B']);
  });
  it('reutiliza una compra existente sin consultar NextPyme ni consumir cupo', async () => {
    const row = { rowIndex: 1, cufe: 'a'.repeat(96), issuerName: 'Proveedor', errors: [] };
    const job = { id: 'job', company_id: 'company', rows: [row] };
    db.query.mockResolvedValueOnce([job]).mockResolvedValueOnce([{ id: 'existing' }]).mockResolvedValueOnce([{ id: 'job' }]).mockResolvedValueOnce([]);
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    await service.tick();
    expect(row).toMatchObject({ status: 'REUSED', documentId: 'existing' });
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
    expect(db.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO purchase_download_documents'))).toBe(false);
  });
  it('no permite cargar registros inválidos seleccionados ni inventados', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: '', issuerName: '', errors: ['Inválido'] }]);
    await expect(service.start('company', undefined, [1])).rejects.toThrow(BadRequestException);
    await expect(service.start('company', undefined, [2])).rejects.toThrow(BadRequestException);
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it('permite elegir registros válidos y guarda un trabajo durable sin invocar servicios externos', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: 'a'.repeat(96), issuerName: 'Proveedor', errors: [] }, { rowIndex: 2, cufe: '', issuerName: '', errors: ['Inválido'] }]);
    db.query.mockResolvedValue([]);
    await service.start('company', undefined, [1]);
    const call = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO purchase_download_jobs'));
    expect(JSON.parse(call[1][2])).toHaveLength(1);
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  });

  async function waitForWorker() {
    while ((service as any).worker) await (service as any).worker;
  }

  it('deja de consultar y de programar temporizadores cuando la cola está vacía', async () => {
    jest.useFakeTimers();
    db.query.mockResolvedValue([]);
    service.onModuleInit();
    await waitForWorker();
    const queries = db.query.mock.calls.length;
    expect(queries).toBe(2);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(db.query).toHaveBeenCalledTimes(queries);
  });

  it('despierta después de guardar una carga y vacía todos los trabajos pendientes', async () => {
    jest.useFakeTimers();
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: 'a'.repeat(96), issuerName: '', errors: [] }]);
    db.query.mockImplementation(async (sql: string) => {
      if (sql.includes('WITH candidate')) return pending.shift() ?? [];
      return [];
    });
    const pending = [[{ id: 'one', company_id: 'company', rows: [] }], [{ id: 'two', company_id: 'company', rows: [] }]];
    await service.start('company', undefined, [1]);
    await waitForWorker();
    expect(db.query.mock.calls.filter(([sql]) => sql.includes("status='DONE'"))).toHaveLength(2);
    const insert = db.query.mock.calls.findIndex(([sql]) => sql.includes('INSERT INTO purchase_download_jobs'));
    const claim = db.query.mock.calls.findIndex(([sql]) => sql.includes('WITH candidate'));
    expect(claim).toBeGreaterThan(insert);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('recupera una carga interrumpida al vencer su concesión y después vuelve a reposo', async () => {
    jest.useFakeTimers();
    db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ retryAfterMs: 120000 }])
      .mockResolvedValueOnce([{ id: 'interrupted', company_id: 'company', rows: [] }])
      .mockResolvedValue([]);
    service.onModuleInit();
    await waitForWorker();
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(120100);
    await waitForWorker();
    expect(db.query.mock.calls.some(([sql, args]) => sql.includes("status='DONE'") && args[0] === 'interrupted')).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reactiva trabajos pendientes al consultar el estado tras un fallo o en otra instancia', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({} as any);
    db.query.mockResolvedValueOnce([{ id: 'pending', status: 'PENDING' }])
      .mockResolvedValueOnce([{ id: 'pending', company_id: 'company', rows: [] }])
      .mockResolvedValue([]);
    expect(await service.jobs('company')).toEqual([{ id: 'pending', status: 'PENDING' }]);
    await waitForWorker();
    expect(db.query.mock.calls.some(([sql]) => sql.includes("status='DONE'"))).toBe(true);
  });

  it('no pierde una carga creada mientras el worker estaba terminando', async () => {
    let releaseRecovery!: (rows: unknown[]) => void;
    const recovery = new Promise(resolve => { releaseRecovery = resolve; });
    let enteredRecovery!: () => void;
    const entered = new Promise<void>(resolve => { enteredRecovery = resolve; });
    db.query.mockImplementation(async (sql: string) => {
      if (sql.includes('AS "retryAfterMs"')) { enteredRecovery(); return recovery; }
      return [];
    });
    service.onModuleInit();
    // La primera consulta terminó y la revisión de concesiones está en curso.
    await entered;
    expect(db.query).toHaveBeenCalledTimes(2);
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: 'a'.repeat(96), issuerName: '', errors: [] }]);
    await service.start('company', undefined, [1]);
    db.query.mockResolvedValueOnce([{ id: 'new', company_id: 'company', rows: [] }]);
    releaseRecovery([]);
    await waitForWorker();
    expect(db.query.mock.calls.some(([sql, args]) => sql.includes("status='DONE'") && args[0] === 'new')).toBe(true);
  });

  it('cancela la recuperación programada al apagar el servicio', async () => {
    jest.useFakeTimers();
    db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ retryAfterMs: 120000 }]);
    service.onModuleInit();
    await waitForWorker();
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(300000);
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });
});

it('enriches previous imports from saved XML without calling NextPyme or returning XML when not requested', async () => {
  const db = { query: jest.fn().mockResolvedValue([{ id: 'doc', detail: { cufe: 'cufe-123', items: [], marker: 'preserved' }, xml: DOWNLOAD_XML }]) };
  const nextpyme = { getInvoiceXmlByCufe: jest.fn() };
  const service = new PurchasesService(db as never, nextpyme as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  const result = await service.document('company', 'doc', false);
  expect(result.xml).toBeNull();
  expect(result.detail.marker).toBe('preserved');
  expect(result.detail.items[0].taxes).toEqual([{ type: 'IVA', dianTaxCode: '01', percentage: 19, amount: 38 }]);
  expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  expect(db.query).toHaveBeenCalledTimes(1);
});

it('resolves every filtered ID in one scoped query without loading details or XML', async () => {
  const ids = Array.from({ length: 249 }, (_, index) => ({ id: String(index) }));
  const db = { query: jest.fn().mockResolvedValue(ids) };
  const service = new PurchasesService(db as never, {} as never);
  const account = jest.spyOn(service, 'account').mockResolvedValue({} as never);
  expect(await service.ids('company', { search: 'Proveedor', from: '2026-12-01', to: '2026-12-31' })).toEqual({ ids: ids.map(row => row.id) });
  expect(account).toHaveBeenCalledWith('company');
  expect(db.query).toHaveBeenCalledTimes(1);
  const [sql, args] = db.query.mock.calls[0];
  expect(sql).toContain('SELECT id FROM purchase_download_documents WHERE company_id=$1');
  expect(sql).not.toMatch(/LIMIT|OFFSET|xml/i);
  expect(args).toEqual(['company', 'Proveedor', '2026-12-01', '2026-12-31', 'ALL', null]);
  await expect(service.ids('company', { from: 'invalid-date' })).rejects.toThrow(BadRequestException);
  expect(db.query).toHaveBeenCalledTimes(1);
});

it('shares literal search escaping between listing and all IDs', async () => {
  const db = { query: jest.fn().mockResolvedValue([]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  await service.ids('company', { search: '100%_x' });
  expect(db.query.mock.calls[0][1][1]).toBe('100\\%\\_x');
});

it('accepts both issued and received XML while checking its CUFE and company association', () => {
  const detail = { cufe: 'abc', issuer: { documentNumber: '900.123.456-7' }, buyer: { documentNumber: '901999999' } };
  expect(() => validatePurchaseOwnership(detail, '900123456', 'ABC')).not.toThrow();
  expect(() => validatePurchaseOwnership(detail, '901999999', 'abc')).not.toThrow();
  expect(() => validatePurchaseOwnership(detail, '999999999', 'abc')).toThrow(ForbiddenException);
  expect(() => validatePurchaseOwnership(detail, '900123456', 'other')).toThrow(ForbiddenException);
});

it.each(['EMITIDO', 'RECIBIDO'])('applies the %s direction to both all IDs and paginated results, including unclassified imports', async group => {
  const db = { query: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  await service.ids('company', { group });
  await service.list('company', { group });
  const [idsSql, idsArgs] = db.query.mock.calls[0];
  expect(idsArgs).toEqual(['company', '', null, null, group, null]);
  expect(idsSql).toContain("COALESCE(detail->>'downloadGroup','') NOT IN ('EMITIDO','RECIBIDO')");
  expect(idsSql).toContain("detail->>'downloadGroup'=$5");
  expect(db.query.mock.calls[2][0]).toContain('OFFSET $7');
  expect(db.query.mock.calls[2][1]).toEqual([...idsArgs, 0]);
  await expect(service.ids('company', { group: 'invalid' })).rejects.toThrow(BadRequestException);
});
it('keeps the source direction when reusing an existing CUFE without calling NextPyme or consuming quota', async () => {
  const row = { rowIndex: 2, cufe: 'a'.repeat(96), issuerName: '', errors: [], group: 'EMITIDO' };
  const db = { query: jest.fn().mockResolvedValueOnce([{ id: 'job', company_id: 'company', rows: [row] }])
    .mockResolvedValueOnce([{ id: 'existing' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'job' }]).mockResolvedValueOnce([]) };
  const nextpyme = { getInvoiceXmlByCufe: jest.fn() };
  const service = new PurchasesService(db as never, nextpyme as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  await service.tick();
  expect(row).toMatchObject({ status: 'REUSED', documentId: 'existing' });
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('jsonb_set'), ['company', 'existing', 'EMITIDO']);
  expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
});

it.each([undefined, 'EMITIDO', 'RECIBIDO'])('stores JSON without fetching XML with optional source group %s without requiring it for CUFE-only imports', async group => {
  const cufe = 'a'.repeat(96);
  const row = { rowIndex: 1, cufe, issuerName: '', errors: [], group };
  const query = jest.fn(async (sql: string, _args?: unknown[]) => {
    if (sql.includes('WITH acquired')) return [{ allowed: true, retryAfterMs: 0, leaseId: 'request-lease' }];
    if (sql.includes('WITH candidate')) return [{ id: 'job', company_id: 'company', rows: [row] }];
    if (sql.includes('WITH changed')) return [{ id: 'job' }];
    return [];
  });
  const db = { query, transaction: jest.fn(async work => work({ query })) };
  const nextpyme = { getPurchaseInvoiceDataByCufe: jest.fn().mockResolvedValue(structuredClone(DOWNLOAD_JSON)), getInvoiceXmlByCufe: jest.fn() };
  const service = new PurchasesService(db as never, nextpyme as never);
  jest.spyOn(service, 'account').mockResolvedValue({ nit: '900123456', next_pyme_token: 'test-only', document_limit: 100, used: 0 } as never);
  await service.tick();
  expect(row).toMatchObject({ status: 'IMPORTED' });
  const saved = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO purchase_download_documents'));
  expect(saved).toBeDefined();
  expect(JSON.parse(saved![1]![9] as string).downloadGroup).toBe(group ?? null);
  expect(nextpyme.getPurchaseInvoiceDataByCufe).toHaveBeenCalledWith(cufe, 'test-only');
  expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  expect(saved![1]![8]).toBeNull();
});

it('lists import history with company scope, counts and page correction without returning every XML or job row', async () => {
  const db = { query: jest.fn().mockResolvedValueOnce([{ total: 21 }]).mockResolvedValueOnce([{ id: 'batch', fileName: null, totalRows: 3 }]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  expect(await service.imports('company', '999')).toMatchObject({ total: 21, page: 2, limit: 20, items: [{ id: 'batch' }] });
  expect(db.query.mock.calls[1][1]).toEqual(['company', 20]);
  expect(db.query.mock.calls[1][0]).toContain('WHERE job.company_id=$1');
  expect(db.query.mock.calls[1][0]).toContain('job.file_name AS "fileName"');
  expect(db.query.mock.calls[1][0]).not.toContain('SELECT job.rows');
});
it('opens a historical import with reused documents and errors and rejects another company import', async () => {
  const db = { query: jest.fn().mockResolvedValueOnce([{ id: 'batch', fileName: 'compras.xlsx', rows: [
    { cufe: 'a', status: 'IMPORTED' }, { cufe: 'b', status: 'REUSED' }, { cufe: 'c', status: 'ERROR' },
  ] }]).mockResolvedValueOnce([]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  expect(await service.importDetails('company', 'batch')).toMatchObject({ totalRows: 3, importedRows: 1, reusedRows: 1, errorRows: 1 });
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('company_id=$1 AND id=$2'), ['company', 'batch']);
  await expect(service.importDetails('other-company', 'batch')).rejects.toThrow(NotFoundException);
});
it('uses the same company-scoped import membership for paginated records and selecting every ID, including reused records', async () => {
  const importId = 'c1ac209b-d018-4a11-b1d9-f29ad6f07b16';
  const db = { query: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  await service.ids('company', { importId });
  await service.list('company', { importId });
  const [sql, args] = db.query.mock.calls[0];
  expect(args).toEqual(['company', '', null, null, 'ALL', importId]);
  expect(sql).toContain('batch.company_id=purchase_download_documents.company_id');
  expect(sql).toContain("entry.value->>'documentId'=purchase_download_documents.id::text");
  expect(sql).toContain("entry.value->>'cufe'=purchase_download_documents.cufe");
  expect(db.query.mock.calls[2][1]).toEqual([...args, 0]);
  expect(db.query.mock.calls[2][0]).toContain('OFFSET $7');
  await expect(service.ids('company', { importId: 'bad' })).rejects.toThrow(BadRequestException);
});

it('stores only the uploaded workbook basename and selected rows in the import history', async () => {
  const query = jest.fn().mockResolvedValue([]);
  const db = { transaction: jest.fn(async work => work({ query })) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as never);
  const rows = [{ rowIndex: 1, cufe: 'a'.repeat(96), issuerName: '', errors: [] }, { rowIndex: 2, cufe: 'b'.repeat(96), issuerName: '', errors: [] }];
  jest.spyOn(service, 'preview').mockReturnValue(rows);
  jest.spyOn(service as any, 'wakeWorker').mockImplementation(() => {});
  await service.start('company', { originalname: 'C:\\fakepath\\compras.xlsx' } as Express.Multer.File, [2]);
  const saved = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO purchase_download_jobs'));
  expect(saved).toBeDefined();
  expect(saved![1][3]).toBe('compras.xlsx');
  expect(JSON.parse(saved![1][2])).toEqual([rows[1]]);
});


it.each(['a'.repeat(96), 'aBcDeF123'])('searches full and partial CUFE case-insensitively in the listing, count and download selection (%s)', async search => {
  const db = { query: jest.fn().mockResolvedValueOnce([{ id: 'document' }]).mockResolvedValueOnce([{ total: 1 }]).mockResolvedValueOnce([{ id: 'document' }]) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({} as never);
  const importId = 'c1ac209b-d018-4a11-b1d9-f29ad6f07b16';
  expect(await service.ids('company', { search, importId })).toEqual({ ids: ['document'] });
  expect(await service.list('company', { search, importId })).toMatchObject({ total: 1, items: [{ id: 'document' }] });
  for (const [sql, args] of db.query.mock.calls) {
    expect(sql).toContain("OR cufe ILIKE '%'||$2||'%'");
    expect(sql).toContain('company_id=$1 AND');
    expect(args.slice(0, 6)).toEqual(['company', search, null, null, 'ALL', importId]);
  }
});
