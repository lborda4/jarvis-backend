import { ExternalInvoiceApiService } from './external-invoice-api.service';
import { DOWNLOAD_JSON } from '../electronic-document/mappers/nextpyme-json-download.fixture';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { InvoiceApiError } from './invoice-api.error';

const principal = {
  keyId: 'key',
  companyId: 'company',
  nit: '900123456',
  credential: 'private-credential',
};
const cufe = 'a'.repeat(96);
function fixture() {
  const query = jest.fn(async (sql: string) =>
    sql.includes('WITH acquired') ? [{ allowed: true, leaseId: 'lease' }] : [],
  );
  const provider = {
    getPurchaseInvoiceDataByCufe: jest
      .fn()
      .mockResolvedValue(structuredClone(DOWNLOAD_JSON)),
  };
  const service = new ExternalInvoiceApiService(
    { query } as never,
    provider as never,
  );
  const limiter = (service as any).limiter;
  const take = jest.spyOn(limiter, 'take');
  const release = jest.spyOn(limiter, 'release');
  const coolDown = jest.spyOn(limiter, 'coolDown');
  return { service, provider, query, take, release, coolDown };
}

it('returns the Jarvis contract without forwarding provider metadata or saving documents', async () => {
  const f = fixture();
  const result = await f.service.lookup(principal, cufe, 'request');
  expect(result).toMatchObject({
    success: true,
    requestId: 'request',
    data: { cufe, invoiceNumber: 'TEST123', total: 126000 },
  });
  expect(result.data.items).toHaveLength(7);
  expect(result.data).not.toHaveProperty('id');
  expect(JSON.stringify(result)).not.toMatch(/nextpyme|private-credential/i);
  expect(f.provider.getPurchaseInvoiceDataByCufe).toHaveBeenCalledWith(
    cufe,
    principal.credential,
  );
  expect(f.release).toHaveBeenCalledWith('lease');
  expect(
    f.query.mock.calls.some(([sql]) =>
      /INSERT|purchase_download_documents/.test(sql),
    ),
  ).toBe(false);
});

it('allows invoices issued by the company, and refuses invoices of other tenants', async () => {
  const f = fixture();
  await expect(
    f.service.lookup({ ...principal, nit: '900555111' }, cufe, 'request'),
  ).resolves.toMatchObject({ success: true });
  await expect(
    f.service.lookup({ ...principal, nit: '999999999' }, cufe, 'request'),
  ).rejects.toMatchObject({ status: 404 });
});

it('returns a retry delay when the global queue is occupied without calling the provider', async () => {
  const f = fixture();
  f.take.mockResolvedValue({
    allowed: false,
    leaseId: null,
    retryAfterMs: 1500,
  });
  await expect(
    f.service.lookup(principal, cufe, 'request'),
  ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 2 });
  expect(f.provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
});

it.each([401, 402, 403, 404, 422, 429, 500])(
  'sanitizes provider HTTP %s and makes no internal retries',
  async (status) => {
    const f = fixture();
    f.provider.getPurchaseInvoiceDataByCufe.mockRejectedValue(
      new NextPymeXmlDownloadError(
        'NextPyme private-credential internal details',
        status,
        120000,
      ),
    );
    try {
      await f.service.lookup(principal, cufe, 'request');
      throw new Error('Expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(InvoiceApiError);
      expect(
        JSON.stringify((error as InvoiceApiError).getResponse()),
      ).not.toMatch(/nextpyme|private-credential|internal details/i);
    }
    expect(f.provider.getPurchaseInvoiceDataByCufe).toHaveBeenCalledTimes(1);
    expect(f.release).toHaveBeenCalledWith('lease');
    if (status === 429) expect(f.coolDown).toHaveBeenCalledWith(120000);
  },
);

it('does not leak unexpected exceptions or errors in malformed invoice data', async () => {
  const f = fixture();
  f.provider.getPurchaseInvoiceDataByCufe.mockRejectedValueOnce(
    new Error('NextPyme secret'),
  );
  await expect(
    f.service.lookup(principal, cufe, 'request'),
  ).rejects.toMatchObject({ status: 502 });
  const invalid = structuredClone(DOWNLOAD_JSON);
  invalid.legal_monetary_totals.payable_amount = 'invalid';
  f.provider.getPurchaseInvoiceDataByCufe.mockResolvedValue(invalid);
  await expect(
    f.service.lookup(principal, cufe, 'request'),
  ).rejects.toMatchObject({ status: 502 });
});

it('refuses unconfigured access before acquiring a provider slot', async () => {
  const f = fixture();
  await expect(
    f.service.lookup({ ...principal, credential: null }, cufe, 'request'),
  ).rejects.toMatchObject({ status: 503 });
  expect(f.take).not.toHaveBeenCalled();
});
