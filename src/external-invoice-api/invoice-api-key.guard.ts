import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'crypto';
import { InvoiceApiError } from './invoice-api.error';
import {
  InvoiceApiKeysService,
  type InvoiceApiPrincipal,
} from './invoice-api-keys.service';

export type InvoiceApiRequest = Request & {
  invoiceApi: InvoiceApiPrincipal;
  invoiceRequestId: string;
};

@Injectable()
export class InvoiceApiKeyGuard implements CanActivate {
  constructor(private readonly keys: InvoiceApiKeysService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<InvoiceApiRequest>();
    request.invoiceRequestId = randomUUID();
    if (process.env.NODE_ENV === 'production' && !request.secure)
      throw new InvoiceApiError(
        400,
        'HTTPS_REQUIRED',
        'Esta API requiere HTTPS.',
      );
    request.invoiceApi = await this.keys.authenticate(
      request.headers['x-api-key'],
    );
    return true;
  }
}
