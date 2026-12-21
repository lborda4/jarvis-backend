import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import { InvoiceApiError } from './invoice-api.error';
import type { InvoiceApiRequest } from './invoice-api-key.guard';

@Catch()
export class InvoiceApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('InvoiceApi');
  catch(error: unknown, host: ArgumentsHost) {
    const request = host.switchToHttp().getRequest<InvoiceApiRequest>();
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = request.invoiceRequestId ?? randomUUID();
    const known = error instanceof InvoiceApiError;
    const status = known
      ? error.getStatus()
      : error instanceof BadRequestException
        ? 400
        : 500;
    const body = known
      ? (error.getResponse() as { code: string; message: string })
      : {
          code: status === 400 ? 'INVALID_REQUEST' : 'INTERNAL_ERROR',
          message:
            status === 400
              ? 'Envía únicamente un CUFE válido de 96 caracteres hexadecimales.'
              : 'No fue posible procesar la consulta.',
        };
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Request-Id', requestId);
    if (known && error.retryAfterSeconds)
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
    // Only operational metadata; never credentials, provider messages or invoice contents.
    this.logger.warn(
      JSON.stringify({
        requestId,
        keyId: request.invoiceApi?.keyId,
        status,
        code: body.code,
      }),
    );
    response.status(status).json({ success: false, error: body, requestId });
  }
}
