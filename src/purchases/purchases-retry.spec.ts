import { ForbiddenException } from '@nestjs/common';
import { DOWNLOAD_XML } from '../electronic-document/mappers/invoice-xml-download.fixture';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { PurchasesService } from './purchases.service';

const cufes = ['a', 'b', 'c'].map(letter => letter.repeat(96));
const newRows = (values = cufes) => values.map((cufe, rowIndex) => ({ rowIndex: rowIndex + 1, cufe, issuerName: '', errors: [] }));

function queue(rows: any[], fetch: (cufe: string) => Promise<string>) {
  const state = { rows, status: 'PENDING', nextRunAt: Date.now(), lease: '', nextRequestAt: Date.now(), saves: 0, dates: [] as number[], calls: [] as string[] };
  const documents = new Map<string, string>();
  const query = jest.fn(async (sql: string, args: any[] = []): Promise<any[]> => {
    if (sql.includes('WITH candidate')) {
      if (state.status !== 'PENDING' || state.nextRunAt > Date.now()) return [];
      state.status = 'RUNNING'; state.lease = args[0];
      return [{ id: 'job', company_id: 'company', rows: structuredClone(state.rows) }];
    }
    if (sql.includes('WITH acquired')) {
      const allowed = Date.now() >= state.nextRequestAt;
      if (allowed) state.nextRequestAt = Date.now() + args[0];
      return [{ allowed, retryAfterMs: Math.max(1, state.nextRequestAt - Date.now()) }];
    }
    if (sql.includes('UPDATE purchase_download_request_limits')) {
      state.nextRequestAt = Math.max(state.nextRequestAt, Date.now() + args[0]); return [];
    }
    if (sql.includes('SELECT id,deleted_at')) {
      const id = documents.get(args[1]); return id ? [{ id }] : [];
    }
    if (sql.includes('INSERT INTO purchase_download_documents')) {
      documents.set(args[2], args[0]); state.saves++; return [];
    }
    if (sql.includes('WITH changed')) {
      if (args[1] !== state.lease) return [];
      state.rows = JSON.parse(args[2]); return [{ id: 'job' }];
    }
    if (sql.includes("SET status='PENDING'")) {
      if (args[1] !== state.lease) return [];
      state.rows = JSON.parse(args[2]); state.status = 'PENDING'; state.nextRunAt = Date.now() + args[3]; return [];
    }
    if (sql.includes("SET status='DONE'")) {
      if (args[1] === state.lease) state.status = 'DONE'; return [];
    }
    return [];
  });
  const db = { query, transaction: async (work: any) => work({ query }) };
  const api = { getInvoiceXmlByCufe: jest.fn(async (cufe: string) => {
    state.dates.push(Date.now()); state.calls.push(cufe); return fetch(cufe);
  }) };
  const makeService = () => {
    const service = new PurchasesService(db as never, api as never);
    jest.spyOn(service, 'account').mockResolvedValue({ nit: '900123456', next_pyme_token: 'token', document_limit: 1000, used: 0 } as never);
    return service;
  };
  const drain = async (service: PurchasesService) => {
    for (let step = 0; state.status !== 'DONE' && step < 2000; step++) {
      jest.setSystemTime(Math.max(Date.now(), state.nextRunAt));
      await service.tick();
    }
    expect(state.status).toBe('DONE');
  };
  return { state, api, query, makeService, drain };
}

const xml = async (cufe: string) => DOWNLOAD_XML.replaceAll('cufe-123', cufe);
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-18T12:00:00Z')); });
afterEach(() => jest.useRealTimers());

it('espacia las consultas y procesa todos los CUFEs del Excel', async () => {
  const batch = queue(newRows(), xml);
  await batch.drain(batch.makeService());
  expect(batch.state.rows.every(row => row.status === 'IMPORTED')).toBe(true);
  expect(batch.state.saves).toBe(3);
  expect(batch.state.calls).toEqual(cufes);
  for (let i = 1; i < batch.state.dates.length; i++) expect(batch.state.dates[i] - batch.state.dates[i - 1]).toBeGreaterThanOrEqual(610);
});

it('reintenta al final de la primera pasada y no duplica documentos ya cargados', async () => {
  let failed = false;
  const batch = queue(newRows(), async cufe => {
    if (!failed) { failed = true; throw new NextPymeXmlDownloadError('Temporal', 503); }
    return xml(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.state.calls).toEqual([...cufes, cufes[0]]);
  expect(batch.state.rows.every(row => row.status === 'IMPORTED')).toBe(true);
  expect(batch.state.rows[0].attempts).toBe(2);
  expect(batch.state.rows[0].error).toBeUndefined();
  expect(batch.state.saves).toBe(3);
});

it('respeta el 429 y Retry-After antes de enviar más consultas, incluidos otros registros', async () => {
  let failed = false;
  const batch = queue(newRows(), async cufe => {
    if (!failed) { failed = true; throw new NextPymeXmlDownloadError('Límite', 429, 120000); }
    return xml(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.state.dates[1] - batch.state.dates[0]).toBeGreaterThanOrEqual(120000);
  expect(batch.state.calls).toEqual([...cufes, cufes[0]]);
  expect(batch.state.rows.every(row => row.status === 'IMPORTED')).toBe(true);
});

it('recupera las esperas, intentos y documentos guardados tras reiniciar el worker', async () => {
  let failed = false;
  const batch = queue(newRows(), async cufe => {
    if (!failed) { failed = true; throw new NextPymeXmlDownloadError('Red'); }
    return xml(cufe);
  });
  const beforeRestart = batch.makeService();
  await beforeRestart.tick();
  expect(batch.state.rows[0]).toMatchObject({ status: 'RETRY', attempts: 1 });
  beforeRestart.onModuleDestroy();
  await batch.drain(batch.makeService());
  expect(batch.state.rows[0]).toMatchObject({ status: 'IMPORTED', attempts: 2 });
  expect(batch.state.saves).toBe(3);
});

it('termina con un motivo explícito si un proveedor sigue fallando después de cinco intentos', async () => {
  const batch = queue(newRows([cufes[0]]), async () => { throw new NextPymeXmlDownloadError('Temporal', 500); });
  await batch.drain(batch.makeService());
  expect(batch.api.getInvoiceXmlByCufe).toHaveBeenCalledTimes(5);
  expect(batch.state.rows[0]).toMatchObject({ status: 'ERROR', attempts: 5 });
  expect(batch.state.rows[0].error).toContain('5 intento');
});

it('no repite rechazos de credenciales ni importa XML de otra empresa', async () => {
  const batch = queue(newRows([cufes[0]]), async () => { throw new NextPymeXmlDownloadError('Token inválido', 401); });
  await batch.drain(batch.makeService());
  expect(batch.api.getInvoiceXmlByCufe).toHaveBeenCalledTimes(1);
  expect(batch.state.rows[0].error).toContain('token de la empresa');
  const foreign = queue(newRows([cufes[0]]), async cufe => (await xml(cufe)).replaceAll('900123456', '999999999'));
  await foreign.drain(foreign.makeService());
  expect(foreign.state.rows[0].status).toBe('ERROR');
  expect(foreign.state.saves).toBe(0);
  expect(foreign.api.getInvoiceXmlByCufe).toHaveBeenCalledTimes(1);
});

it('permite reintentar solo las filas fallidas de una importación propia sin tocar los éxitos', async () => {
  const rows = [{ ...newRows()[0], status: 'IMPORTED', documentId: 'saved' }, { ...newRows()[1], status: 'ERROR', attempts: 5, error: 'fallo' }];
  const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'job', status: 'DONE', rows }]).mockResolvedValueOnce([]);
  const db = { query, transaction: async (work: any) => work({ query }) };
  const service = new PurchasesService(db as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'token' } as never);
  jest.spyOn(service as any, 'wakeWorker').mockImplementation(() => {});
  expect(await service.retryImport('company', 'job')).toEqual({ id: 'job' });
  const stored = JSON.parse(query.mock.calls[3][1][2]);
  expect(stored[0]).toMatchObject({ status: 'IMPORTED', documentId: 'saved' });
  expect(stored[1]).toMatchObject({ attempts: 0 });
  expect(stored[1].status).toBeUndefined();
  expect(query.mock.calls[2][1]).toEqual(['company', 'job']);
});

it('no reintenta cuando el plan impide cargar nuevos documentos', async () => {
  const service = new PurchasesService({ transaction: jest.fn() } as never, {} as never);
  jest.spyOn(service, 'account').mockRejectedValue(new ForbiddenException('Plan vencido'));
  await expect(service.retryImport('company', 'job')).rejects.toThrow(ForbiddenException);
});
