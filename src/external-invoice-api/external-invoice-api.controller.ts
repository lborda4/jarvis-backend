import {
  Body,
  Controller,
  Header,
  HttpCode,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { ExternalInvoiceApiService } from './external-invoice-api.service';
import {
  InvoiceApiKeyGuard,
  type InvoiceApiRequest,
} from './invoice-api-key.guard';
import { InvoiceApiExceptionFilter } from './invoice-api-exception.filter';
import { InvoiceLookupDto, parseInvoiceLookup } from './invoice-api.dto';

@ApiTags('Facturas')
@ApiSecurity('jarvisApiKey')
@Controller('api/v1/invoices')
@Public()
@UseGuards(InvoiceApiKeyGuard)
@UseFilters(InvoiceApiExceptionFilter)
export class ExternalInvoiceApiController {
  constructor(private readonly service: ExternalInvoiceApiService) {}

  @Post('xml')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Descargar el XML original de una factura por CUFE' })
  @ApiBody({ type: InvoiceLookupDto })
  async xml(@Body() input: unknown, @Req() request: InvoiceApiRequest, @Res() response: Response) {
    response.setHeader('X-Request-Id', request.invoiceRequestId);
    const { cufe } = parseInvoiceLookup(input);
    const xml = await this.service.lookup(request.invoiceApi, cufe, request.invoiceRequestId, 'xml');
    response.setHeader('Content-Disposition', `attachment; filename="factura-${cufe}.xml"`);
    response.type('application/xml').send(xml);
  }

  @Post('lookup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary: 'Consultar una factura por CUFE',
    description:
      'Consulta de solo lectura. La factura debe pertenecer a la empresa autorizada por la API key.',
  })
  @ApiBody({ type: InvoiceLookupDto })
  @ApiResponse({
    status: 200,
    description:
      'Factura consultada: success, data y requestId. Incluye emisor, adquirente, productos, impuestos y totales.',
  })
  @ApiResponse({ status: 400, description: 'Solicitud inválida.' })
  @ApiResponse({
    status: 401,
    description: 'API key inválida, vencida o revocada.',
  })
  @ApiResponse({
    status: 404,
    description: 'Factura no disponible para esta empresa.',
  })
  @ApiResponse({
    status: 422,
    description: 'El documento no es una factura electrónica de venta.',
  })
  @ApiResponse({
    status: 429,
    description: 'Límite de uso o servicio ocupado. Respetar Retry-After.',
  })
  @ApiResponse({
    status: 502,
    description: 'No se pudo obtener una factura válida.',
  })
  @ApiResponse({
    status: 503,
    description: 'Servicio temporalmente no disponible.',
  })
  lookup(
    @Body() input: unknown,
    @Req() request: InvoiceApiRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('X-Request-Id', request.invoiceRequestId);
    return this.service.lookup(
      request.invoiceApi,
      parseInvoiceLookup(input).cufe,
      request.invoiceRequestId,
    );
  }
}
