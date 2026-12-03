import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfiguration } from '../../config/configuration';
import { ResendMailService } from './resend-mail.service';

const API_KEY = 're_supersecret';
const RECIPIENT = 'ana@empresa.com';

function configWith(
  values: Record<string, string | undefined>,
): ConfigService<AppConfiguration, true> {
  return {
    get: (key: string) => values[key],
  } as ConfigService<AppConfiguration, true>;
}

describe('ResendMailService', () => {
  it('envía la plantilla Jarvis en HTML y texto plano al destinatario indicado', async () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('{}') });
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      const service = new ResendMailService(configWith({
        'passwordResetMail.apiKey': API_KEY,
        'passwordResetMail.from': 'Jarvis <no-reply@jarviscol.com>',
      }));
      const url = 'https://www.jarviscol.com/restablecer-contrasena?token=sample&source=email';
      await service.sendPasswordReset(RECIPIENT, url);
      const request = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { to: string[]; html: string; text: string };
      expect(request.to).toEqual([RECIPIENT]);
      expect(request.html).toContain('Crear nueva contraseña');
      expect(request.html).toContain('SEGURIDAD DE TU CUENTA');
      expect(request.html).toContain('token=sample&amp;source=email');
      expect(request.text).toContain(url);
    } finally { global.fetch = originalFetch; }
  });
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  beforeEach(() => {
    warn.mockClear();
  });

  afterAll(() => {
    warn.mockRestore();
  });

  it('no registra la API key ni el destinatario cuando Resend rechaza el envío', async () => {
    const text = jest
      .fn()
      .mockResolvedValue(`invalid key ${API_KEY} for ${RECIPIENT}`);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      text,
    });
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      const service = new ResendMailService(
        configWith({
          'passwordResetMail.apiKey': API_KEY,
          'passwordResetMail.from': 'Jarvis <no-reply@jarviscol.com>',
        }),
      );

      await service.sendPasswordReset(RECIPIENT, 'https://www.jarviscol.com/restablecer-contrasena?token=abc');

      const logged = warn.mock.calls.flat().join(' ');
      expect(logged).toBe('El proveedor de correo rechazó el envío (422).');
      expect(logged).not.toContain(API_KEY);
      expect(logged).not.toContain(RECIPIENT);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const request = fetchMock.mock.calls[0][1] as RequestInit;
      expect(request.headers).toEqual(
        expect.objectContaining({ Authorization: `Bearer ${API_KEY}` }),
      );
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('no llama a Resend si falta la configuración', async () => {
    const fetchMock = jest.fn();
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      const service = new ResendMailService(
        configWith({
          'passwordResetMail.apiKey': undefined,
          'passwordResetMail.from': undefined,
        }),
      );

      await service.sendPasswordReset(RECIPIENT, 'https://www.jarviscol.com/restablecer');

      expect(fetchMock).not.toHaveBeenCalled();
      expect(warn.mock.calls.flat().join(' ')).not.toContain(RECIPIENT);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

it('envía el desprendible únicamente a su destinatario con el PDF y clave de reintento', async () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('{}') });
  global.fetch = fetchMock as unknown as typeof fetch;
  try {
    const service = new ResendMailService(configWith({ 'passwordResetMail.apiKey': API_KEY, 'passwordResetMail.from': 'Jarvis <no-reply@jarviscol.com>' }));
    await expect(service.sendPayrollPayslip(RECIPIENT, { subject: 'Desprendible', html: '<p>Hola</p>', text: 'Hola' }, { filename: 'desprendible.pdf', content: 'JVBERi0=' }, 'payslip-request')).resolves.toBe(true);
    const options = fetchMock.mock.calls[0][1];
    const body = JSON.parse(options.body);
    expect(body.to).toEqual([RECIPIENT]);
    expect(body).not.toHaveProperty('cc');
    expect(body).not.toHaveProperty('bcc');
    expect(body.attachments).toEqual([{ filename: 'desprendible.pdf', content: 'JVBERi0=' }]);
    expect(options.headers['Idempotency-Key']).toBe('payslip-request');
  } finally { global.fetch = originalFetch; }
});


describe('document email annex delivery', () => {
  it('sends the confirmed annex in the same message as the PDF/XML and preserves CC', async () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('') });
    global.fetch = fetchMock as typeof fetch;
    try {
      const service = new ResendMailService(configWith({ 'passwordResetMail.apiKey': API_KEY, 'passwordResetMail.from': 'Jarvis <no-reply@jarviscol.com>' }));
      const attachments = [{ filename: 'FV1.pdf', content: 'JVBERi0=' }, { filename: 'FV1.xml', content: 'PHhtbD4=' }, { filename: 'orden.png', content: 'iVBORw==' }];
      await expect(service.sendDocumentWithAttachments([RECIPIENT, 'cc@example.com'], { subject: 'Factura FV1', html: '<p>Factura</p>', text: 'Factura' }, attachments, 'document-request-1')).resolves.toBe(true);
      const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(payload).toMatchObject({ to: [RECIPIENT], cc: ['cc@example.com'], attachments });
      expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('document-request-1');
    } finally { global.fetch = originalFetch; }
  });
});
