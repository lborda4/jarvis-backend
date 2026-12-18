import { PurchasesService } from './purchases.service';
import { DOWNLOAD_XML } from '../electronic-document/mappers/invoice-xml-download.fixture';
import { DOWNLOAD_JSON } from '../electronic-document/mappers/nextpyme-json-download.fixture';
import { mapNextPymeJsonToPurchaseDownload } from '../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';

function fixture() {
  const detail = {
    ...mapNextPymeJsonToPurchaseDownload(DOWNLOAD_JSON, 'saved', 'cufe-123'),
    source: 'nextpyme-json',
  };
  const row = { id: 'saved', detail, xml: null as string | null };
  const query = jest.fn(async (sql: string) =>
    sql.startsWith('SELECT id,detail,xml') ? [row] : [],
  );
  const api = {
    getInvoiceXmlByCufe: jest.fn().mockResolvedValue(DOWNLOAD_XML),
  };
  const service = new PurchasesService({ query } as never, api as never);
  jest
    .spyOn(service, 'account')
    .mockResolvedValue({
      nit: '900123456',
      next_pyme_token: 'company-token',
    } as never);
  const limiter = (service as any).requestLimiter;
  const take = jest
    .spyOn(limiter, 'take')
    .mockResolvedValue({ allowed: true, leaseId: 'lease' });
  const release = jest.spyOn(limiter, 'release').mockResolvedValue(undefined);
  const coolDown = jest.spyOn(limiter, 'coolDown').mockResolvedValue(undefined);
  return { detail, row, query, api, service, take, release, coolDown };
}

it('exports saved JSON for Excel/PDF without any provider request', async () => {
  const f = fixture();
  expect(await f.service.document('company', 'saved', false)).toEqual({
    id: 'saved',
    detail: f.detail,
    xml: null,
  });
  expect(f.api.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  expect(f.take).not.toHaveBeenCalled();
});

it('downloads and caches the original XML on demand while keeping JSON details', async () => {
  const f = fixture();
  expect(await f.service.document('company', 'saved', true)).toMatchObject({
    detail: f.detail,
    xml: DOWNLOAD_XML,
  });
  expect(f.api.getInvoiceXmlByCufe).toHaveBeenCalledWith(
    'cufe-123',
    'company-token',
  );
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('SET xml=$3'), [
    'company',
    'saved',
    DOWNLOAD_XML,
  ]);
  expect(f.release).toHaveBeenCalledWith('lease');
  await f.service.document('company', 'saved', true);
  expect(f.api.getInvoiceXmlByCufe).toHaveBeenCalledTimes(1);
});

it('does not save XML belonging to another company and releases the request slot', async () => {
  const f = fixture();
  f.api.getInvoiceXmlByCufe.mockResolvedValue(
    DOWNLOAD_XML.replaceAll('900123456', '999999999'),
  );
  await expect(f.service.document('company', 'saved', true)).rejects.toThrow(
    'empresa',
  );
  expect(f.query.mock.calls.some(([sql]) => sql.includes('SET xml=$3'))).toBe(
    false,
  );
  expect(f.release).toHaveBeenCalledWith('lease');
});

it('keeps JSON available even when the original XML endpoint fails', async () => {
  const f = fixture();
  f.api.getInvoiceXmlByCufe.mockRejectedValue(
    new NextPymeXmlDownloadError('Limit', 429, 120000),
  );
  await expect(f.service.document('company', 'saved', true)).rejects.toThrow();
  expect(f.coolDown).toHaveBeenCalledWith(120000);
  expect(f.release).toHaveBeenCalledWith('lease');
  await expect(
    f.service.document('company', 'saved', false),
  ).resolves.toMatchObject({ detail: f.detail, xml: null });
});

it('waits for the shared queue before requesting XML', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    f.take.mockResolvedValueOnce({
      allowed: false,
      retryAfterMs: 300,
      leaseId: null,
    });
    const pending = f.service.document('company', 'saved', true);
    await jest.advanceTimersByTimeAsync(299);
    expect(f.api.getInvoiceXmlByCufe).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await pending;
    expect(f.api.getInvoiceXmlByCufe).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('ends the XML wait after one minute if the shared queue stays occupied', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    f.take.mockResolvedValue({
      allowed: false,
      retryAfterMs: 1000,
      leaseId: null,
    });
    const pending = expect(
      f.service.document('company', 'saved', true),
    ).rejects.toThrow('Hay consultas en curso');
    await jest.advanceTimersByTimeAsync(60000);
    await pending;
    expect(f.api.getInvoiceXmlByCufe).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
