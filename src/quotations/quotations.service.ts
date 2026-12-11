import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';
import { ResendMailService } from '../auth/services/resend-mail.service';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../auth/enums/user-role.enum';
import { quotationEmail } from './quotation-email';

@Injectable()
export class QuotationsService {
  private readonly jobs = new Map<string, { at: number; result: Promise<{ sent: true }> }>();
  constructor(private readonly mail: ResendMailService) {}

  async email(user: AuthenticatedUser, input: unknown): Promise<{ sent: true }> {
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.ADVISOR) throw new ForbiddenException('Solo administración y comerciales pueden enviar cotizaciones.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('La cotización no es válida.');
    const request = input as Record<string, unknown>;
    const text = (key: string, max: number, required = false) => {
      const value = request[key];
      if (typeof value !== 'string' || value.length > max || (required && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new BadRequestException(`Revisa el campo ${key} de la cotización.`);
      return value.trim();
    };
    const recipient = text('recipient', 150, true);
    const quotationNumber = text('quotationNumber', 60, true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || /[\r\n]/.test(quotationNumber)) throw new BadRequestException('Revisa el correo y el número de cotización.');
    const clientName = text('clientName', 180, true), advisorName = text('advisorName', 120), message = text('message', 3000);
    const requestId = text('requestId', 36, true);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw new BadRequestException('La solicitud de envío no es válida.');
    const total = request.total;
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0 || total > 1e16) throw new BadRequestException('El total de la cotización no es válido.');
    const encoded = request.pdfBase64;
    if (typeof encoded !== 'string' || !encoded.length || encoded.length > 7_000_000 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new BadRequestException('Adjunta un PDF válido de hasta 5 MB.');
    const pdf = Buffer.from(encoded, 'base64');
    if (pdf.length > 5 * 1024 * 1024 || pdf.subarray(0, 5).toString() !== '%PDF-' || !pdf.subarray(-1024).toString().includes('%%EOF')) throw new BadRequestException('El adjunto debe ser una cotización en PDF de hasta 5 MB.');
    const fingerprint = createHash('sha256').update(JSON.stringify([recipient, clientName, quotationNumber, advisorName, message, total, encoded])).digest('hex').slice(0, 32);
    const key = `quotation-${user.userId}-${requestId}-${fingerprint}`;
    for (const [id, job] of this.jobs) if (Date.now() - job.at > 23 * 60 * 60 * 1000) this.jobs.delete(id);
    const previous = this.jobs.get(key);
    if (previous) return previous.result;
    if (this.jobs.size >= 500) throw new ServiceUnavailableException('Hay muchos envíos en curso. Intenta nuevamente más tarde.');
    const filename = `Cotizacion-${quotationNumber}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
    const operation = this.mail.sendDocumentWithAttachments([recipient], quotationEmail({ clientName, quotationNumber, advisorName, message, total }), [{ filename, content: encoded }], key).then(sent => {
      if (!sent) throw new ServiceUnavailableException('No se pudo confirmar el envío de la cotización. Intenta nuevamente.');
      return { sent: true as const };
    });
    this.jobs.set(key, { at: Date.now(), result: operation });
    try { return await operation; } catch (error) { this.jobs.delete(key); throw error; }
  }
}
