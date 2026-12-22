import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { mapNextPymeJsonToPurchaseDownload } from '../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper';
import { PurchaseNextpymeLimiter } from '../purchases/purchase-nextpyme-limiter';
import type { InvoiceApiPrincipal } from './invoice-api-keys.service';
import { InvoiceApiError } from './invoice-api.error';
import { mapInvoiceXmlToPurchaseInvoiceDownload } from '../electronic-document/mappers/invoice-xml-to-purchase-invoice-download.mapper';

type InvoiceLookupResult = {
  success: boolean;
  data: Omit<ReturnType<typeof mapNextPymeJsonToPurchaseDownload>, 'id'>;
  requestId: string;
};

const nit = (value: string | null | undefined) =>
  String(value ?? '')
    .split('-')[0]
    .replace(/\D/g, '');

@Injectable()
export class ExternalInvoiceApiService {
  private readonly limiter: PurchaseNextpymeLimiter;
  private readonly logger = new Logger('InvoiceApi');
  constructor(
    private readonly db: DataSource,
    private readonly provider: NextPymeApiClient,
  ) {
    this.limiter = new PurchaseNextpymeLimiter(db);
  }

  async lookupDemo(cufe: string, requestId: string) {
    return this.lookup(await this.demoPrincipal(), cufe, requestId);
  }

  async lookupDemoXml(cufe: string, requestId: string) {
    return this.lookup(await this.demoPrincipal(), cufe, requestId, 'xml');
  }

  private async demoPrincipal(): Promise<InvoiceApiPrincipal> {
    if (process.env.INVOICE_API_DEMO_ENABLED === 'false')
      throw new InvoiceApiError(503, 'SERVICE_UNAVAILABLE', 'La demo de consulta no esta disponible.');
    const companies = await this.db.query(
      `SELECT id,nit,next_pyme_token AS credential FROM companies
       WHERE nit=$1 AND is_demo=false AND NULLIF(trim(next_pyme_token),'') IS NOT NULL LIMIT 2`,
      ['902086460'],
    );
    if (companies.length !== 1)
      throw new InvoiceApiError(503, 'SERVICE_UNAVAILABLE', 'La empresa Jarvis no tiene disponible el servicio de consulta.');
    const company = companies[0];
    return { keyId: 'jarvis-demo', companyId: company.id, nit: company.nit, credential: company.credential };
  }

  lookup(principal: InvoiceApiPrincipal, cufe: string, requestId: string): Promise<InvoiceLookupResult>;
  lookup(principal: InvoiceApiPrincipal, cufe: string, requestId: string, format: 'xml'): Promise<string>;
  async lookup(
    principal: InvoiceApiPrincipal,
    cufe: string,
    requestId: string,
    format?: 'xml',
  ) {
    const startedAt = Date.now();
    try {
      if (!principal.credential?.trim())
        throw new InvoiceApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de consulta no está configurado para esta empresa.',
        );
      const permit = await this.limiter.take();
      if (!permit.allowed)
        throw new InvoiceApiError(
          429,
          'SERVICE_BUSY',
          'Hay consultas en curso. Intenta nuevamente después de la espera indicada.',
          Math.max(1, Math.ceil(permit.retryAfterMs / 1000)),
        );
      let xml: string | undefined;
      let document: ReturnType<typeof mapNextPymeJsonToPurchaseDownload>;
      try {
        if (format === 'xml') {
          xml = await this.provider.getInvoiceXmlByCufe(cufe, principal.credential);
          document = mapInvoiceXmlToPurchaseInvoiceDownload(xml, cufe, cufe, true);
        } else {
          const data = await this.provider.getPurchaseInvoiceDataByCufe(cufe, principal.credential);
          document = mapNextPymeJsonToPurchaseDownload(data, cufe, cufe);
        }
      } catch (error) {
        if (
          error instanceof NextPymeXmlDownloadError &&
          error.upstreamStatus === 429
        )
          await this.limiter.coolDown(Math.max(60000, error.retryAfterMs));
        throw error;
      } finally {
        await this.limiter.release(permit.leaseId!);
      }
      const ownNit = nit(principal.nit);
      if (
        !ownNit ||
        ![
          document.issuer?.documentNumber,
          document.buyer?.documentNumber,
        ].some((value) => nit(value == null ? '' : String(value)) === ownNit)
      ) {
        throw new InvoiceApiError(
          404,
          'INVOICE_NOT_FOUND',
          'No se encontró una factura disponible para esta empresa.',
        );
      }
      const { id: _id, ...invoice } = document;
      this.logger.log(
        JSON.stringify({
          requestId,
          keyId: principal.keyId,
          companyId: principal.companyId,
          status: 200,
          durationMs: Date.now() - startedAt,
        }),
      );
      return format === 'xml' ? xml! : { success: true, data: invoice, requestId };
    } catch (error) {
      if (error instanceof InvoiceApiError) throw error;
      if (error instanceof NextPymeXmlDownloadError) {
        if (error.upstreamStatus === 404)
          throw new InvoiceApiError(
            404,
            'INVOICE_NOT_FOUND',
            'No se encontró una factura disponible para esta empresa.',
          );
        if (error.upstreamStatus === 422)
          throw new InvoiceApiError(
            422,
            'UNSUPPORTED_DOCUMENT',
            'El CUFE no corresponde a una factura electrónica de venta.',
          );
        if ([401, 402, 403, 429].includes(error.upstreamStatus ?? 0))
          throw new InvoiceApiError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de consulta no está disponible temporalmente.',
            Math.max(60, Math.ceil(error.retryAfterMs / 1000)),
          );
      }
      throw new InvoiceApiError(
        502,
        'INVOICE_QUERY_FAILED',
        'No fue posible obtener una respuesta válida para esta factura.',
      );
    }
  }
}
