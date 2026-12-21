import { createHash } from 'crypto';
import { InvoiceApiKeysService } from './invoice-api-keys.service';

const apiKey = 'jrv_live_' + 'a'.repeat(43);

it('returns the secret once, stores only its hash and uses independent random keys', async () => {
  const query = jest.fn(async (sql: string) =>
    sql.startsWith('SELECT id') ? [{ id: 'company' }] : [{ id: 'key' }],
  );
  const service = new InvoiceApiKeysService({ query } as never);
  const first = await service.create('company', 'admin', {
    name: ' ERP ',
    dailyLimit: 500,
  });
  const second = await service.create('company', 'admin', { name: 'ERP 2' });
  expect(first.apiKey).toMatch(/^jrv_live_[A-Za-z0-9_-]{43}$/);
  expect(first.apiKey).not.toBe(second.apiKey);
  const calls = query.mock.calls as unknown as [string, unknown[]][];
  const inserted = calls[1][1];
  expect(inserted[3]).toBe(
    createHash('sha256').update(first.apiKey).digest('hex'),
  );
  expect(inserted).not.toContain(first.apiKey);
  expect(inserted.slice(1, 3)).toEqual(['company', 'ERP']);
  expect(inserted[6]).toBe(500);
});

it.each([
  { name: ' ' },
  { name: 'ab' },
  { name: 'ERP', requestsPerMinute: 0 },
  { name: 'ERP', requestsPerMinute: 61 },
  { name: 'ERP', dailyLimit: 10001 },
  { name: 'ERP', dailyLimit: '100' },
  { name: 'ERP', scope: 'admin' },
  { name: 'ERP', expiresAt: 'not-a-date' },
  { name: 'ERP', expiresAt: '2000-01-01T00:00:00Z' },
  { name: 'ERP', expiresAt: '2099-01-01T00:00:00Z' },
])('rejects unsafe key configuration before writing: %j', async (input) => {
  const query = jest.fn();
  const service = new InvoiceApiKeysService({ query } as never);
  await expect(service.create('company', 'admin', input)).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});

it('rejects keys for demo, missing or unconfigured companies', async () => {
  const query = jest.fn().mockResolvedValue([]);
  const service = new InvoiceApiKeysService({ query } as never);
  await expect(
    service.create('company', 'admin', { name: 'ERP' }),
  ).rejects.toThrow('real');
  expect(query).toHaveBeenCalledTimes(1);
});

it.each([
  undefined,
  '',
  ['first', 'second'],
  'provider-token',
  'Bearer ' + apiKey,
  'jrv_live_' + 'a'.repeat(1000),
])(
  'rejects malformed credentials before touching the database (%j)',
  async (input) => {
    const query = jest.fn();
    await expect(
      new InvoiceApiKeysService({ query } as never).authenticate(input),
    ).rejects.toMatchObject({ status: 401 });
    expect(query).not.toHaveBeenCalled();
  },
);

it('authenticates using a digest and returns company context only from the database', async () => {
  const principal = {
    keyId: 'key',
    companyId: 'company',
    nit: '900123456',
    credential: 'internal-credential',
  };
  const query = jest.fn().mockResolvedValue([principal]);
  expect(
    await new InvoiceApiKeysService({ query } as never).authenticate(apiKey),
  ).toEqual(principal);
  expect(query.mock.calls[0][1]).toEqual([
    createHash('sha256').update(apiKey).digest('hex'),
  ]);
});

it('refuses inactive credentials and returns a bounded retry delay for rate or daily exhaustion', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ retryAfter: 3600 }]);
  const service = new InvoiceApiKeysService({ query } as never);
  await expect(service.authenticate(apiKey)).rejects.toMatchObject({
    status: 401,
  });
  await expect(service.authenticate(apiKey)).rejects.toMatchObject({
    status: 429,
    retryAfterSeconds: 3600,
  });
});

it('lists no secrets and scopes revocation to the requested company', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce([{ id: 'key', keyPrefix: 'jrv_live_abc' }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 'key' }]);
  const service = new InvoiceApiKeysService({ query } as never);
  expect(await service.list('company')).toEqual([
    { id: 'key', keyPrefix: 'jrv_live_abc' },
  ]);
  expect(query.mock.calls[0][0]).not.toContain('key_hash');
  await expect(service.revoke('other-company', 'key')).rejects.toThrow(
    'No se encontró',
  );
  expect(query.mock.calls[1][1]).toEqual(['other-company', 'key']);
  expect(await service.revoke('company', 'key')).toEqual({
    id: 'key',
    revoked: true,
  });
});
