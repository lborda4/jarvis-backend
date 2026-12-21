import { HttpException } from '@nestjs/common';

export class InvoiceApiError extends HttpException {
  constructor(
    status: number,
    code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super({ code, message }, status);
  }
}
