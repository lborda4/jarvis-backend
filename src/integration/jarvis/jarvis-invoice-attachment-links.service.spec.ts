import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { JarvisInvoiceAttachmentLinksService } from './jarvis-invoice-attachment-links.service';

const companyId = '11111111-1111-4111-8111-111111111111';
const documentId = '22222222-2222-4222-8222-222222222222';
const secret = 'test-secret-only';
function setup(origin = 'https://jarvis.example') {
  const config = new ConfigService({
    passwordResetMail: { appPublicUrl: origin },
    jwt: { accessSecret: secret },
  });
  const query = jest
    .fn()
    .mockResolvedValue([
      {
        attachment: {
          name: 'soporte.pdf',
          mimeType: 'application/pdf',
          size: 5,
          dataBase64: 'JVBERi0=',
        },
      },
    ]);
  const service = new JarvisInvoiceAttachmentLinksService(
    config as never,
    { query } as never,
  );
  const token = () =>
    new URL(service.create(companyId, documentId)).pathname.split('/').pop()!;
  return { service, query, token };
}
it('crea acceso sin sesión limitado a los adjuntos de la empresa y documento firmados', async () => {
  const { service, query, token } = setup();
  const metadata = await service.metadata(token());
  expect(metadata).toEqual({
    name: 'soporte.pdf',
    mimeType: 'application/pdf',
    size: 5,
    expiresAt: expect.any(String),
  });
  expect(query).toHaveBeenCalledWith(expect.any(String), [
    companyId,
    documentId,
  ]);
  expect(query.mock.calls[0][0]).toContain('jsonb_build_object');
  expect(await service.file(token())).toMatchObject({
    name: 'soporte.pdf',
    dataBase64: 'JVBERi0=',
  });
});
it('rechaza tokens alterados y de sesión antes de consultar archivos', async () => {
  const { service, query, token } = setup();
  const signed = token();
  const [payload, signature] = signed.split('.');
  const changed = JSON.parse(Buffer.from(payload, 'base64url').toString());
  changed.companyId = documentId;
  await expect(
    service.file(
      Buffer.from(JSON.stringify(changed)).toString('base64url') +
        '.' +
        signature,
    ),
  ).rejects.toThrow('no es válido');
  await expect(service.file(signed + 'extra')).rejects.toThrow('no es válido');
  await expect(service.file('header.payload.signature')).rejects.toThrow(
    'no es válido',
  );
  expect(query).not.toHaveBeenCalled();
});
it('rechaza enlaces vencidos y permite generar uno nuevo al reenviar', async () => {
  jest.useFakeTimers();
  try {
    const { service, query, token } = setup();
    const old = token();
    jest.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 1);
    await expect(service.file(old)).rejects.toThrow('ha vencido');
    expect(query).not.toHaveBeenCalled();
    await expect(service.file(token())).resolves.toHaveProperty(
      'name',
      'soporte.pdf',
    );
  } finally {
    jest.useRealTimers();
  }
});
it('rechaza otro propósito aunque tenga una firma válida en el dominio de adjuntos', async () => {
  const { service, query } = setup();
  const payload = Buffer.from(
    JSON.stringify({
      purpose: 'session',
      companyId,
      documentId,
      expiresAt: Date.now() + 10000,
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update('jarvis-invoice-attachment-v1\0' + payload)
    .digest('base64url');
  await expect(service.file(payload + '.' + signature)).rejects.toThrow(
    'no es válido',
  );
  expect(query).not.toHaveBeenCalled();
});
it('no expone archivos borrados ni publica enlaces con una URL de aplicación inválida', async () => {
  const { service, query, token } = setup();
  query.mockResolvedValue([]);
  await expect(service.file(token())).rejects.toThrow('no está disponible');
  await expect(service.metadata(token())).rejects.toThrow('no está disponible');
  expect(() =>
    setup('javascript:alert(1)').service.create(companyId, documentId),
  ).toThrow('APP_PUBLIC_URL');
});
