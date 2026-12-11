import { UserRole } from '../auth/enums/user-role.enum';
import { QuotationsService } from './quotations.service';
import { quotationEmail } from './quotation-email';

const request = { requestId: '11111111-1111-4111-8111-111111111111', recipient: 'cliente@example.test', clientName: 'Cliente', quotationNumber: 'JAR-001', advisorName: 'Asesor', total: 139900, message: 'Gracias por tu interés.', pdfBase64: Buffer.from('%PDF-1.4\nfixture\n%%EOF').toString('base64') };
const user = { userId: 'commercial', email: 'comercial@example.test', role: UserRole.ADVISOR };
function setup() { const mail = { sendDocumentWithAttachments: jest.fn().mockResolvedValue(true) }; return { mail, service: new QuotationsService(mail as never) }; }
it.each([UserRole.ADMIN, UserRole.ADVISOR])('envía la plantilla con el PDF por el servicio Jarvis para %s', async role => {
  const { mail, service } = setup();
  await expect(service.email({ ...user, role }, request)).resolves.toEqual({ sent: true });
  expect(mail.sendDocumentWithAttachments).toHaveBeenCalledWith([request.recipient], expect.objectContaining({ subject: 'JARVIS · Cotización JAR-001' }), [{ filename: 'Cotizacion-JAR-001.pdf', content: request.pdfBase64 }], expect.stringContaining('quotation-commercial-'));
});
it('rechaza usuarios clientes antes de llamar al correo', async () => {
  const { mail, service } = setup();
  await expect(service.email({ ...user, role: UserRole.USER }, request)).rejects.toThrow('Solo administración');
  expect(mail.sendDocumentWithAttachments).not.toHaveBeenCalled();
});
it.each([{ recipient: 'invalido' }, { pdfBase64: Buffer.from('<html>error</html>').toString('base64') }, { pdfBase64: '%%%=' }, { total: -1 }, { total: Infinity }, { requestId: 'invalid' }, { message: 'a'.repeat(3001) }, { quotationNumber: 'JAR\nBcc: hidden' }])('valida el correo, metadatos y adjunto: %j', async changes => {
  const { mail, service } = setup(); await expect(service.email(user, { ...request, ...changes })).rejects.toThrow(); expect(mail.sendDocumentWithAttachments).not.toHaveBeenCalled();
});
it('no duplica clics ni reintentos con la misma solicitud y cotización', async () => {
  const { mail, service } = setup();
  await Promise.all([service.email(user, request), service.email(user, request)]);
  await service.email(user, request);
  expect(mail.sendDocumentWithAttachments).toHaveBeenCalledTimes(1);
});
it('mantiene la misma clave al reintentar un correo no confirmado y nunca informa éxito falso', async () => {
  const { mail, service } = setup(); mail.sendDocumentWithAttachments.mockResolvedValueOnce(false);
  await expect(service.email(user, request)).rejects.toThrow('No se pudo confirmar');
  await service.email(user, request);
  expect(mail.sendDocumentWithAttachments.mock.calls[0][3]).toBe(mail.sendDocumentWithAttachments.mock.calls[1][3]);
});
it('escapa los datos del cliente y el mensaje en el HTML de la plantilla', () => {
  const template = quotationEmail({ ...request, clientName: '<img onerror=alert(1)>', message: '<script>contenido</script>' });
  expect(template.html).not.toContain('<script>'); expect(template.html).toContain('&lt;script&gt;');
  expect(template.html).toContain('PDF'); expect(template.text).toContain('139.900');
});
