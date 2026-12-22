import { DOWNLOAD_JSON } from '../../../electronic-document/mappers/nextpyme-json-download.fixture';
import { DOWNLOAD_XML } from '../../../electronic-document/mappers/invoice-xml-download.fixture';
import { of, throwError } from 'rxjs';
import { NextPymeApiClient } from './nextpyme-api.client';
import { JarvisDocumentRejectionException } from '../helpers/jarvis-document-rejection.exception';

describe('NextPyme company authentication', () => {
  it('descarga el XML por la ruta solicitada usando el token de la empresa', async () => {
    const { client, httpService } = buildClient();
    const xml = Buffer.from('<Invoice/>');
    httpService.get.mockReturnValue(of({ status: 200, data: xml }));
    await expect(client.downloadInvoiceXml('900123456', 'FES-FE1.xml', 'company-token')).resolves.toEqual(xml);
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/download/900123456/FES-FE1.xml',
      expect.objectContaining({ responseType: 'arraybuffer', maxRedirects: 0, headers: expect.objectContaining({ Authorization: expect.stringContaining('company-token') }) }));
    httpService.get.mockReturnValue(of({ status: 404, data: Buffer.from('not found') }));
    await expect(client.downloadInvoiceXml('900123456', 'FES-FE1.xml', 'company-token')).rejects.toThrow('HTTP 404');
  });
  it('lee los documentos de nómina cuando NextPyme devuelve registros como JSON anidado en texto', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true, data: { payroll_type_document_identifications: JSON.stringify([{ id: '3', name: 'Cédula de ciudadanía', code: 'CC' }]) } } }));
    expect(await client.fetchMasterTable('payroll_type_document_identifications', 'token')).toEqual([expect.objectContaining({ id: 3, name: 'Cédula de ciudadanía', code: 'CC' })]);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/reports/master/database', { tables: [{ table: 'payroll_type_document_identifications' }] }, expect.anything());
  });
  it('consulta únicamente los datos tributarios de la empresa autenticada', async () => {
    const { client, httpService } = buildClient();
    httpService.get.mockReturnValue(of({ status: 200, data: { success: true, data: {
      identification_number: '1012345678', type_regime_id: 2, ciiu: '4923',
      smtp: { mail_password: 'not-part-of-the-result' },
    } } }));
    expect(await client.getIssuerTaxConfiguration(' company-token ')).toEqual({ identificationNumber: '1012345678', typeRegimeId: 2, ciiu: '4923' });
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/config/company', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });

  it('rechaza fallos de consulta tributaria y credenciales ausentes sin filtrar el token', async () => {
    const { client, httpService } = buildClient();
    await expect(client.getIssuerTaxConfiguration(' ')).rejects.toThrow('token');
    expect(httpService.get).not.toHaveBeenCalled();
    httpService.get.mockReturnValue(of({ status: 200, data: { success: false } }));
    await expect(client.getIssuerTaxConfiguration('private-token')).rejects.toThrow('verificar los datos tributarios');
  });
  it('envía nómina por POST al endpoint indicado, con JSON y token de la empresa', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://api.nextpyme.plus/api/ubl2.1/' });
    httpService.request.mockReturnValue(of({ data: { success: true } }));
    const payload = { type_document_id: 9, consecutive: 1, prefix: 'NI' };
    await client.payrollRequest('payroll', payload, ' company-token ');
    expect(httpService.request).toHaveBeenCalledWith({
      method: 'POST', url: 'https://api.nextpyme.plus/api/ubl2.1/payroll', data: payload,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer company-token' },
      timeout: 25000,
    });
  });

  it('no envía nómina sin token ni reintenta un envío con timeout', async () => {
    const { client, httpService } = buildClient();
    await expect(client.payrollRequest('payroll', {}, ' ')).rejects.toThrow('token');
    expect(httpService.request).not.toHaveBeenCalled();
    httpService.request.mockReturnValue(throwError(() => new Error('timeout')));
    await expect(client.payrollRequest('payroll', {}, 'token')).rejects.toThrow('timeout');
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
  it.each(['local', 'qa', 'development'])('consulta resoluciones de %s por GET con token sin requerir IDSoftware', async environment => {
    const { client, httpService } = buildClient({ 'app.nodeEnv': environment });
    httpService.get.mockReturnValue(of({ status: 200, data: { resolutions: [] } }));
    await client.listResolutions('', 'company-token');
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/reports/resolutions', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer company-token' }),
    }));
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it.each(['pr', 'prod', 'production'])('consulta resoluciones de %s con el token de la empresa', async environment => {
    const { client, httpService } = buildClient({ 'app.nodeEnv': environment });
    httpService.post.mockReturnValue(of({ status: 200, data: {} }));
    await client.listResolutions('software-id', 'company-token');
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/numbering-range', { IDSoftware: 'software-id' }, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer company-token' }),
    }));
  });
  it.each([undefined, '', '   '])('rejects a missing company token even with a global token (%s)', async token => {
    const { client, httpService } = buildClient({ 'nextPyme.apiToken': 'global-token', 'app.nodeEnv': 'local' });
    await expect(client.listResolutions('software-id', token)).rejects.toThrow('token de NextPyme');
    await expect(client.putConfigResolution({} as any, token)).rejects.toThrow('token de NextPyme');
    await expect(client.putConfigLogo('/9j/xxxx', token)).rejects.toThrow('token de NextPyme');
    await expect(client.fetchMasterTable('taxes', token)).rejects.toThrow('token de NextPyme');
    await expect(client.getInvoiceByCufe('cufe', token)).rejects.toThrow('token de NextPyme');
    await expect(client.createSupportDocument({} as any, token)).rejects.toThrow('token de NextPyme');
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1' }, token)).rejects.toThrow('token de NextPyme');
    expect(httpService.request).not.toHaveBeenCalled();
    expect(httpService.put).not.toHaveBeenCalled();
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('configures resolutions with the supplied company token', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.putConfigResolution({} as any, ' company-a ');
    await client.putConfigResolution({} as any, 'company-b');
    expect(httpService.put.mock.calls.map(call => call[2].headers.Authorization)).toEqual(['Bearer company-a', 'Bearer company-b']);
  });

  it('omite technical_key vacía en el PUT (documento soporte no la admite)', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.putConfigResolution(
      { type_document_id: 11, prefix: 'SEDS', technical_key: '  ' } as any,
      'company-token',
    );
    expect(httpService.put.mock.calls[0][1]).not.toHaveProperty('technical_key');
  });

  it('conserva technical_key en el PUT de factura de venta', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(
      of({ status: 200, data: { success: true, message: 'resolución actualizada' } }),
    );
    await client.putConfigResolution(
      {
        type_document_id: 1,
        prefix: 'FVJ',
        technical_key:
          'a2e4cf48298098fdd401d2e03b14ae13a048c58b6e6b2d122b39aca2a0250c1a',
      } as any,
      'company-token',
    );
    expect(httpService.put.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        type_document_id: 1,
        prefix: 'FVJ',
        technical_key:
          'a2e4cf48298098fdd401d2e03b14ae13a048c58b6e6b2d122b39aca2a0250c1a',
      }),
    );
  });

  it('configura el logo JPG en PUT /config/logo sin prefijo data:', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.putConfigLogo(
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQE',
      ' company-token ',
    );
    expect(httpService.put).toHaveBeenCalledWith(
      'https://nextpyme.example/config/logo',
      { logo: '/9j/4AAQSkZJRgABAQE' },
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer company-token' }),
      }),
    );
  });
});

const VALID_NEXTPYME_RESPONSE = {
  data: {
    seller: { identification_number: '900123456' },
    legal_monetary_totals: { payable_amount: '100000' },
    invoice_lines: [],
  },
};

function buildClient(configOverrides: Record<string, unknown> = {}) {
  const config: Record<string, unknown> = {
    'app.nodeEnv': 'production',
    'nextPyme.apiToken': 'token',
    'nextPyme.baseUrl': 'https://nextpyme.example',
    'nextPyme.invoiceQueryUrl': 'https://nextpyme.example/return-invoice-data',
    'purchaseInvoiceImport.maxRetries': 2,
    ...configOverrides,
  };

  const httpService = { request: jest.fn(), get: jest.fn(), put: jest.fn(), post: jest.fn() };
  const configService = {
    get: jest.fn((key: string) => config[key]),
  };

  const client = new NextPymeApiClient(
    httpService as any,
    configService as any,
  );

  return { client, httpService };
}

describe('NextPymeApiClient.createSupportDocument defaults', () => {
  it.each([undefined, '', '   '])('completa matrícula y código postal vacíos (%s)', async (value) => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { IsValid: 'true' } }));
    const payload = { seller: { name: 'Proveedor', merchant_registration: value, postal_zone_code: value } } as any;
    await client.createSupportDocument(payload, 'company-token');
    expect(httpService.post.mock.calls[0][1].seller).toEqual({ name: 'Proveedor', merchant_registration: '0000000-00', postal_zone_code: '000000' });
    expect(payload.seller.postal_zone_code).toBe(value);
  });

  it('conserva los valores que ya tiene el vendedor', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { IsValid: true } }));
    await client.createSupportDocument({ seller: { merchant_registration: '1234567-89', postal_zone_code: '110111' } } as any, 'company-token');
    expect(httpService.post.mock.calls[0][1].seller).toEqual({ merchant_registration: '1234567-89', postal_zone_code: '110111' });
  });
});

describe('NextPymeApiClient.configureProductionEnvironment', () => {
  it('activa producción usando únicamente el Bearer de la empresa', async () => {
    const { client, httpService } = buildClient({
      'nextPyme.baseUrl': 'https://api.nextpyme.plus/api/ubl2.1/',
    });
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.configureProductionEnvironment(' company-token ');
    expect(httpService.put).toHaveBeenCalledWith(
      'https://api.nextpyme.plus/api/ubl2.1/config/environment',
      { type_environment_id: 1 },
      expect.objectContaining({
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: 'Bearer company-token',
        },
        timeout: 30000,
      }),
    );
  });

  it('no usa el token global si falta el de la empresa', async () => {
    const { client, httpService } = buildClient();
    await expect(client.configureProductionEnvironment(' ')).rejects.toThrow('token');
    expect(httpService.put).not.toHaveBeenCalled();
  });

  it.each([401, 422, 500])('rechaza HTTP %s sin exponer el cuerpo de respuesta', async (status) => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(of({ status, data: { message: 'private-token' } }));
    await expect(client.configureProductionEnvironment('private-token')).rejects.toThrow(
      'NextPyme no permitió activar el ambiente de producción.',
    );
  });

  it('rechaza una respuesta de negocio fallida aunque sea HTTP 200', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(of({ status: 200, data: { success: false } }));
    await expect(client.configureProductionEnvironment('company-token')).rejects.toThrow('no permitió');
  });

  it('reporta errores de conexión sin exponer credenciales', async () => {
    const { client, httpService } = buildClient();
    httpService.put.mockReturnValue(throwError(() => new Error('Bearer private-token')));
    await expect(client.configureProductionEnvironment('private-token')).rejects.toThrow(
      'No fue posible activar el ambiente de producción en NextPyme.',
    );
  });
});

describe('NextPymeApiClient.createInvoice', () => {
  const payload = { number: 1, type_document_id: 1, invoice_lines: [] } as any;
  let consoleSpy: jest.SpyInstance;
  beforeEach(() => { consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => { consoleSpy.mockRestore(); });

  it.each([400, 401, 403, 422])('identifica un rechazo de entrada HTTP %s que permite corregir el borrador', async status => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status, data: { errors: { number: ['El número es obligatorio.'], prefix: ['El prefijo es obligatorio.'] } } }));
    await expect(client.createInvoice(payload, 'company-token')).rejects.toBeInstanceOf(JarvisDocumentRejectionException);
  });

  it.each([409, 500, 502, 503])('no confunde una respuesta HTTP %s incierta con una validación corregible', async status => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status, data: { errors: { number: ['Error'] } } }));
    const error = await client.createInvoice(payload, 'company-token').catch(error => error);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(JarvisDocumentRejectionException);
  });

  it('un timeout conserva la necesidad de confirmar el resultado del envío', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(throwError(() => new Error('timeout')));
    const error = await client.createInvoice(payload, 'company-token').catch(error => error);
    expect(error).not.toBeInstanceOf(JarvisDocumentRejectionException);
  });

  it('usa el token de cada empresa sin reemplazarlo por el global', async () => {
    const { client, httpService } = buildClient();
    const data = { success: true, ResponseDian: { IsValid: 'true' } };
    httpService.post.mockReturnValue(of({ status: 200, data }));
    await client.createInvoice(payload, ' company-a ');
    await client.createInvoice(payload, 'company-b');
    expect(httpService.post.mock.calls.map((call) => call[2].headers.Authorization))
      .toEqual(['Bearer company-a', 'Bearer company-b']);
    expect(httpService.post.mock.calls[0][0]).toBe('https://nextpyme.example/invoice');
    expect(consoleSpy).toHaveBeenCalledWith('[NextPyme invoice] Body antes de enviar:', JSON.stringify(payload, null, 2));
    expect(consoleSpy).toHaveBeenCalledWith('[NextPyme invoice] Respuesta HTTP 200:', JSON.stringify(data, null, 2));
    expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain('company-a');
  });

  it.each([true, 'true'])('acepta únicamente validación positiva (%s)', async (isValid) => {
    const { client, httpService } = buildClient();
    const data = { success: true, ResponseDian: { Envelope: { Body: { SendBillSyncResponse: { SendBillSyncResult: { isValid } } } } } };
    httpService.post.mockReturnValue(of({ status: 200, data }));
    await expect(client.createInvoice(payload, 'company-token')).resolves.toEqual(data);
  });

  it.each([false, 'false', undefined, null, 'unknown', 1])('rechaza éxito HTTP sin validación positiva (%s)', async (IsValid) => {
    const { client, httpService } = buildClient();
    const data = { success: true, ResponseDian: { IsValid, ErrorMessage: { string: 'Regla: ZB01, Rechazo: Fallo en el Schema XML' } } };
    httpService.post.mockReturnValue(of({ status: 200, data }));
    await expect(client.createInvoice(payload, 'company-token')).rejects.toThrow(
      IsValid === false || IsValid === 'false' ? 'Regla: ZB01' : 'no confirmó IsValid=true',
    );
  });

  it('no hace una llamada con el token global cuando falta el token propio', async () => {
    const { client, httpService } = buildClient();
    await expect(client.createInvoice(payload, ' ')).rejects.toThrow('token');
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it.each([200, 403])('registra la respuesta de membresía y propaga el error HTTP %s', async (status) => {
    const { client, httpService } = buildClient();
    const data = { success: false, message: 'La empresa ha llegado al limite de tiempo/documentos del plan' };
    httpService.post.mockReturnValue(of({ status, data }));
    await expect(client.createInvoice(payload, 'company-token')).rejects.toThrow(data.message);
    expect(consoleSpy).toHaveBeenCalledWith(`[NextPyme invoice] Respuesta HTTP ${status}:`, JSON.stringify(data, null, 2));
  });
});

describe('NextPymeApiClient.sendDocumentEmail', () => {
  it('envía varios anexos en el mismo reenvío con el contrato document y extension', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.sendDocumentEmail({ prefix: 'FE', number: '1', alternate_email: 'cliente@example.com', annexes: [
      { document: 'JVBERi0=', extension: 'PDF' }, { document: 'iVBORw0KGgo=', extension: 'png' },
    ] }, 'company-token');
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/send-email', expect.objectContaining({
      annexes: [{ document: 'JVBERi0=', extension: 'pdf' }, { document: 'iVBORw0KGgo=', extension: 'png' }],
    }), expect.any(Object));
    expect(httpService.post).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, [{ document: '', extension: 'pdf' }], [{ document: 'JVBERi0=', extension: '../pdf' }]])('rechaza anexos inválidos antes de contactar a NextPyme: %j', async annexes => {
    const { client, httpService } = buildClient();
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1', annexes } as never, 'token')).rejects.toThrow('anexos');
    expect(httpService.post).not.toHaveBeenCalled();
  });
  it('reports a mail connection failure without implying that issuance prevents resending', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(throwError(() => ({ isAxiosError: true, code: 'ECONNRESET' })));
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1' }, 'company-token'))
      .rejects.toThrow('servicio de reenvío de correo');
    expect(httpService.post).toHaveBeenCalledTimes(1);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/send-email', expect.any(Object), expect.any(Object));
  });

  it('retains an HTTP error response raised by the transport', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(throwError(() => ({ isAxiosError: true, response: { status: 422, data: { message: 'Destinatario no válido' } } })));
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1' }, 'company-token'))
      .rejects.toThrow('Destinatario no válido');
  });
  it('preserves the provider reason when HTTP 200 reports a failed delivery', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: false, message: 'Documento no encontrado' } }));
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1' }, 'company-token'))
      .rejects.toThrow('Documento no encontrado');
  });

  it('reports an unconfirmed timeout without suggesting a blind retry', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(throwError(() => ({ isAxiosError: true, code: 'ECONNABORTED' })));
    await expect(client.sendDocumentEmail({ prefix: 'FE', number: '1' }, 'company-token'))
      .rejects.toThrow('Comprueba si llegó');
  });
  it('POST /send-email with prefix, number and the company token', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.sendDocumentEmail(
      {
        prefix: ' FE ',
        number: '1',
        html_header: '<header>JARVIS</header>',
        html_body: '<p>Empresa</p>',
        html_footer: '<footer>JARVIS</footer>',
        alternate_email: 'cliente@correo.com',
        send_email_cc_list_as_email_cc: true,
        email_cc_list: [{ email: 'contabilidad@empresa.com' }],
      },
      ' company-token ',
    );
    expect(httpService.post).toHaveBeenCalledWith(
      'https://nextpyme.example/send-email',
      {
        prefix: 'FE',
        number: '1',
        html_header: '<header>JARVIS</header>',
        html_body: '<p>Empresa</p>',
        html_footer: '<footer>JARVIS</footer>',
        base64graphicrepresentation: '',
        showacceptrejectbuttons: false,
        html_buttons: '',
        send_email_cc_list_as_email_cc: true,
        alternate_email: 'cliente@correo.com',
        email_cc_list: [{ email: 'contabilidad@empresa.com' }],
      },
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer company-token' }),
      }),
    );
  });

  it('rejects HTTP errors from NextPyme', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 422, data: { message: 'Documento no encontrado' } }));
    await expect(
      client.sendDocumentEmail({ prefix: 'FE', number: '1' }, 'company-token'),
    ).rejects.toThrow('Documento no encontrado');
  });
});

/** Corre `getInvoiceByCufe` con fake timers para no esperar en tiempo real
 * los backoffs (1s/3s/9s...) entre reintentos. */
async function runWithFakeTimers<T>(work: () => Promise<T>): Promise<T> {
  jest.useFakeTimers();
  try {
    const promise = work();
    await jest.runAllTimersAsync();
    return await promise;
  } finally {
    jest.useRealTimers();
  }
}

describe('NextPymeApiClient.getInvoiceByCufe', () => {
  it('no reintenta ante un 400 — la solicitud está mal, reintentarla no cambia el resultado', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 400, data: {} }));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    expect(httpService.request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: 'error',
      status: 400,
      retryable: false,
    });
  });

  it('no reintenta ante un 404', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 404, data: {} }));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    expect(httpService.request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: 'error', retryable: false });
  });

  it('reintenta ante un 503 hasta agotar PURCHASE_INVOICE_IMPORT_MAX_RETRIES y devuelve el último error', async () => {
    const { client, httpService } = buildClient({
      'purchaseInvoiceImport.maxRetries': 2,
    });
    httpService.request.mockReturnValue(of({ status: 503, data: {} }));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    // 1 intento original + 2 reintentos = 3 llamadas, no 4 (comportamiento
    // anterior con retries fijos) ni 1 (sin retry alguno).
    expect(httpService.request).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      outcome: 'error',
      status: 503,
      retryable: true,
      // 3 intentos totales, y el backoff que efectivamente se durmió fue
      // 1000ms (antes del intento 2) + 3000ms (antes del intento 3).
      attempts: 3,
      retryDelayMs: 4000,
    });
  });

  it('se recupera si un reintento posterior a un 503 tiene éxito, sin agotar todos los reintentos', async () => {
    const { client, httpService } = buildClient();
    httpService.request
      .mockReturnValueOnce(of({ status: 503, data: {} }))
      .mockReturnValueOnce(of({ status: 200, data: VALID_NEXTPYME_RESPONSE }));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    expect(httpService.request).toHaveBeenCalledTimes(2);
    expect(result.outcome).toBe('found');
    expect(result.attempts).toBe(2);
    expect(result.retryDelayMs).toBe(1000);
  });

  it('clasifica un timeout/error de red (sin response) como reintentable', async () => {
    const { client, httpService } = buildClient({
      'purchaseInvoiceImport.maxRetries': 1,
    });
    const timeoutError = Object.assign(
      new Error('timeout of 20000ms exceeded'),
      {
        isAxiosError: true,
        code: 'ECONNABORTED',
      },
    );
    httpService.request.mockReturnValue(throwError(() => timeoutError));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    // 1 intento + 1 reintento configurado.
    expect(httpService.request).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ outcome: 'error', retryable: true });
  });

  it('devuelve not_found sin reintentar cuando NextPyme responde 200 sin datos de factura', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data: {} }));

    const result = await runWithFakeTimers(() =>
      client.getInvoiceByCufe('cufe-1', 'company-token'),
    );

    expect(httpService.request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      outcome: 'not_found',
      attempts: 1,
      retryDelayMs: 0,
    });
  });
});

/** Respuesta real de POST /numbering-range: el sobre crudo de la DIAN,
 * sin id/type_document_id/number. La de documento soporte (DSJ) viene con
 * TechnicalKey en null. */
const DIAN_NUMBERING_RANGE_RESPONSE = {
  success: true,
  message: 'Consulta generada con éxito',
  ResponseDian: {
    Envelope: {
      Body: {
        GetNumberingRangeResponse: {
          GetNumberingRangeResult: {
            OperationCode: '100',
            ResponseList: {
              NumberRangeResponse: [
                {
                  ResolutionNumber: '18764113677707',
                  ResolutionDate: '2026-08-05',
                  Prefix: 'DSJ',
                  FromNumber: '1',
                  ToNumber: '10000',
                  ValidDateFrom: '2026-08-05',
                  ValidDateTo: '2028-08-05',
                  TechnicalKey: null,
                },
                {
                  ResolutionNumber: '18764113677438',
                  ResolutionDate: '2026-08-05',
                  Prefix: 'FVJ',
                  FromNumber: '1',
                  ToNumber: '10000',
                  ValidDateFrom: '2026-08-05',
                  ValidDateTo: '2028-08-05',
                  TechnicalKey: 'a2e4cf48298098fdd401d2e03b14ae13a048c58b',
                },
              ],
            },
          },
        },
      },
    },
  },
};

describe('NextPymeApiClient.listResolutions', () => {
  const softwareId = 'c1d58955-b1f5-4872-bd19-e93b85eea211';

  function buildClientWithPost(data: unknown) {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data }));
    return { client, httpService };
  }

  it('consulta POST /numbering-range en producción con IDSoftware y autorización', async () => {
    const { client, httpService } = buildClientWithPost(DIAN_NUMBERING_RANGE_RESPONSE);

    await client.listResolutions(softwareId, 'company-token');

    expect(httpService.post).toHaveBeenCalledWith(
      'https://nextpyme.example/numbering-range',
      { IDSoftware: softwareId },
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/json',
          'Content-Type': 'application/json',
        }),
      }),
    );
    expect(httpService.post.mock.calls[0][2].headers.Authorization).toBe('Bearer company-token');
  });

  it('lee el sobre DIAN, que no trae id ni type_document_id', async () => {
    const { client } = buildClientWithPost(DIAN_NUMBERING_RANGE_RESPONSE);

    const resolutions = await client.listResolutions(softwareId, "company-token");

    expect(resolutions).toHaveLength(2);
    expect(resolutions[0]).toMatchObject({
      prefix: 'DSJ',
      resolution: '18764113677707',
      from: 1,
      to: 10000,
      date_from: '2026-08-05',
      date_to: '2028-08-05',
    });
    // Documento soporte no lleva clave técnica.
    expect(resolutions[0].technical_key).toBeUndefined();
    expect(resolutions[1].technical_key).toBe(
      'a2e4cf48298098fdd401d2e03b14ae13a048c58b',
    );
  });

  it('sigue leyendo el formato de lista propio de NextPyme', async () => {
    const { client } = buildClientWithPost({
      data: [
        {
          id: 7,
          type_document_id: 11,
          prefix: 'DSJ',
          number: 42,
          resolution: '18764113677707',
        },
      ],
    });

    const resolutions = await client.listResolutions(softwareId, "company-token");

    expect(resolutions).toEqual([
      expect.objectContaining({ id: 7, type_document_id: 11, number: 42 }),
    ]);
  });

  it('prioriza ValidDate* DIAN cuando el sobre trae lista NextPyme y rangos DIAN', async () => {
    const { client } = buildClientWithPost({
      data: [
        {
          id: 7,
          type_document_id: 11,
          prefix: 'SEDS',
          number: 984000000,
          resolution: '18760000001',
          date_from: '2020-01-01',
          date_to: '2020-12-31',
        },
      ],
      ResponseDian: {
        Envelope: {
          Body: {
            GetNumberingRangeResponse: {
              GetNumberingRangeResult: {
                ResponseList: {
                  NumberRangeResponse: {
                    ResolutionNumber: '18760000001',
                    ResolutionDate: '2019-01-19',
                    Prefix: 'SEDS',
                    FromNumber: '984000000',
                    ToNumber: '985000000',
                    ValidDateFrom: '2019-01-19',
                    ValidDateTo: '2030-06-30',
                    TechnicalKey: null,
                  },
                },
              },
            },
          },
        },
      },
    });

    const resolutions = await client.listResolutions(softwareId, 'company-token');

    expect(resolutions).toEqual([
      expect.objectContaining({
        prefix: 'SEDS',
        resolution: '18760000001',
        date_from: '2019-01-19',
        date_to: '2030-06-30',
        resolution_date: '2019-01-19',
        type_document_id: 11,
        dianVigency: true,
      }),
    ]);
  });

  it('conserva el rango SEDS de DIAN cuando NextPyme solo tiene la factura SETP (mismo ResolutionNumber)', async () => {
    const { client } = buildClientWithPost({
      data: [
        {
          id: 3,
          type_document_id: 1,
          prefix: 'SETP',
          number: 990000008,
          from: 990000000,
          to: 995000000,
          resolution: '18760000001',
          technical_key: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
          date_from: '2019-01-19',
          date_to: '2030-01-19',
        },
      ],
      ResponseDian: {
        Envelope: {
          Body: {
            GetNumberingRangeResponse: {
              GetNumberingRangeResult: {
                ResponseList: {
                  NumberRangeResponse: [
                    {
                      ResolutionNumber: '18760000001',
                      ResolutionDate: '2019-01-19',
                      Prefix: 'SETP',
                      FromNumber: '990000000',
                      ToNumber: '995000000',
                      ValidDateFrom: '2019-01-19',
                      ValidDateTo: '2030-01-19',
                      TechnicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
                    },
                    {
                      ResolutionNumber: '18760000001',
                      ResolutionDate: '2019-01-19',
                      Prefix: 'SEDS',
                      FromNumber: '984000000',
                      ToNumber: '985000000',
                      ValidDateFrom: '2019-01-19',
                      ValidDateTo: '2030-06-30',
                      TechnicalKey: null,
                    },
                  ],
                },
              },
            },
          },
        },
      },
    });

    const resolutions = await client.listResolutions(softwareId, 'company-token');

    expect(resolutions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          prefix: 'SETP',
          resolution: '18760000001',
          type_document_id: 1,
        }),
        expect.objectContaining({
          prefix: 'SEDS',
          resolution: '18760000001',
          date_from: '2019-01-19',
          date_to: '2030-06-30',
          from: 984000000,
          to: 985000000,
          dianVigency: true,
        }),
      ]),
    );
    expect(resolutions).toHaveLength(2);
  });

  it('prioriza ResolutionNumber y TechnicalKey de la DIAN cuando NextPyme tiene un número o UUID viejos', async () => {
    const { client } = buildClientWithPost({
      data: [
        {
          id: 3,
          type_document_id: 1,
          prefix: 'FVJ',
          number: 1,
          from: 1,
          to: 10000,
          resolution: '13028144278805',
          technical_key: 'c1d58955-b1f5-4872-bd19-e93b85eea211',
        },
        {
          id: 4,
          type_document_id: 11,
          prefix: 'DSJ',
          number: 1,
          from: 1,
          to: 10000,
          resolution: '13028144278805',
        },
      ],
      ResponseDian: DIAN_NUMBERING_RANGE_RESPONSE.ResponseDian,
    });

    const resolutions = await client.listResolutions(softwareId, 'company-token');

    expect(resolutions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          prefix: 'FVJ',
          resolution: '18764113677438',
          technical_key: 'a2e4cf48298098fdd401d2e03b14ae13a048c58b',
          dianVigency: true,
        }),
        expect.objectContaining({
          prefix: 'DSJ',
          resolution: '18764113677707',
          dianVigency: true,
        }),
      ]),
    );
    expect(resolutions).toHaveLength(2);
  });
});

describe('NextPymeApiClient.getInvoiceXmlByCufe', () => {
  it('conserva el 402 como reintentable por registro sin deducir un bloqueo del plan', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 402, data: { success: false, message: 'Ha alcanzado el limite de consultas de su plan, por favor contacte a su administrador.' } }));
    await expect(client.getInvoiceXmlByCufe('cufe', 'company-token')).rejects.toMatchObject({
      upstreamStatus: 402, retryable: true,
      message: expect.stringContaining('HTTP 402'),
    });
  });
  it('conserva el estado 429 y la espera del proveedor para la cola de reintentos', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 429, data: {}, headers: { 'retry-after': '120' } }));
    await expect(client.getInvoiceXmlByCufe('cufe', 'company-token')).rejects.toMatchObject({ upstreamStatus: 429, retryAfterMs: 120000, retryable: true });
  });
  it.each(['', '   '])('never falls back to the global token when the company token is missing', async companyToken => {
    const { client, httpService } = buildClient({ 'nextPyme.apiToken': 'global-token' });
    await expect(client.getInvoiceXmlByCufe('cufe', companyToken)).rejects.toThrow('La empresa no tiene un token');
    expect(httpService.request).not.toHaveBeenCalled();
  });
  it('works with a company token even without a global token', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.apiToken': undefined });
    httpService.request.mockReturnValue(of({ status: 200, data: '<Invoice/>' }));
    await expect(client.getInvoiceXmlByCufe('cufe', ' company-token ')).resolves.toBe('<Invoice/>');
    expect(httpService.request).toHaveBeenCalledWith(expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });

  it.each([
    '<Invoice/>',
    { xml: '<Invoice/>' },
    { data: { xml: Buffer.from('<Invoice/>').toString('base64') } },
  ])('extracts raw or encoded XML and sends an authenticated POST', async (data) => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data }));
    await expect(client.getInvoiceXmlByCufe('cufe-123', 'company-token')).resolves.toBe('<Invoice/>');
    expect(httpService.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', url: 'https://nextpyme.example/xml/document/cufe-123', headers: expect.objectContaining({ Authorization: 'Bearer company-token', Accept: 'application/json' }), timeout: 30000 }));
  });
  it.each([401, 402, 404, 500])('reports upstream HTTP %s without using saved invoice data', async status => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status, data: {} }));
    await expect(client.getInvoiceXmlByCufe('cufe', 'company-token')).rejects.toThrow(`HTTP ${status}`);
  });
  it('rejects a successful JSON response with no XML', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data: { success: false } }));
    await expect(client.getInvoiceXmlByCufe('cufe', 'company-token')).rejects.toThrow('XML');
  });
  it('reports network failure without leaking credentials', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(throwError(() => new Error('secret')));
    await expect(client.getInvoiceXmlByCufe('cufe', 'company-token')).rejects.toThrow('No se pudo obtener el XML');
  });
});

describe('NextPymeApiClient.createSupportDocument con token de empresa', () => {
  const payload = {
    number: 1, type_document_id: 11, invoice_lines: [],
    seller: { name: 'Proveedor', merchant_registration: '0000000-00', postal_zone_code: '000000' },
  } as any;
  it('usa support-document y el token de la empresa, sin el token global', async () => {
    const { client, httpService } = buildClient();
    const data = { success: true, ResponseDian: { IsValid: 'true' }, cuds: 'support-code' };
    httpService.post.mockReturnValue(of({ status: 200, data }));
    await expect(client.createSupportDocument(payload, ' company-a ')).resolves.toEqual(data);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/support-document', payload, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-a' }) }));
  });
  it.each([false, 'false', undefined])('no acepta un documento sin validacion positiva (%s)', async (IsValid) => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true, ResponseDian: { IsValid } } }));
    await expect(client.createSupportDocument(payload, 'company-a')).rejects.toThrow();
  });
  it('no envia con un token vacio ni lo reemplaza por el global', async () => {
    const { client, httpService } = buildClient();
    await expect(client.createSupportDocument(payload, ' ')).rejects.toThrow('token');
    expect(httpService.post).not.toHaveBeenCalled();
  });
  it('rechaza success false aunque el servidor responda HTTP 200', async () => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: false } }));
    await expect(client.createSupportDocument(payload, 'company-a')).rejects.toThrow();
  });
});

describe('NextPymeApiClient credit-note', () => {
  it('usa endpoint credit-note y token de la empresa', async () => {
    const { client, httpService } = buildClient();
    const response = { success: true, ResponseDian: { IsValid: true } };
    httpService.post.mockReturnValue(of({ status: 200, data: response }));
    await expect(client.createCreditNote({ type_document_id: 4 }, ' company-credit ')).resolves.toEqual(response);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/credit-note', { type_document_id: 4 }, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-credit' }) }));
  });
  it.each([false, undefined])('rechaza respuesta sin confirmacion DIAN (%s)', async IsValid => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true, ResponseDian: { IsValid } } }));
    await expect(client.createCreditNote({}, 'company-token')).rejects.toThrow();
  });
});

describe('NextPymeApiClient sd-credit-note', () => {
  it('usa endpoint sd-credit-note y token de la empresa', async () => {
    const { client, httpService } = buildClient();
    const response = { success: true, ResponseDian: { IsValid: true } };
    httpService.post.mockReturnValue(of({ status: 200, data: response }));
    await expect(client.createSupportCreditNote({ type_document_id: 13 }, ' company-adjust ')).resolves.toEqual(response);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/sd-credit-note', { type_document_id: 13 }, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-adjust' }) }));
  });
});

describe('NextPymeApiClient debit-note', () => {
  it('usa endpoint debit-note y token de la empresa', async () => {
    const { client, httpService } = buildClient();
    const response = { success: true, ResponseDian: { IsValid: true } };
    httpService.post.mockReturnValue(of({ status: 200, data: response }));
    await expect(client.createDebitNote({ type_document_id: 5 }, ' company-debit ')).resolves.toEqual(response);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/debit-note', { type_document_id: 5 }, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-debit' }) }));
  });
  it.each([false, undefined])('rechaza respuesta sin confirmacion DIAN (%s)', async IsValid => {
    const { client, httpService } = buildClient();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true, ResponseDian: { IsValid } } }));
    await expect(client.createDebitNote({}, 'company-token')).rejects.toThrow();
  });
});

describe('logs completos del envío de nómina a NextPyme', () => {
  let spy: jest.SpyInstance;
  beforeEach(() => { spy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => { spy.mockRestore(); });

  it('imprime el body antes del POST y la respuesta plana después, con URL y HTTP', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://api.nextpyme.plus/api/ubl2.1/' });
    const payload = { type_document_id: 9, consecutive: 1, accrued: { salary: '1000.00' }, notes: 'a'.repeat(6000) };
    const response = { success: true, ResponseDian: { IsValid: 'true' }, xml: 'x'.repeat(6000) };
    httpService.request.mockImplementation(() => {
      expect(spy).toHaveBeenCalledWith('[NextPyme payroll] POST https://api.nextpyme.plus/api/ubl2.1/payroll - Body antes de enviar:', JSON.stringify(payload, null, 2));
      return of({ status: 200, data: response });
    });
    expect(await client.payrollRequest('payroll', payload, 'company-token')).toEqual(response);
    expect(spy).toHaveBeenCalledWith('[NextPyme payroll] Respuesta pura HTTP 200:', JSON.stringify(response, null, 2));
    expect(JSON.stringify(spy.mock.calls)).not.toContain('company-token');
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });

  it('muestra el texto de NextPyme directamente y oculta el token si viene en la respuesta', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data: 'Respuesta de NextPyme\nBearer private-token' }));
    await client.payrollRequest('payroll', { note: 'private-token' }, 'private-token');
    expect(spy).toHaveBeenCalledWith('[NextPyme payroll] Respuesta pura HTTP 200:', 'Respuesta de NextPyme\nBearer [REDACTED]');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('private-token');
  });

  it('registra íntegro el body de error HTTP sin imprimir cabeceras ni el token', async () => {
    const { client, httpService } = buildClient();
    const data = { message: 'Rechazado', errors: { deductions: ['Campo requerido'] }, echoed_token: 'private-token' };
    const error = { isAxiosError: true, response: { status: 422, data }, config: { headers: { Authorization: 'Bearer private-token' } } };
    httpService.request.mockReturnValue(throwError(() => error));
    await expect(client.payrollRequest('payroll', {}, 'private-token')).rejects.toBe(error);
    expect(spy).toHaveBeenCalledWith('[NextPyme payroll] Respuesta pura de error HTTP 422:', JSON.stringify({ ...data, echoed_token: '[REDACTED]' }, null, 2));
    expect(JSON.stringify(spy.mock.calls)).not.toContain('private-token');
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
});

describe('lectura segura de configuración de nómina', () => {
  it.each([1, 2, '1', '2'])('lee el ambiente propio de nomina (%s)', async environment => {
    const { client, httpService } = buildClient();
    httpService.get.mockReturnValue(of({ status: 200, data: { data: {
      identification_number: '900123456', type_environment_id: 1, payroll_type_environment_id: environment,
    } } }));
    expect(await client.getPayrollIssuerConfiguration('company-token')).toEqual({
      identificationNumber: '900123456', payrollEnvironment: Number(environment),
    });
  });
  it('usa el token de la empresa y solo devuelve los indicadores necesarios', async () => {
    const { client, httpService } = buildClient();
    httpService.get.mockReturnValue(of({ status: 200, data: { success: true, data: {
      identification_number: '900123456',
      software: { identifier_payroll: 'payroll-software', pin_payroll: 'private-pin', pin: 'invoice-pin' },
      smtp: { mail_password: 'smtp-secret' },
    } } }));
    const result = await client.getPayrollIssuerConfiguration(' company-token ');
    expect(result).toEqual({ identificationNumber: '900123456' });
    expect(JSON.stringify(result)).not.toMatch(/private-pin|invoice-pin|smtp-secret/);
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/config/company', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });
  it('no requiere configuración adicional de nómina en NextPyme', async () => {
    const { client, httpService } = buildClient();
    httpService.get.mockReturnValue(of({ status: 200, data: { data: { identification_number: '900123456', type_environment_id: 1, software: { identifier: 'invoice-only', pin: 'invoice-pin' } } } }));
    expect(await client.getPayrollIssuerConfiguration('company-token')).toEqual({ identificationNumber: '900123456' });
  });
  it('rechaza errores de lectura sin exponer credenciales', async () => {
    const { client, httpService } = buildClient();
    await expect(client.getPayrollIssuerConfiguration(' ')).rejects.toThrow('token');
    expect(httpService.get).not.toHaveBeenCalled();
    httpService.get.mockReturnValue(throwError(() => new Error('Bearer private-token')));
    await expect(client.getPayrollIssuerConfiguration('private-token')).rejects.toThrow('No fue posible verificar la configuración de nómina');
  });
});

describe('Ambiente de pruebas de facturaci\u00f3n', () => {
  it('usa type_environment_id 2 sin modificar n\u00f3mina ni POS', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://api.nextpyme.plus/api/ubl2.1/' });
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    await client.configureBillingEnvironment(2, 'company-token');
    expect(httpService.put).toHaveBeenCalledWith('https://api.nextpyme.plus/api/ubl2.1/config/environment', { type_environment_id: 2 }, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });
});

describe('Registro de rangos de n\u00f3mina en NextPyme', () => {
  it('consulta reports/resolutions incluso en producci\u00f3n y lee NI/NA sin exigir campos de factura', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://nextpyme.example', 'app.environment': 'production' });
    httpService.get.mockReturnValue(of({ status: 200, data: { data: [
      { type_document_id: 9, prefix: 'NI', from: 1, to: 99999999, next_consecutive: 'NI15', number: 14 },
      { type_document_id: 10, prefix: 'NA', from: 1, to: 99999999, number: 3 },
      { type_document_id: 1, prefix: 'FV', number: 2 },
    ] } }));
    expect(await client.getConfiguredPayrollResolutions('company-token')).toEqual([
      { typeDocumentId: 9, prefix: 'NI', from: 1, to: 99999999, nextConsecutive: 15 },
      { typeDocumentId: 10, prefix: 'NA', from: 1, to: 99999999, nextConsecutive: 3 },
    ]);
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/reports/resolutions', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
    expect(httpService.post).not.toHaveBeenCalled();
  });
  it('env\u00eda solo tipo, prefijo y rango sin inventar clave t\u00e9cnica ni fechas', async () => {
    const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://nextpyme.example' });
    httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
    const range = { type_document_id: 10 as const, prefix: 'NA' as const, from: 1, to: 99999999 };
    await client.configurePayrollResolution(range, 'company-token');
    expect(httpService.put).toHaveBeenCalledWith('https://nextpyme.example/config/resolution', range, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });
  it('no trata una respuesta ilegible como una lista vac\u00eda ni expone tokens', async () => {
    const { client, httpService } = buildClient();
    httpService.get.mockReturnValue(of({ status: 200, data: { message: 'private-token' } }));
    await expect(client.getConfiguredPayrollResolutions('private-token')).rejects.toThrow('No se pudieron consultar');
    await expect(client.getConfiguredPayrollResolutions(' ')).rejects.toThrow('token');
    httpService.put.mockReturnValue(of({ status: 200, data: { success: false, message: 'private-token' } }));
    await expect(client.configurePayrollResolution({ type_document_id: 9, prefix: 'NI', from: 1, to: 99999999 }, 'private-token')).rejects.toThrow('rango NI');
  });
});

it('reutiliza solo los campos de configuraci\u00f3n devueltos por la b\u00fasqueda de n\u00f3mina', async () => {
  const { client, httpService } = buildClient();
  const configuration = { resolution: 'NOMINA', resolution_date: '2026-01-01', technical_key: '', date_from: '2026-01-01', date_to: '2030-12-31', generated_to_date: 14 };
  httpService.get.mockReturnValue(of({ status: 200, data: { data: [{ ...configuration, id: 16003, type_document_id: 9, prefix: 'NI', from: 1, to: 99999999, next_consecutive: 'NI15', number: 14, unexpected: 'omit' }] } }));
  const [found] = await client.getConfiguredPayrollResolutions('company-token');
  expect(found.configuration).toEqual(configuration);
  httpService.put.mockReturnValue(of({ status: 200, data: { success: true } }));
  const body = { ...found.configuration, type_document_id: 9 as const, prefix: 'NI' as const, from: found.from, to: found.to };
  await client.configurePayrollResolution(body, 'company-token');
  expect(httpService.put.mock.calls[0][1]).toEqual({ ...configuration, type_document_id: 9, prefix: 'NI', from: 1, to: 99999999 });
  expect(httpService.put.mock.calls[0][1]).not.toHaveProperty('id');
  expect(httpService.put.mock.calls[0][1]).not.toHaveProperty('number');
});

it('consulta el vencimiento real del certificado por NIT en certificates-listing de NextPyme', async () => {
  const { client, httpService } = buildClient({ 'nextPyme.baseUrl': 'https://api.nextpyme.plus/api/ubl2.1/' });
  httpService.get.mockReturnValue(of({ status: 200, data: { success: true, certificates: [{ expiration_date: '2027-11-15 12:00:00' }] } }));
  expect((await client.getCertificateTerm('900123456-7', ' company-token ')).endsAt).toBe('2027-11-15T17:00:00.000Z');
  expect(httpService.get).toHaveBeenCalledWith('https://api.nextpyme.plus/api/ubl2.1/certificates-listing/900123456',
    expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
});

describe('emisión con respuesta perdida', () => {
  it('identifica la incertidumbre sin reintentar el POST ni filtrar el token', async () => {
    const { client, httpService } = buildClient();
    const logger = jest.spyOn((client as any).logger, 'warn').mockImplementation(() => undefined);
    httpService.post.mockReturnValue(throwError(() => ({ isAxiosError: true, code: 'ECONNABORTED', config: { headers: { Authorization: 'Bearer private-token' } } })));
    const error = await client.createInvoice({ prefix: 'FVJ', number: 14 } as any, 'private-token').catch(error => error);
    expect(error.getResponse()).toMatchObject({ code: 'JARVIS_DOCUMENT_UNCONFIRMED', message: expect.stringContaining('puede estar emitido en la DIAN') });
    expect(error.message).not.toContain('Intenta nuevamente');
    expect(httpService.post).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.mock.calls)).toContain('ECONNABORTED');
    expect(JSON.stringify(logger.mock.calls)).not.toContain('private-token');
    logger.mockRestore();
  });
  it('distingue un rechazo definitivo para permitir corregir el mismo borrador', () => {
    const rejection = new JarvisDocumentRejectionException('La DIAN rechazó la factura.');
    expect(rejection.getResponse()).toMatchObject({ code: 'JARVIS_DOCUMENT_REJECTED', message: 'La DIAN rechazó la factura.' });
  });
});

describe('confirmación de la factura después de perder la respuesta de emisión', () => {
  const cufe = 'a'.repeat(96);
  const xml = DOWNLOAD_XML.replace(/cufe-123/g, cufe).replace('<cbc:ID>XML1</cbc:ID>', '<cbc:ProfileExecutionID>1</cbc:ProfileExecutionID><cbc:ID>XML1</cbc:ID>');
  const expected = { prefix: 'XML', number: 1, issuerNit: '001234567', customerIdentification: '900123456', issueDate: '2026-09-01', currency: 'COP', payableAmount: '238.00' };
  function setupRecovery(body = xml) {
    const result = buildClient();
    result.httpService.get.mockReturnValue(of({ status: 200, data: Buffer.from(body) }));
    result.httpService.post.mockReturnValue(of({ status: 200, data: { ResponseDian: { IsValid: 'true' } } }));
    return result;
  }
  it('verifica XML y aceptación real con el token del emisor sin invocar invoice', async () => {
    const { client, httpService } = setupRecovery();
    await expect(client.recoverAcceptedInvoiceByNumber(expected, ' company-token ')).resolves.toMatchObject({ success: true, cufe, number: 1, consecutive: 'XML1', xml });
    expect(httpService.get).toHaveBeenCalledTimes(1);
    expect(httpService.get).toHaveBeenCalledWith('https://nextpyme.example/download/001234567/FES-XML1.xml', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
    expect(httpService.post).toHaveBeenCalledTimes(1);
    expect(httpService.post).toHaveBeenCalledWith('https://nextpyme.example/status/document/' + cufe, {}, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token' }) }));
  });
  it.each([
    { ...expected, number: 2 }, { ...expected, issuerNit: '900999999' },
    { ...expected, customerIdentification: '900999999' }, { ...expected, issueDate: '2026-09-02' },
    { ...expected, currency: 'USD' }, { ...expected, payableAmount: '239.00' },
  ])('no confirma otro documento o una factura con datos distintos: %j', async mismatch => {
    const { client, httpService } = setupRecovery();
    expect(await client.recoverAcceptedInvoiceByNumber(mismatch, 'company-token')).toBeNull();
    expect(httpService.post).not.toHaveBeenCalled();
  });
  it.each([undefined, false, 'false'])('no confunde HTTP 200 con aceptación de DIAN: %s', async IsValid => {
    const { client, httpService } = setupRecovery();
    httpService.post.mockReturnValue(of({ status: 200, data: { success: true, ResponseDian: { IsValid } } }));
    expect(await client.recoverAcceptedInvoiceByNumber(expected, 'company-token')).toBeNull();
  });
  it('deja pendiente una consulta que también pierde su respuesta, sin reemitir', async () => {
    const { client, httpService } = setupRecovery();
    httpService.post.mockReturnValue(throwError(() => new Error('timeout')));
    expect(await client.recoverAcceptedInvoiceByNumber(expected, 'company-token')).toBeNull();
    expect(httpService.get).toHaveBeenCalledTimes(1);
    expect(httpService.post).toHaveBeenCalledTimes(1);
  });
  it('no confirma el XML de habilitación ni un XML con entidades', async () => {
    for (const invalid of [xml.replace('<cbc:ProfileExecutionID>1', '<cbc:ProfileExecutionID>2'), '<!DOCTYPE Invoice [<!ENTITY data "private">]>' + xml]) {
      const { client, httpService } = setupRecovery(invalid);
      expect(await client.recoverAcceptedInvoiceByNumber(expected, 'company-token')).toBeNull();
      expect(httpService.post).not.toHaveBeenCalled();
    }
  });
});

it('limita el log de emisión a los campos seleccionados sin alterar la respuesta procesada', async () => {
  const { client, httpService } = buildClient();
  const response = { success: true, message: 'AttachedDocument #FVJ13 generada con éxito', send_email_success: false,
    send_email_date_time: null, ResponseDian: { IsValid: true, StatusCode: '00', XmlBytesBase64: 'DIAN_XML_PRIVATE' },
    xml: 'INVOICE_XML_PRIVATE', pdf: 'INVOICE_PDF_PRIVATE' };
  httpService.post.mockReturnValue(of({ status: 200, data: response }));
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await expect(client.createInvoice({ number: 13, prefix: 'FVJ' } as any, 'company-token')).resolves.toBe(response);
    expect(log).toHaveBeenCalledWith('[NextPyme invoice] Respuesta HTTP 200:', JSON.stringify({ success: true,
      message: response.message, send_email_success: false, send_email_date_time: null,
      ResponseDian: { IsValid: true, StatusCode: '00' } }, null, 2));
    expect(JSON.stringify(log.mock.calls)).not.toContain('_PRIVATE');
  } finally { log.mockRestore(); }
});


describe('NextPymeApiClient.getPurchaseInvoiceDataByCufe', () => {
  it('matches the Postman GET request with a JSON body and the company token', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data: { success: true, data: DOWNLOAD_JSON } }));
    await expect(client.getPurchaseInvoiceDataByCufe(' cufe ', ' company-token ')).resolves.toEqual(DOWNLOAD_JSON);
    expect(httpService.request).toHaveBeenCalledTimes(1);
    expect(httpService.request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET', url: 'https://nextpyme.example/return-invoice-data', data: { qr_cufe: 'cufe' },
      headers: expect.objectContaining({ Authorization: 'Bearer company-token', 'Content-Type': 'application/json' }),
      timeout: 20000,
    }));
  });
  it.each([401, 402, 429, 500])('makes only one attempt on HTTP %s and leaves retries to the queue', async status => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status, data: {}, headers: { 'retry-after': '120' } }));
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', 'company-token')).rejects.toMatchObject({ upstreamStatus: status, retryAfterMs: 120000 });
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
  it.each(['', '   '])('rejects missing company credentials without using a global token', async token => {
    const { client, httpService } = buildClient({ 'nextPyme.apiToken': 'global-token' });
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', token)).rejects.toThrow('token de NextPyme');
    expect(httpService.request).not.toHaveBeenCalled();
  });
  it.each([{ success: false, data: DOWNLOAD_JSON }, { success: true, data: null }, '<html/>'])('rejects invalid successful responses', async data => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status: 200, data }));
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', 'company-token')).rejects.toThrow('datos de la factura');
  });
  it('does not expose credentials from network failures', async () => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(throwError(() => new Error('private-token')));
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', 'company-token')).rejects.toThrow('No se pudieron consultar');
  });
});

describe('documentos que no son factura electrónica de venta', () => {
  it.each([200, 400, 422])('clasifica la respuesta HTTP %s sin reintentar', async status => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status, data: { success: false, message: 'Este QR o CUFE no corresponde a una FACTURA ELECTRONICA DE VENTA.' } }));
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', 'token')).rejects.toMatchObject({ retryable: false, message: 'Este CUFE no es una factura electrónica de venta.' });
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
});

describe('respuesta real de documento distinto de factura con preposición repetida', () => {
  it.each([200, 400, 422])('conserva el motivo del proveedor en HTTP %s', async status => {
    const { client, httpService } = buildClient();
    httpService.request.mockReturnValue(of({ status, data: { success: false, message: 'Este QR o CUFE no corresponde a a una FACTURA ELECTRONICA DE VENTA.' } }));
    await expect(client.getPurchaseInvoiceDataByCufe('cufe', 'token')).rejects.toMatchObject({ retryable: false, message: 'Este CUFE no es una factura electrónica de venta.' });
    expect(httpService.request).toHaveBeenCalledTimes(1);
  });
});
