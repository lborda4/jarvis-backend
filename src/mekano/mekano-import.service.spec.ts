import { ForbiddenException, Logger } from '@nestjs/common';
import { MekanoImportService } from './mekano-import.service';
import { PurchaseNextpymeLimiter } from '../purchases/purchase-nextpyme-limiter';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { mapNextPymeJsonToPurchaseDownload } from '../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper';
import * as XLSX from 'xlsx';

jest.mock('../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper', () => ({ mapNextPymeJsonToPurchaseDownload: jest.fn() }));
const cufe = 'a'.repeat(96), company = 'company-a';
const detail = () => ({ cufe, buyer: { documentNumber: '900123456' }, issuer: { documentNumber: '999999999', name: 'Proveedor' }, invoiceNumber: 'FV1', issueDate: '2026-12-01', total: 100 });
function fixture(rows: any[] = [{ cufe, rowIndex: 2 }], background = false) {
  const job = { id: 'job-a', company_id: company, rows };
  const query = jest.fn(async (sql: string, args?: any[]) => {
    if (sql.includes('RETURNING j.*')) return [job];
    if (sql.includes('SELECT nit,next_pyme_token')) return [{ nit: '900123456', next_pyme_token: 'company-secret' }];
    if (sql.includes('INSERT INTO mekano_documents')) return [{ id: args![0] }];
    return [];
  });
  const db = { query, transaction: jest.fn(async work => work({ query })) };
  const api = { getPurchaseInvoiceDataByCufe: jest.fn().mockResolvedValue({}) };
  const mekano = { status: jest.fn().mockResolvedValue({ enabled: true, canRead: true }) };
  const service = new MekanoImportService(db as any, api as any, mekano as any);
  if (!background) service.onModuleDestroy(); // background work only in scheduler tests
  return { service, db, query, api, mekano, job };
}
beforeEach(() => {
  jest.spyOn(PurchaseNextpymeLimiter.prototype, 'take').mockResolvedValue({ allowed: true, retryAfterMs: 0, leaseId: 'lease' });
  jest.spyOn(PurchaseNextpymeLimiter.prototype, 'release').mockResolvedValue();
  jest.spyOn(PurchaseNextpymeLimiter.prototype, 'coolDown').mockResolvedValue();
  jest.mocked(mapNextPymeJsonToPurchaseDownload).mockReturnValue(detail() as any);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it('imports only into Mekano with the company provider token and no other product quota', async () => {
  const f = fixture(); await f.service.tick();
  expect(f.api.getPurchaseInvoiceDataByCufe).toHaveBeenCalledWith(cufe, 'company-secret');
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO mekano_documents'), expect.arrayContaining([company, cufe]));
  expect(f.job.rows[0]).toMatchObject({ status: 'IMPORTED' });
  expect(f.query.mock.calls.map(call => call[0]).join(' ')).not.toMatch(/purchase_download_documents|purchase_download_jobs|document_limit|integrations/);
  expect(PurchaseNextpymeLimiter.prototype.release).toHaveBeenCalledWith('lease');
});
it('rejects foreign company invoices before storing them', async () => {
  jest.mocked(mapNextPymeJsonToPurchaseDownload).mockReturnValue({ ...detail(), buyer: { documentNumber: '123' } } as any);
  const f=fixture(); await f.service.tick();
  expect(f.job.rows[0]).toMatchObject({ status: 'ERROR', error: expect.stringContaining('no pertenece') });
  expect(f.query.mock.calls.some(call => call[0].includes('INSERT INTO mekano_documents'))).toBe(false);
});
it('reuses a previously imported Mekano CUFE without querying the provider', async () => {
  const f=fixture(), original=f.query.getMockImplementation()!;
  f.query.mockImplementation(async (sql,args) => sql.startsWith('SELECT id FROM mekano_documents') ? [{id:'existing'}] : original(sql,args));
  await f.service.tick(); expect(f.api.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled(); expect(f.job.rows[0]).toMatchObject({status:'REUSED',documentId:'existing'});
});
it('defers a row when the shared provider request limit is busy', async () => {
  jest.mocked(PurchaseNextpymeLimiter.prototype.take).mockResolvedValue({allowed:false,retryAfterMs:1000,leaseId:null});
  const f=fixture();await f.service.tick();expect(f.api.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();expect(f.job.rows[0]).toMatchObject({attempts:0});
});
it('backs off on provider throttling and releases the shared lease', async () => {
  const f=fixture(); f.api.getPurchaseInvoiceDataByCufe.mockRejectedValue(new NextPymeXmlDownloadError('Busy',429,60000));
  await f.service.tick();expect(f.job.rows[0]).toMatchObject({nextAttemptAt:expect.any(String)});expect(PurchaseNextpymeLimiter.prototype.coolDown).toHaveBeenCalledWith(60000);expect(PurchaseNextpymeLimiter.prototype.release).toHaveBeenCalled();
});
it('records missing credentials as a row error without querying NextPyme', async () => {
  const f=fixture(), original=f.query.getMockImplementation()!;
  f.query.mockImplementation(async(sql,args)=>sql.includes('SELECT nit,next_pyme_token')?[{nit:'900123456'}]:original(sql,args));
  await f.service.tick();expect(f.job.rows[0]).toMatchObject({status:'ERROR'});expect(f.api.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
});
it('requires its own active plan before accepting a file', async () => {
  const f=fixture();f.mekano.status.mockResolvedValue({enabled:false,canRead:true});await expect(f.service.start(company)).rejects.toBeInstanceOf(ForbiddenException);
});
it('starts all valid distinct CUFEs immediately without a selection preview', async () => {
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([[cufe],[cufe],['b'.repeat(96)],['invalid']]));
  const f=fixture();await f.service.start(company,{buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'}),originalname:'dian.xlsx'} as Express.Multer.File);
  const insert=f.query.mock.calls.find(call=>call[0].includes('INSERT INTO mekano_import_jobs'))!;
  expect(JSON.parse(insert[1]![3])).toEqual([{cufe,rowIndex:1},{cufe:'b'.repeat(96),rowIndex:3}]);
});

it('stops automatic retries after four attempts and exposes a retryable error row', async () => {
  const f=fixture([{cufe,rowIndex:2,attempts:3}]);f.api.getPurchaseInvoiceDataByCufe.mockRejectedValue(new NextPymeXmlDownloadError('Unavailable',503));
  await f.service.tick();expect(f.job.rows[0]).toMatchObject({status:'ERROR',attempts:4});
  expect(f.query).toHaveBeenLastCalledWith(expect.stringContaining('WHERE id=$1 AND lease_id=$2'),expect.arrayContaining(['DONE']));
});

describe('bounded Mekano worker recovery', () => {
  it('allows the initial attempt plus three retries; history polling cannot restart it', async () => {
    jest.useFakeTimers();
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const f = fixture([], true);
    const tick = jest.spyOn(f.service, 'tick').mockRejectedValue({ code: '42P01', message: 'secret-data' });
    try {
      f.service.onModuleInit();
      await jest.advanceTimersByTimeAsync(0);
      expect(tick).toHaveBeenCalledTimes(1);
      // Reading history during backoff must not consume retries early.
      f.query.mockImplementation(async () => [{ status: 'PENDING' }]);
      await f.service.jobs(company);
      expect(tick).toHaveBeenCalledTimes(1);
      for (let retry = 0; retry < 3; retry++) await jest.advanceTimersByTimeAsync(30000);
      expect(tick).toHaveBeenCalledTimes(4);
      await f.service.jobs(company);
      await jest.advanceTimersByTimeAsync(600000);
      expect(tick).toHaveBeenCalledTimes(4);
      expect(jest.getTimerCount()).toBe(0);
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('Reintentos agotados'));
      expect(log.mock.calls.flat().join(' ')).toContain('42P01');
      expect(log.mock.calls.flat().join(' ')).not.toContain('secret-data');
      // An explicit user retry starts a fresh budget.
      f.query.mockImplementation(async sql => sql.includes('SELECT nit,next_pyme_token') ? [{ nit: '900123456', next_pyme_token: 'company-secret' }] : sql.startsWith('SELECT rows') ? [{ rows: [] }] : []);
      await f.service.retry(company, 'job-a');
      await jest.advanceTimersByTimeAsync(0);
      expect(tick).toHaveBeenCalledTimes(5);
      await jest.advanceTimersByTimeAsync(90000);
      expect(tick).toHaveBeenCalledTimes(8);
      await jest.advanceTimersByTimeAsync(600000);
      expect(tick).toHaveBeenCalledTimes(8);
    } finally { f.service.onModuleDestroy(); }
  });

  it('clears consecutive failures after recovery and leaves no polling timer when empty', async () => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const f = fixture([], true);
    const tick = jest.spyOn(f.service, 'tick').mockRejectedValueOnce(new Error('temporary')).mockResolvedValue(false);
    try {
      f.service.onModuleInit();
      await jest.advanceTimersByTimeAsync(30000);
      expect(tick).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(600000);
      expect(tick).toHaveBeenCalledTimes(2);
    } finally { f.service.onModuleDestroy(); }
  });
});
