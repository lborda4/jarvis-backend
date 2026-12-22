import { Body, Controller, Header, HttpCode, Post, Req, Res, UseFilters } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import { Public } from '../auth/decorators/public.decorator';
import { ExternalInvoiceApiService } from './external-invoice-api.service';
import { InvoiceApiExceptionFilter } from './invoice-api-exception.filter';
import { InvoiceLookupDto, parseInvoiceLookup } from './invoice-api.dto';
import { InvoiceApiError } from './invoice-api.error';
import type { InvoiceApiRequest } from './invoice-api-key.guard';

@ApiTags('Facturas demo')
@Controller('api/v1/demo/invoices')
@Public()
@UseFilters(InvoiceApiExceptionFilter)
export class ExternalInvoiceDemoController {
  constructor(private readonly service: ExternalInvoiceApiService) {}

  @Post('xml')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Demo sin API key: descargar el XML original de una factura de Jarvis' })
  @ApiBody({ type: InvoiceLookupDto })
  async xml(@Body() input: unknown, @Req() request: InvoiceApiRequest, @Res() response: Response) {
    request.invoiceRequestId = randomUUID();
    response.setHeader('X-Request-Id', request.invoiceRequestId);
    if (process.env.NODE_ENV === 'production' && !request.secure)
      throw new InvoiceApiError(400, 'HTTPS_REQUIRED', 'Esta API requiere HTTPS.');
    const { cufe } = parseInvoiceLookup(input);
    const xml = await this.service.lookupDemoXml(cufe, request.invoiceRequestId);
    response.setHeader('Content-Disposition', `attachment; filename="factura-${cufe}.xml"`);
    response.type('application/xml').send(xml);
  }

  @Post('lookup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Demo sin API key: consultar una factura de Jarvis por CUFE' })
  @ApiBody({ type: InvoiceLookupDto })
  lookup(@Body() input: unknown, @Req() request: InvoiceApiRequest, @Res({ passthrough: true }) response: Response) {
    request.invoiceRequestId = randomUUID();
    response.setHeader('X-Request-Id', request.invoiceRequestId);
    if (process.env.NODE_ENV === 'production' && !request.secure)
      throw new InvoiceApiError(400, 'HTTPS_REQUIRED', 'Esta API requiere HTTPS.');
    return this.service.lookupDemo(parseInvoiceLookup(input).cufe, request.invoiceRequestId);
  }
}
