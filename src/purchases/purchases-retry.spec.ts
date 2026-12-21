import { NotSalesInvoiceError, NOT_SALES_INVOICE_MESSAGE } from '../integration/jarvis/nextpyme/not-sales-invoice.error';
import { ForbiddenException } from '@nestjs/common';
import { DOWNLOAD_JSON } from '../electronic-document/mappers/nextpyme-json-download.fixture';
import type { NextPymeInvoiceQueryResult } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { PurchasesService } from './purchases.service';

const cufes = ['a', 'b', 'c'].map(letter => letter.repeat(96));
const newRows = (values = cufes) => values.map((cufe, rowIndex) => ({ rowIndex: rowIndex + 1, cufe, issuerName: '', errors: [] }));

function queue(rows: any[], fetch: (cufe: string) => Promise<NextPymeInvoiceQueryResult>) {
  const state = { rows, status: 'PENDING', nextRunAt: Date.now(), lease: '', nextRequestAt: Date.now(), requestLease: '', requestLeaseExpiresAt: 0, saves: 0, dates: [] as number[], calls: [] as string[] };
  const documents = new Map<string, string>();
  const query = jest.fn(async (sql: string, args: any[] = []): Promise<any[]> => {
    if (sql.includes('WITH candidate')) {
      if (state.status !== 'PENDING' || state.nextRunAt > Date.now()) return [];
      state.status = 'RUNNING'; state.lease = args[0];
      return [{ id: 'job', company_id: 'company', rows: structuredClone(state.rows) }];
    }
    if (sql.includes('WITH acquired')) {
      const allowed = Date.now() >= state.nextRequestAt && (!state.requestLease || state.requestLeaseExpiresAt <= Date.now());
      if (allowed) {
        state.nextRequestAt = Date.now() + args[0]; state.requestLease = args[1]; state.requestLeaseExpiresAt = Date.now() + 60000;
      }
      return [{ allowed, leaseId: allowed ? args[1] : null, retryAfterMs: Math.max(1, state.nextRequestAt - Date.now(), !allowed && state.requestLease ? 1000 : 0) }];
    }
    if (sql.includes('SET lease_id=NULL')) {
      if (args[0] === state.requestLease) state.requestLease = '';
      return [];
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
      if (args[1] === state.lease) { state.rows = JSON.parse(args[2]); state.status = 'DONE'; } return [];
    }
    return [];
  });
  const db = { query, transaction: async (work: any) => work({ query }) };
  const api = { getPurchaseInvoiceDataByCufe: jest.fn(async (cufe: string) => {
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

const jsonData = async (_cufe: string) => structuredClone(DOWNLOAD_JSON);
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-18T12:00:00Z')); });
afterEach(() => jest.useRealTimers());

it('espacia las consultas y procesa todos los CUFEs del Excel', async () => {
  const batch = queue(newRows(), jsonData);
  await batch.drain(batch.makeService());
  expect(batch.state.rows.every(row => row.status === 'IMPORTED')).toBe(true);
  expect(batch.state.saves).toBe(3);
  expect(batch.state.calls).toEqual(cufes);
  for (let i = 1; i < batch.state.dates.length; i++) expect(batch.state.dates[i] - batch.state.dates[i - 1]).toBeGreaterThanOrEqual(300);
});

it('continúa tras un 402 y vuelve a consultar ese CUFE al final de la cola', async () => {
  let failed = false;
  const batch = queue(newRows(), async cufe => {
    if (!failed) { failed = true; throw new NextPymeXmlDownloadError('Ha alcanzado el limite de consultas de su plan', 402); }
    return jsonData(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.state.calls).toEqual([...cufes, cufes[0]]);
  expect(batch.state.rows.every(row => row.status === 'IMPORTED')).toBe(true);
  expect(batch.state.saves).toBe(3);
});

it('reintenta los 402 por registro sin bloquear los éxitos del resto del archivo', async () => {
  let attempts = 0;
  const batch = queue(newRows(), async cufe => {
    if (cufe === cufes[1] && attempts++ < 2) throw new NextPymeXmlDownloadError('Límite', 402);
    return jsonData(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.state.calls).toEqual([...cufes, cufes[1], cufes[1]]);
  expect(batch.state.rows[1]).toMatchObject({ status: 'IMPORTED', attempts: 3 });
  expect(batch.state.saves).toBe(3);
});

it('termina tras tres reintentos de un 402 y conserva los documentos exitosos', async () => {
  const batch = queue(newRows(), async cufe => {
    if (cufe === cufes[0]) throw new NextPymeXmlDownloadError('Otro rechazo', 402);
    return jsonData(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.state.calls).toEqual([...cufes, cufes[0], cufes[0], cufes[0]]);
  expect(batch.state.rows[0]).toMatchObject({ status: 'ERROR', attempts: 4 });
  expect(batch.state.rows[0].error).toContain('NextPyme HTTP 402');
  expect(batch.state.rows[0].nextAttemptAt).toBeUndefined();
  expect(batch.state.rows.slice(1).every(row => row.status === 'IMPORTED')).toBe(true);
  expect(batch.state.saves).toBe(2);
});

it('permite recuperarse en el tercer y ultimo reintento', async () => {
  let attempts = 0;
  const batch = queue(newRows([cufes[0]]), async cufe => {
    if (++attempts <= 3) throw new NextPymeXmlDownloadError('Temporal', 503);
    return jsonData(cufe);
  });
  await batch.drain(batch.makeService());
  expect(batch.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(4);
  expect(batch.state.rows[0]).toMatchObject({ status: 'IMPORTED', attempts: 4 });
  expect(batch.state.rows[0].nextAttemptAt).toBeUndefined();
  expect(batch.state.saves).toBe(1);
});

it('espera a que termine la respuesta anterior antes de iniciar la siguiente', async () => {
  let started!: () => void;
  let finish!: (value: NextPymeInvoiceQueryResult) => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const response = new Promise<NextPymeInvoiceQueryResult>(resolve => { finish = resolve; });
  let first = true;
  const batch = queue(newRows(), async cufe => {
    if (first) { first = false; started(); return response; }
    return jsonData(cufe);
  });
  const service = batch.makeService();
  const tick = service.tick();
  await entered;
  jest.setSystemTime(Date.now() + 2000);
  expect(batch.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(1);
  finish(await jsonData(cufes[0]));
  await tick;
  await batch.drain(service);
  expect(batch.state.calls).toEqual(cufes);
  expect(batch.state.saves).toBe(3);
});

it('reintenta al final de la primera pasada y no duplica documentos ya cargados', async () => {
  let failed = false;
  const batch = queue(newRows(), async cufe => {
    if (!failed) { failed = true; throw new NextPymeXmlDownloadError('Temporal', 503); }
    return jsonData(cufe);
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
    return jsonData(cufe);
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
    return jsonData(cufe);
  });
  const beforeRestart = batch.makeService();
  await beforeRestart.tick();
  expect(batch.state.rows[0]).toMatchObject({ status: 'RETRY', attempts: 1 });
  beforeRestart.onModuleDestroy();
  await batch.drain(batch.makeService());
  expect(batch.state.rows[0]).toMatchObject({ status: 'IMPORTED', attempts: 2 });
  expect(batch.state.saves).toBe(3);
});

it('finaliza los errores temporales persistentes sin volver a programarlos', async () => {
  const batch = queue(newRows([cufes[0]]), async () => {
    throw new NextPymeXmlDownloadError('Temporal', 500);
  });
  const service = batch.makeService();
  await batch.drain(service);
  expect(batch.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(4);
  expect(batch.state.rows[0]).toMatchObject({ status: 'ERROR', attempts: 4 });
  expect(batch.state.rows[0].nextAttemptAt).toBeUndefined();
  jest.setSystemTime(Date.now() + 3600000);
  expect(await service.tick()).toBe(false);
  expect(batch.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(4);
});

it.each([4, 25])('cierra reintentos persistidos con %i intentos sin consultar otra vez', async attempts => {
  const imported = { ...newRows()[0], status: 'IMPORTED', documentId: 'saved', attempts: 1 };
  const batch = queue([
    imported,
    { ...newRows()[1], status: 'RETRY', attempts, error: 'Pendiente', nextAttemptAt: new Date(Date.now() + 300000).toISOString() },
  ], jsonData);
  await batch.drain(batch.makeService());
  expect(batch.api.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  expect(batch.state.rows[0]).toEqual(imported);
  expect(batch.state.rows[1]).toMatchObject({ status: 'ERROR', attempts });
  expect(batch.state.rows[1].error).toContain('3 reintentos');
  expect(batch.state.rows[1].nextAttemptAt).toBeUndefined();
  expect(batch.state.saves).toBe(0);
});

it('no repite rechazos de credenciales ni importa XML de otra empresa', async () => {
  const batch = queue(newRows([cufes[0]]), async () => { throw new NextPymeXmlDownloadError('Token inválido', 401); });
  await batch.drain(batch.makeService());
  expect(batch.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(1);
  expect(batch.state.rows[0].error).toContain('token de la empresa');
  const foreign = queue(newRows([cufes[0]]), async cufe => ({ ...await jsonData(cufe), customer: { identification_number: '999999999' } }));
  await foreign.drain(foreign.makeService());
  expect(foreign.state.rows[0].status).toBe('ERROR');
  expect(foreign.state.saves).toBe(0);
  expect(foreign.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(1);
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

it('no reintenta un CUFE que no sea factura de venta y continúa con los demás', async () => {
  const batch = queue(newRows(cufes.slice(0, 2)), async cufe => { if (cufe === cufes[0]) throw new NotSalesInvoiceError(); return jsonData(cufe); });
  await batch.drain(batch.makeService());
  expect(batch.state.calls).toEqual(cufes.slice(0, 2));
  expect(batch.state.rows[0]).toMatchObject({ status: 'ERROR', retryable: false, attempts: 1, error: NOT_SALES_INVOICE_MESSAGE });
  expect(batch.state.rows[1].status).toBe('IMPORTED');
});
it('el reintento manual omite CUFEs definitivos dentro de una importación mixta', async () => {
  const permanent = { ...newRows()[0], status: 'ERROR', retryable: false, error: NOT_SALES_INVOICE_MESSAGE };
  const rows = [permanent, { ...newRows()[1], status: 'ERROR', attempts: 4, error: 'Fallo temporal' }];
  const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'job', status: 'DONE', rows }]).mockResolvedValueOnce([]);
  const service = new PurchasesService({ transaction: async work => work({ query }) } as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'token' } as never);
  jest.spyOn(service as any, 'wakeWorker').mockImplementation(() => {});
  await service.retryImport('company', 'job');
  const stored = JSON.parse(query.mock.calls[3][1][2]);
  expect(stored[0]).toEqual(permanent);
  expect(stored[1].status).toBeUndefined();
});
it('rechaza reintentar una importación que solo tenga documentos definitivos', async () => {
  const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'job', status: 'DONE', rows: [{ ...newRows()[0], status: 'ERROR', error: 'Este QR o CUFE no corresponde a una FACTURA ELECTRONICA DE VENTA.' }] }]);
  const service = new PurchasesService({ transaction: async work => work({ query }) } as never, {} as never);
  jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'token' } as never);
  await expect(service.retryImport('company', 'job')).rejects.toThrow('no tiene registros pendientes');
  expect(query).toHaveBeenCalledTimes(3);
});

it('identifica un rechazo antiguo con a repetida y no vuelve a consultarlo', async () => {
  const batch = queue([{ ...newRows()[0], status: 'RETRY', attempts: 1, error: 'Este QR o CUFE no corresponde a a una FACTURA ELECTRONICA DE VENTA.' }], jsonData);
  await batch.drain(batch.makeService());
  expect(batch.api.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  expect(batch.state.rows[0]).toMatchObject({ status: 'ERROR', retryable: false, error: NOT_SALES_INVOICE_MESSAGE });
});
