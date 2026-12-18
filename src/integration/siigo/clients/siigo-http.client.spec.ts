import { of } from 'rxjs';
import { Logger } from '@nestjs/common';
import { SiigoHttpClient } from './siigo-http.client';

function buildHttpServiceMock(responses: Array<{ status: number; data: unknown }>) {
  const request = jest.fn();

  responses.forEach((response) => {
    request.mockImplementationOnce(() => of(response));
  });

  return { request };
}

describe('SiigoHttpClient', () => {
  it('consulta el NIT y sucursal sin filtrar por tipo de tercero', async () => {
    const customer = { id: 'existing', identification: '860501359' };
    const httpService = buildHttpServiceMock([
      { status: 200, data: { results: [customer] } },
    ]);
    const client = new SiigoHttpClient(httpService as any);

    await expect(client.findCustomerByIdentificationAndBranch('token', '860501359', 0, 'partner')).resolves.toEqual(customer);
    expect(httpService.request).toHaveBeenCalledWith(expect.objectContaining({
      params: { identification: '860501359', branch_office: 0 },
    }));
  });

  it.each([null, {}, { results: null }, { results: {} }])(
    'rechaza una respuesta inválida (%j) en lugar de reportar proveedor inexistente',
    async (data) => {
      const httpService = buildHttpServiceMock([{ status: 200, data }]);
      const client = new SiigoHttpClient(httpService as any);

      await expect(client.findCustomerByIdentificationAndBranch('token', '860501359')).rejects.toThrow(/results/);
    },
  );

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('oculta la clave y el token en logs sin modificar la autenticación', async () => {
    const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    const payload = { username: 'api@example.com', access_key: 'secret-api-key' };
    const response = { access_token: 'secret-issued-token', expires_in: 86400 };
    const httpService = buildHttpServiceMock([{ status: 200, data: response }]);
    const client = new SiigoHttpClient(httpService as any);

    await expect(client.authenticate(payload)).resolves.toEqual(response);
    expect(httpService.request).toHaveBeenCalledWith(
      expect.objectContaining({ data: payload }),
    );
    const logs = JSON.stringify(debug.mock.calls);
    expect(logs).toContain('[REDACTED]');
    expect(logs).not.toContain(payload.access_key);
    expect(logs).not.toContain(response.access_token);
  });

  it.each([false, true])(
    'oculta secretos en errores y conserva el diagnóstico 401 (JSON textual: %s)',
    async (asString) => {
      const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const body = {
        status: 401,
        errors: [
          { code: 'not_authorized', message: 'Incorrect username or password' },
        ],
        access_key: 'secret-echoed-key',
      };
      const httpService = buildHttpServiceMock([
        { status: 401, data: asString ? JSON.stringify(body) : body },
      ]);
      const client = new SiigoHttpClient(httpService as any);

      const failure = await client
        .authenticate({
          username: 'api@example.com',
          access_key: 'secret-api-key',
        })
        .catch((caught: Error) => caught);

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toContain('401');
      expect((failure as Error).message).toContain('not_authorized');
      const diagnostics = JSON.stringify([
        debug.mock.calls,
        error.mock.calls,
        (failure as Error).message,
      ]);
      expect(diagnostics).not.toContain('secret-api-key');
      expect(diagnostics).not.toContain('secret-echoed-key');
      expect(httpService.request).toHaveBeenCalledTimes(1);
    },
  );

  it('reintenta con backoff cuando SIIGO responde 429 y devuelve el resultado del intento que sí funciona', async () => {
    const httpService = buildHttpServiceMock([
      { status: 429, data: { message: 'rate limit' } },
      { status: 429, data: { message: 'rate limit' } },
      { status: 200, data: { results: [] } },
    ]);
    const client = new SiigoHttpClient(httpService as any);

    const resultPromise = client.findCustomerByIdentificationAndBranch(
      'token',
      '900123456',
    );

    await jest.advanceTimersByTimeAsync(2_000);
    await jest.advanceTimersByTimeAsync(4_000);

    const result = await resultPromise;

    expect(result).toBeNull();
    expect(httpService.request).toHaveBeenCalledTimes(3);
  });

  it('lanza un error si SIIGO responde 429 en todos los intentos', async () => {
    const httpService = buildHttpServiceMock([
      { status: 429, data: {} },
      { status: 429, data: {} },
      { status: 429, data: {} },
      { status: 429, data: {} },
    ]);
    const client = new SiigoHttpClient(httpService as any);

    const resultPromise = client.findCustomerByIdentificationAndBranch(
      'token',
      '900123456',
    );
    const assertion = expect(resultPromise).rejects.toThrow(/429/);

    await jest.advanceTimersByTimeAsync(2_000);
    await jest.advanceTimersByTimeAsync(4_000);
    await jest.advanceTimersByTimeAsync(6_000);

    await assertion;
    expect(httpService.request).toHaveBeenCalledTimes(4);
  });

  it('agrega un timeout a cada request para no colgarse indefinidamente', async () => {
    const httpService = buildHttpServiceMock([{ status: 200, data: [] }]);
    const client = new SiigoHttpClient(httpService as any);

    await client.listTaxes('token');

    expect(httpService.request).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 30_000 }),
    );
  });

  it('lanza un error normal (sin reintentos) para estados distintos de 429', async () => {
    const httpService = buildHttpServiceMock([
      { status: 400, data: { message: 'bad request' } },
    ]);
    const client = new SiigoHttpClient(httpService as any);

    await expect(client.listTaxes('token')).rejects.toThrow(/400/);
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
});
