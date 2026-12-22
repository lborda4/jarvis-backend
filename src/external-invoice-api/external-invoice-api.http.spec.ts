import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { ExternalInvoiceApiController } from './external-invoice-api.controller';
import { ExternalInvoiceDemoController } from './external-invoice-demo.controller';
import { ExternalInvoiceApiService } from './external-invoice-api.service';
import { InvoiceApiKeysController } from './invoice-api-keys.controller';
import { InvoiceApiKeysService } from './invoice-api-keys.service';
import { InvoiceApiKeyGuard } from './invoice-api-key.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { AdvisorAccessGuard } from '../auth/guards/advisor-access.guard';
import { AuthenticatedUserResolverService } from '../auth/services/authenticated-user-resolver.service';
import { UsersRepository } from '../auth/repositories/users.repository';
import { AdminGuard } from '../admin/guards/admin.guard';
import { UserRole } from '../auth/enums/user-role.enum';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { DOWNLOAD_JSON } from '../electronic-document/mappers/nextpyme-json-download.fixture';
import { DOWNLOAD_XML } from '../electronic-document/mappers/invoice-xml-download.fixture';

const apiKey = 'jrv_live_' + 'a'.repeat(43);
const companyId = '11111111-1111-4111-8111-111111111111';
const keyId = '22222222-2222-4222-8222-222222222222';
const route = '/api/v1/invoices/lookup';
const keysRoute = `/admin/companies/${companyId}/invoice-api-keys`;
const cufe = 'a'.repeat(96);
const jwt = new JwtService({ secret: 'test-only-external-api-secret' });
const jwtFor = (sub: string) =>
  jwt.sign({ sub, email: 'test@example.invalid', companyId, type: 'access' });

describe('External invoice API HTTP security boundary', () => {
  let app: NestExpressApplication;
  let revoked = false;
  let limited = false;
  const query = jest.fn();
  const provider = { getPurchaseInvoiceDataByCufe: jest.fn(), getInvoiceXmlByCufe: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ExternalInvoiceApiController, ExternalInvoiceDemoController, InvoiceApiKeysController],
      providers: [
        ExternalInvoiceApiService,
        InvoiceApiKeysService,
        InvoiceApiKeyGuard,
        AdminGuard,
        JwtStrategy,
        { provide: DataSource, useValue: { query } },
        { provide: NextPymeApiClient, useValue: provider },
        {
          provide: ConfigService,
          useValue: { get: () => 'test-only-external-api-secret' },
        },
        {
          provide: AuthenticatedUserResolverService,
          useValue: {
            resolve: async (payload: { sub: string }) => ({
              userId: payload.sub,
              companyId,
              role: payload.sub === 'admin' ? UserRole.ADMIN : UserRole.USER,
            }),
          },
        },
        {
          provide: UsersRepository,
          useValue: {
            findById: async (id: string) => ({
              role: id === 'admin' ? UserRole.ADMIN : UserRole.USER,
            }),
          },
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: AdvisorAccessGuard },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    await app.init();
  });
  afterAll(async () => app?.close());
  beforeEach(() => {
    revoked = false;
    limited = false;
    provider.getInvoiceXmlByCufe.mockReset().mockResolvedValue(DOWNLOAD_XML.replaceAll('cufe-123', cufe));
    provider.getPurchaseInvoiceDataByCufe
      .mockReset()
      .mockResolvedValue(structuredClone(DOWNLOAD_JSON));
    query
      .mockReset()
      .mockImplementation(async (sql: string, args: unknown[] = []) => {
        if (sql.startsWith('UPDATE external_invoice_api_keys k SET'))
          return revoked || limited
            ? []
            : [
                {
                  keyId,
                  companyId,
                  nit: '900123456',
                  credential: 'private-provider-token',
                },
              ];
        if (sql.startsWith('SELECT GREATEST'))
          return limited && !revoked ? [{ retryAfter: 120 }] : [];
        if (sql.startsWith('SELECT id,nit,next_pyme_token'))
          return [{ id: companyId, nit: '902086460', credential: 'private-jarvis-token' }];
        if (sql.includes('WITH acquired'))
          return [{ allowed: true, leaseId: 'lease' }];
        if (sql.startsWith('SELECT id FROM companies'))
          return [{ id: companyId }];
        if (sql.startsWith('INSERT INTO external_invoice_api_keys'))
          return [{ id: keyId, scope: 'invoices:read' }];
        if (sql.startsWith('UPDATE external_invoice_api_keys SET revoked_at')) {
          revoked = true;
          return [{ id: args[1] }];
        }
        if (sql.includes('FROM external_invoice_api_keys WHERE'))
          return [
            { id: keyId, keyPrefix: 'jrv_live_prefix', scope: 'invoices:read' },
          ];
        return [];
      });
  });

  it('consults the fixed Jarvis company in the demo without JWT or API key', async () => {
    const data = structuredClone(DOWNLOAD_JSON);
    data.customer.identification_number = '902086460';
    provider.getPurchaseInvoiceDataByCufe.mockResolvedValue(data);
    const response = await request(app.getHttpServer()).post('/api/v1/demo/invoices/lookup').send({ cufe }).expect(200);
    expect(response.body).toMatchObject({ success: true, data: { cufe } });
    expect(JSON.stringify(response.body)).not.toMatch(/nextpyme|private-jarvis-token/i);
    expect(provider.getPurchaseInvoiceDataByCufe).toHaveBeenCalledWith(cufe, 'private-jarvis-token');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('WHERE nit=$1'), ['902086460']);
  });

  it('keeps invoices of other companies out of the public demo', async () => {
    await request(app.getHttpServer()).post('/api/v1/demo/invoices/lookup').send({ cufe }).expect(404);
  });

  it('does not accept company or credential overrides in the demo', async () => {
    await request(app.getHttpServer()).post('/api/v1/demo/invoices/lookup').send({ cufe, companyId }).expect(400);
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it('can disable the demo while retaining API key authentication on the regular route', async () => {
    const previous = process.env.INVOICE_API_DEMO_ENABLED;
    process.env.INVOICE_API_DEMO_ENABLED = 'false';
    try {
      await request(app.getHttpServer()).post('/api/v1/demo/invoices/lookup').send({ cufe }).expect(503);
      await request(app.getHttpServer()).post(route).send({ cufe }).expect(401);
      expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.INVOICE_API_DEMO_ENABLED;
      else process.env.INVOICE_API_DEMO_ENABLED = previous;
    }
  });

  it('allows a Jarvis key without a panel JWT and returns only the public contract', async () => {
    const response = await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe: cufe.toUpperCase() })
      .expect(200);
    expect(response.body).toMatchObject({
      success: true,
      data: { cufe, total: 126000 },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBe(response.body.requestId);
    expect(JSON.stringify(response.body)).not.toMatch(
      /nextpyme|private-provider-token/i,
    );
    expect(provider.getPurchaseInvoiceDataByCufe).toHaveBeenCalledWith(
      cufe,
      'private-provider-token',
    );
  });

  it('downloads the original XML with an API key without rebuilding the invoice', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/invoices/xml')
      .set('X-API-Key', apiKey).send({ cufe }).expect(200);
    expect(response.headers['content-type']).toMatch(/^application\/xml/);
    expect(response.headers['content-disposition']).toContain(`factura-${cufe}.xml`);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).toBe(DOWNLOAD_XML.replaceAll('cufe-123', cufe));
    expect(provider.getInvoiceXmlByCufe).toHaveBeenCalledWith(cufe, 'private-provider-token');
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it('downloads only the Jarvis XML in the keyless demo', async () => {
    const xml = DOWNLOAD_XML.replaceAll('cufe-123', cufe).replace('900123456', '902086460');
    provider.getInvoiceXmlByCufe.mockResolvedValue(xml);
    const response = await request(app.getHttpServer()).post('/api/v1/demo/invoices/xml').send({ cufe }).expect(200);
    expect(response.text).toBe(xml);
    expect(provider.getInvoiceXmlByCufe).toHaveBeenCalledWith(cufe, 'private-jarvis-token');
  });

  it('refuses another company XML in the demo and keeps errors in JSON', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/demo/invoices/xml').send({ cufe }).expect(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['content-disposition']).toBeUndefined();
    expect(response.body.error.code).toBe('INVOICE_NOT_FOUND');
  });

  it.each([
    DOWNLOAD_XML,
    '<Invoice>invalid',
    DOWNLOAD_XML.replaceAll('cufe-123', cufe).replaceAll('<Invoice ', '<CreditNote ').replaceAll('</Invoice>', '</CreditNote>'),
  ])('refuses mismatching, invalid or non-invoice XML', async xml => {
    provider.getInvoiceXmlByCufe.mockResolvedValue(xml);
    const response = await request(app.getHttpServer()).post('/api/v1/invoices/xml').set('X-API-Key', apiKey).send({ cufe }).expect(502);
    expect(response.body.error.code).toBe('INVOICE_QUERY_FAILED');
    expect(response.text).not.toContain('Proveedor XML');
  });

  it('requires a key for the regular XML route', async () => {
    await request(app.getHttpServer()).post('/api/v1/invoices/xml').send({ cufe }).expect(401);
    expect(provider.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    'provider-token',
    'Bearer panel-token',
    ['first', 'second'],
  ])('rejects missing, provider or ambiguous keys (%j)', async (key) => {
    const call = request(app.getHttpServer()).post(route).send({ cufe });
    if (key) call.set('X-API-Key', key);
    const response = await call.expect(401);
    expect(response.body.error.code).toBe('INVALID_API_KEY');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it.each([
    { cufe: 'invalid' },
    { cufe: 123 },
    {},
    { cufe, companyId: 'other' },
    { cufe, token: 'override' },
    { cufe, url: 'https://example.invalid' },
  ])('rejects malformed or overridden requests (%j)', async (body) => {
    const response = await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send(body)
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_REQUEST');
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it('does not authorize the public API using the administrator JWT alone', async () => {
    await request(app.getHttpServer())
      .post(route)
      .set('Authorization', `Bearer ${jwtFor('admin')}`)
      .send({ cufe })
      .expect(401);
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it('requires HTTPS in production and accepts TLS terminated by the configured proxy', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const rejected = await request(app.getHttpServer())
        .post(route)
        .set('X-API-Key', apiKey)
        .send({ cufe })
        .expect(400);
      expect(rejected.body.error.code).toBe('HTTPS_REQUIRED');
      expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
      await request(app.getHttpServer())
        .post(route)
        .set('X-API-Key', apiKey)
        .set('X-Forwarded-Proto', 'https')
        .send({ cufe })
        .expect(200);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });

  it('prevents API keys and non-admin JWTs from managing keys', async () => {
    await request(app.getHttpServer())
      .get(keysRoute)
      .set('X-API-Key', apiKey)
      .expect(401);
    await request(app.getHttpServer())
      .get(keysRoute)
      .set('Authorization', `Bearer ${jwtFor('user')}`)
      .expect(403);
    const result = await request(app.getHttpServer())
      .get(keysRoute)
      .set('Authorization', `Bearer ${jwtFor('admin')}`)
      .expect(200);
    expect(result.body[0]).not.toHaveProperty('apiKey');
  });

  it('creates a secret only for administrators and revokes access for subsequent requests', async () => {
    const created = await request(app.getHttpServer())
      .post(keysRoute)
      .set('Authorization', `Bearer ${jwtFor('admin')}`)
      .send({ name: 'External ERP' })
      .expect(201);
    expect(created.body.apiKey).toMatch(/^jrv_live_/);
    await request(app.getHttpServer())
      .delete(`${keysRoute}/${keyId}`)
      .set('Authorization', `Bearer ${jwtFor('admin')}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe })
      .expect(401);
  });

  it('emits Retry-After on quota exhaustion without making an upstream request', async () => {
    limited = true;
    const response = await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe })
      .expect(429);
    expect(response.headers['retry-after']).toBe('120');
    expect(provider.getPurchaseInvoiceDataByCufe).not.toHaveBeenCalled();
  });

  it('does not reveal provider names or messages on upstream and infrastructure errors', async () => {
    provider.getPurchaseInvoiceDataByCufe.mockRejectedValue(
      new NextPymeXmlDownloadError('NextPyme private-provider-token', 402),
    );
    const upstream = await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe })
      .expect(503);
    expect(JSON.stringify(upstream.body)).not.toMatch(
      /nextpyme|private-provider-token/i,
    );
    query.mockRejectedValue(
      new Error('database private-provider-token NextPyme'),
    );
    const internal = await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe })
      .expect(500);
    expect(internal.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(internal.body)).not.toMatch(
      /nextpyme|private-provider-token/i,
    );
  });

  it('refuses invoices of a different tenant', async () => {
    const data = structuredClone(DOWNLOAD_JSON);
    data.customer = { identification_number: '999999999' };
    provider.getPurchaseInvoiceDataByCufe.mockResolvedValue(data);
    await request(app.getHttpServer())
      .post(route)
      .set('X-API-Key', apiKey)
      .send({ cufe })
      .expect(404);
  });

  it('publishes an isolated OpenAPI contract without admin routes or provider details', () => {
    const spec = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Jarvis Invoice API')
        .addApiKey(
          { type: 'apiKey', in: 'header', name: 'X-API-Key' },
          'jarvisApiKey',
        )
        .build(),
    );
    expect(Object.keys(spec.paths).sort()).toEqual([route, '/api/v1/invoices/xml', '/api/v1/demo/invoices/lookup', '/api/v1/demo/invoices/xml'].sort());
    expect(spec.paths[route].post?.security).toEqual([{ jarvisApiKey: [] }]);
    expect(spec.paths['/api/v1/demo/invoices/lookup'].post?.security).toBeUndefined();
    expect(JSON.stringify(spec)).not.toMatch(
      /nextpyme|private-provider-token|invoice-api-keys/i,
    );
  });
});
