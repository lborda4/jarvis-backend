import { certificateRejectionReason, certificateResponseDiagnostic } from './nextpyme-certificate-diagnostic';
import { invoiceResponseForLog } from './nextpyme-invoice-response-log';
import { installSharedDemoTransport } from './shared-demo-http';
import { SharedDemoTransport } from './shared-demo-transport';
import { radianResponseForLog } from './nextpyme-radian-response-log';
import { radianProviderDiagnostic } from './nextpyme-radian-diagnostic';
import { parseInvoiceRadianStatus, type InvoiceRadianStatus } from './nextpyme-radian-status';
import { parseJarvisCertificateTerm, type JarvisCertificateTerm } from '../../../plan/jarvis-certificate-term';
import { parseRadianEventResult, type RadianEventResult } from './nextpyme-radian-result';
import { extractNextPymeInvoiceXml } from './nextpyme-invoice-xml.helper';
import { NotSalesInvoiceError, isNotSalesInvoiceMessage } from './not-sales-invoice.error';
import { NextPymeXmlDownloadError, nextpymeRetryAfterMs } from './nextpyme-xml-download.error';
import { JarvisDianRejectionException } from '../helpers/jarvis-dian-rejection.exception';
import { JarvisDocumentRejectionException } from '../helpers/jarvis-document-rejection.exception';
import {
  BadGatewayException,
  Injectable,
  Optional,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { firstValueFrom } from 'rxjs';
import { AppConfiguration } from '../../../config/configuration';
import {
  collectRecords,
  findInRecord,
  normalizeRecordKey,
  normalizeRecordValue,
  UnknownRecord,
} from './nextpyme-record-scan.helper';
import { parseDianValidationResult } from './nextpyme-dian-validation.helper';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { mapInvoiceXmlToPurchaseInvoiceDownload } from '../../../electronic-document/mappers/invoice-xml-to-purchase-invoice-download.mapper';

export type NextPymePayrollResolutionPayload = {
  type_document_id: 9 | 10; prefix: 'NI' | 'NA'; from: number; to: number;
} & Partial<Pick<NextPymeConfigResolutionPayload, 'resolution' | 'resolution_date' | 'technical_key' | 'date_from' | 'date_to' | 'generated_to_date'>>;

export interface NextPymePayrollResolution {
  configuration?: Partial<Pick<NextPymeConfigResolutionPayload, 'resolution' | 'resolution_date' | 'technical_key' | 'date_from' | 'date_to' | 'generated_to_date'>>;
  typeDocumentId: number; prefix: string; from: number; to: number; nextConsecutive: number | null;
}

export interface NextPymeMasterRow {
  id: number;
  name: string;
  code?: string | null;
  description?: string | null;
  [key: string]: unknown;
}

/** type_document_id de una resolución que vino en el sobre DIAN
 * (GetNumberingRangeResponse), donde ese dato no existe: ahí la DIAN
 * identifica cada rango por prefijo, no por el tipo de documento de
 * NextPyme. Sirve para que `find(type_document_id === X)` no la confunda
 * nunca con una resolución de tipo conocido. */
export const NEXTPYME_UNKNOWN_TYPE_DOCUMENT_ID = 0;

export interface NextPymeResolution {
  id: number;
  /** NEXTPYME_UNKNOWN_TYPE_DOCUMENT_ID cuando la respuesta no lo trae. */
  type_document_id: number;
  prefix: string;
  number: number;
  next_consecutive?: string;
  from?: number;
  to?: number;
  resolution?: string;
  resolution_date?: string;
  technical_key?: string;
  date_from?: string;
  date_to?: string;
  /** true si date_from/date_to vienen de ValidDate* de GetNumberingRange.
   * La lista propia de NextPyme a menudo trae la vigencia ya configurada
   * (y desfasada del ABS); usarla en el PUT dispara DSAB07b/DSAB08b. */
  dianVigency?: boolean;
  type_document?: {
    id: number;
    name: string;
    code?: string;
    prefix?: string;
  };
}

export interface NextPymeConfigResolutionPayload {
  type_document_id: number;
  prefix: string;
  resolution: string;
  resolution_date: string;
  /** Documento soporte no lleva clave técnica (la DIAN no se la asigna). */
  technical_key?: string;
  from: number;
  to: number;
  generated_to_date?: number;
  date_from: string;
  date_to: string;
}

export interface NextPymeSupportDocumentCreatePayload {
  idcurrency?: string;
  calculationrate?: string;
  calculationratedate?: string;
  /** NextPyme catalog ID 24: non-resident supplier (DIAN CustomizationID 11). */
  type_operation_id?: number;
  type_document_id: number;
  number: number;
  date?: string;
  time?: string;
  prefix?: string;
  notes?: string;
  type_currency_id?: number;
  seller: {
    identification_number: number | string;
    merchant_registration?: string;
    postal_zone_code?: string;
    dv?: number | string;
    name: string;
    phone?: string;
    address?: string;
    email?: string;
    type_document_identification_id: number;
    type_organization_id: number;
    municipality_id: number;
    type_liability_id: number;
    type_regime_id: number;
  };
  payment_form?: {
    payment_form_id: number;
    payment_method_id: number;
    payment_due_date?: string;
    duration_measure?: string | number;
  };
  legal_monetary_totals: {
    line_extension_amount: string;
    tax_exclusive_amount: string;
    tax_inclusive_amount: string;
    payable_amount: string;
    allowance_total_amount?: string;
    charge_total_amount?: string;
    pre_paid_amount?: number | string;
  };
  tax_totals?: Array<{
    tax_id: number;
    tax_amount: string;
    taxable_amount: string;
    percent: string;
  }>;
  invoice_lines: Array<{
    unit_measure_id: number;
    invoiced_quantity: number | string;
    line_extension_amount: number | string;
    free_of_charge_indicator: boolean;
    description: string;
    code: string;
    type_item_identification_id: number;
    price_amount: number | string;
    base_quantity: number | string;
    type_generation_transmition_id?: number;
    start_date?: string;
    tax_totals?: Array<{
      tax_id: number;
      tax_amount: string;
      taxable_amount: string;
      percent: string;
    }>;
  }>;
}

export interface NextPymeInvoiceCreatePayload {
  type_document_id: number;
  number: number;
  order_reference?: { id_order: string; issue_date_order: string };
  actividadeconomica?: string;
  resolution_number?: string;
  date?: string;
  time?: string;
  prefix?: string;
  notes?: string;
  head_note?: string;
  foot_note?: string;
  type_currency_id?: number;
  customer: {
    identification_number: number | string;
    dv?: number | string;
    name: string;
    phone?: string;
    address?: string;
    email?: string;
    merchant_registration?: string;
    type_document_identification_id: number;
    type_organization_id: number;
    municipality_id: number;
    type_liability_id: number;
    type_regime_id: number;
  };
  payment_form?: {
    payment_form_id: number;
    payment_method_id: number;
    payment_due_date?: string;
    duration_measure?: string | number;
  };
  allowance_charges?: Array<{
    discount_id: number;
    charge_indicator: boolean;
    allowance_charge_reason: string;
    amount: string;
    base_amount: string;
  }>;
  legal_monetary_totals: {
    line_extension_amount: string;
    tax_exclusive_amount: string;
    tax_inclusive_amount: string;
    payable_amount: string;
    allowance_total_amount?: string;
    charge_total_amount?: string;
    pre_paid_amount?: number | string;
  };
  tax_totals?: Array<{
    tax_id: number;
    tax_amount: string;
    taxable_amount: string;
    percent: string;
  }>;
  invoice_lines: Array<{
    unit_measure_id: number;
    invoiced_quantity: number | string;
    line_extension_amount: number | string;
    free_of_charge_indicator: boolean;
    description: string;
    notes?: string;
    code: string;
    type_item_identification_id: number;
    price_amount: number | string;
    base_quantity: number | string;
    tax_totals?: Array<{
      tax_id: number;
      tax_amount: string;
      taxable_amount: string;
      percent: string;
    }>;
  }>;
}

export interface NextPymeSendEmailPayload {
  annexes?: Array<{ document: string; extension: string }>;
  prefix: string;
  number: string;
  base64graphicrepresentation?: string;
  showacceptrejectbuttons?: boolean;
  html_buttons?: string;
  html_header?: string;
  html_body?: string;
  html_footer?: string;
  alternate_email?: string;
  send_email_cc_list_as_email_cc?: boolean;
  email_cc_list?: Array<{ email: string }>;
}

export interface NextPymeInvoiceQueryParty {
  identification_number?: string | number;
  name?: string;
  address?: string;
  department?: string;
  city?: string;
  phone?: string;
  email?: string;
  code?: string;
  type_identification?: string | number;
  municipality?: {
    name?: string;
    code?: string;
    department?: {
      name?: string;
      code?: string;
    };
  };
}

export interface NextPymeInvoiceQueryLineTax {
  tax_id?: number;
  tax_code?: string;
  tax_name?: string;
  /** Base gravable; el valor del impuesto viene en tax_amount. */
  amount?: string | number;
  tax_amount?: string | number;
  taxable_amount?: string | number;
  percent?: string | number;
}

export interface NextPymeInvoiceQueryLineAllowanceCharge {
  discount_id?: string;
  charge_indicator?: string | boolean;
  allowance_charge_reason?: string;
  amount?: string | number;
  base_amount?: string | number;
}

export interface NextPymeInvoiceQueryLine {
  invoiced_quantity?: string | number;
  line_extension_amount?: string | number;
  free_of_charge_indicator?: string | boolean;
  description?: string;
  code?: string;
  price_amount?: string | number;
  base_quantity?: string | number;
  tax_totals?: NextPymeInvoiceQueryLineTax[];
  allowance_charges?: NextPymeInvoiceQueryLineAllowanceCharge[];
}

export interface NextPymeInvoiceQueryResult {
  type_document_id?: number;
  prefix?: string;
  number?: string | number;
  date?: string;
  time?: string;
  resolution?: string;
  notes?: string;
  seller: NextPymeInvoiceQueryParty;
  customer?: NextPymeInvoiceQueryParty;
  payment_form?: {
    payment_form_id?: string | number;
    payment_method_id?: string | number;
    payment_due_date?: string;
    duration_measure?: string | number;
  };
  legal_monetary_totals: {
    line_extension_amount?: string | number;
    tax_exclusive_amount?: string | number;
    tax_inclusive_amount?: string | number;
    allowance_total_amount?: string | number;
    charge_total_amount?: string | number;
    payable_amount?: string | number;
  };
  /** Impuestos totales a nivel de factura (no por línea) — la fuente
   * correcta para el IVA del documento, evita duplicar cuando hay
   * varias líneas. */
  tax_totals?: NextPymeInvoiceQueryLineTax[];
  /** Retenciones SUGERIDAS por el vendedor a nivel de factura — mismo nivel
   * que tax_totals, un elemento por tipo de retención (ReteIVA/
   * ReteFuente-ReteRenta/ReteICA). `tax_code` es el código DIAN estable
   * (05=ReteIVA, 06=ReteFuente/ReteRenta, 07=ReteICA — confirmado contra
   * datos reales); `tax_name` es un texto libre que varía (ej. "ReteRenta"
   * vs "ReteFuente" para el mismo código 06), así que el mapeo a tipo debe
   * hacerse por `tax_code`, nunca por `tax_name`. */
  with_holding_tax_totals?: Array<{
    tax_code?: string;
    tax_name?: string;
    tax_amount?: string | number;
    percent?: string | number;
    amount?: string | number;
  }>;
  invoice_lines: NextPymeInvoiceQueryLine[];
}

type NextPymeAttemptOutcome =
  | { outcome: 'found'; data: NextPymeInvoiceQueryResult }
  | { outcome: 'not_found' }
  | { outcome: 'error'; message: string; status?: number; retryable: boolean };

/** `attempts`/`retryDelayMs` van en las tres variantes (no solo 'error')
 * porque una fila puede fallar en el intento 1 pero encontrarse recién en
 * el 3 — para medir cuánto del tiempo de la fase NextPyme de un lote es
 * trabajo real vs. espera de backoff, hace falta saberlo también cuando el
 * resultado final fue 'found'/'not_found'. */
interface NextPymeLookupMetrics {
  /** Intentos HTTP realizados (1 = sin reintentos). */
  attempts: number;
  /** Tiempo total dormido en backoff entre reintentos — no incluye el
   * tiempo de la llamada HTTP en sí. */
  retryDelayMs: number;
}

export type NextPymeInvoiceLookupResult = NextPymeLookupMetrics &
  NextPymeAttemptOutcome;

const LOG_PREVIEW_LIMIT = 4000;

/** Códigos que indican un problema con la solicitud misma (CUFE no
 * existente, request mal formado, token inválido) — reintentar no cambia
 * el resultado, así que se falla directo en vez de gastar tiempo en
 * reintentos que van a volver a fallar igual. */
const NON_RETRYABLE_HTTP_STATUS = new Set([400, 401, 404]);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Backoff exponencial para los reintentos de una consulta a NextPyme:
 * intento 1 → 1s, intento 2 → 3s, intento 3 → 9s, etc. */
function computeRetryDelayMs(attempt: number): number {
  return 1000 * 3 ** (attempt - 1);
}

export class NextPymePackageRejectedException extends BadGatewayException {}

@Injectable()
export class NextPymeApiClient {
  private readonly logger = new Logger(NextPymeApiClient.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    @Optional() demoTransport?: SharedDemoTransport,
  ) { installSharedDemoTransport(httpService, demoTransport); }

  /** NextPyme certificates-listing accepts GET (POST returns 405). Never log its response (contains P12 passwords). */
  async getCertificateTerm(companyNit: string, companyToken: string): Promise<JarvisCertificateTerm> {
    const token = this.requireToken(companyToken);
    const nit = String(companyNit ?? '').trim().split('-')[0].replace(/[.\s]/g, '');
    if (!/^\d{5,15}$/.test(nit)) throw new BadGatewayException({ message: 'El NIT de la empresa no es válido para consultar su certificado digital.', certificateReason: 'INVALID_NIT' });
    let responseStatus: number | undefined;
    let rejectionReason: string | undefined;
    let diagnostic: ReturnType<typeof certificateResponseDiagnostic> | undefined;
    try {
      const response = await firstValueFrom(this.httpService.get<unknown>(`${this.getBaseUrl()}/certificates-listing/${nit}`, {
        headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true,
      }));
      responseStatus = response.status;
      if (response.status < 200 || response.status >= 300) throw new Error('Certificate lookup rejected');
      if (response.data && typeof response.data === 'object' && 'success' in response.data && response.data.success === false) rejectionReason = certificateRejectionReason(response.data);
      try { return parseJarvisCertificateTerm(response.data); }
      catch (error) { diagnostic = certificateResponseDiagnostic(response.data); throw error; }
    } catch (error) {
      const reason = responseStatus === undefined ? 'network-error' : responseStatus < 200 || responseStatus >= 300 ? 'http-error' : rejectionReason ? 'provider-rejected' : 'invalid-certificate';
      // Never log the response: certificates-listing can include P12 passwords.
      this.logger.warn(`[certificate] nit=${nit} status=${responseStatus ?? 'none'} reason=${reason}${diagnostic ? ' detail=' + JSON.stringify(diagnostic) : ''}`);
      const certificateReason = responseStatus === undefined ? 'NETWORK_ERROR'
        : responseStatus === 401 || responseStatus === 403 ? 'AUTHORIZATION'
        : responseStatus === 404 ? 'NOT_FOUND'
        : responseStatus < 200 || responseStatus >= 300 ? 'HTTP_ERROR' : rejectionReason ?? 'INVALID_RESPONSE';
      throw new BadGatewayException({ message: 'No se pudo consultar la vigencia del certificado digital.', certificateReason, upstreamStatus: responseStatus });
    }
  }

  /** The issuer belongs to the authenticated company, not to invoice.customer. */
  async getIssuerTaxConfiguration(companyToken: string): Promise<{
    identificationNumber: string | null; typeRegimeId: number | null; ciiu: string | null;
  }> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.get<{
        success?: boolean; data?: { identification_number?: unknown; type_regime_id?: unknown; ciiu?: unknown };
      }>(`${this.getBaseUrl()}/config/company`, {
        headers: this.buildAuthHeaders(token), timeout: 30000, validateStatus: () => true,
      }));
      if (response.status < 200 || response.status >= 300 || response.data?.success === false || !response.data?.data) {
        throw new BadGatewayException('No se pudieron verificar los datos tributarios del emisor para facturar.');
      }
      const data = response.data.data;
      const regimeId = Number(data.type_regime_id);
      return {
        identificationNumber: data.identification_number == null ? null : String(data.identification_number).trim(),
        typeRegimeId: Number.isSafeInteger(regimeId) && regimeId > 0 ? regimeId : null,
        ciiu: typeof data.ciiu === 'string' || typeof data.ciiu === 'number' ? String(data.ciiu).trim() || null : null,
      };
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException('No fue posible verificar los datos tributarios del emisor. Intenta nuevamente.');
    }
  }

  /** Read only: never return software PINs, tokens, SMTP data or raw company configuration. */
  async getPayrollIssuerConfiguration(companyToken: string): Promise<import('../../../payroll/payroll-issuer').PayrollIssuerConfiguration> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.get<{
        success?: boolean;
        data?: { identification_number?: unknown; payroll_type_environment_id?: unknown };
      }>(`${this.getBaseUrl()}/config/company`, {
        headers: this.buildAuthHeaders(token), timeout: 30000, validateStatus: () => true,
      }));
      if (response.status < 200 || response.status >= 300 || response.data?.success === false || !response.data?.data)
        throw new Error('configuration unavailable');
      const data = response.data.data;
      const present = (value: unknown) => (typeof value === 'string' || typeof value === 'number') && String(value).trim().length > 0;
      return {
        identificationNumber: present(data.identification_number) ? String(data.identification_number).trim() : null,
        ...([1, 2].includes(Number(data.payroll_type_environment_id))
          ? { payrollEnvironment: Number(data.payroll_type_environment_id) as 1 | 2 } : {}),
      };
    } catch {
      throw new BadGatewayException('No fue posible verificar la configuración de nómina de la empresa en NextPyme. Intenta nuevamente.');
    }
  }

  /** Cambia únicamente el ambiente de la empresa identificada por su token. */
  async configureProductionEnvironment(companyToken: string): Promise<void> {
    return this.configureBillingEnvironment(1, companyToken);
  }

  async configureBillingEnvironment(environment: 1 | 2, companyToken: string): Promise<void> {
    if (![1, 2].includes(environment)) throw new BadGatewayException('Ambiente de facturaci\u00f3n inv\u00e1lido.');
    const token = companyToken?.trim();
    if (!token) {
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado.',
      );
    }

    try {
      const response = await firstValueFrom(
        this.httpService.put<unknown>(
          `${this.getBaseUrl()}/config/environment`,
          { type_environment_id: environment },
          {
            headers: this.buildAuthHeaders(token),
            timeout: 30000,
            validateStatus: () => true,
          },
        ),
      );
      const data = response.data as { success?: boolean } | null;
      if (response.status < 200 || response.status >= 300 || data?.success === false) {
        throw new BadGatewayException(
          `NextPyme no permiti\u00f3 activar el ambiente de ${environment === 2 ? 'pruebas' : 'producci\u00f3n'}. Verifica el token de la empresa y vuelve a guardar la configuraci\u00f3n.`,
        );
      }
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      // No exponer errores Axios: pueden incluir Authorization y el token.
      throw new BadGatewayException(
        `No fue posible activar el ambiente de ${environment === 2 ? 'pruebas' : 'producci\u00f3n'} en NextPyme. Intenta guardar la configuraci\u00f3n nuevamente.`,
      );
    }
  }

  async fetchMasterTable(
    table: string,
    tokenOverride?: string,
  ): Promise<NextPymeMasterRow[]> {
    // Prioriza el token propio de la empresa (companies.next_pyme_token); si
    // no tiene uno configurado, se rechaza la operación.
    const token = this.requireToken(tokenOverride);
    const baseUrl = this.getBaseUrl();

    try {
      const response = await firstValueFrom(
        this.httpService.post<unknown>(
          `${baseUrl}/reports/master/database`,
          { tables: [{ table }] },
          {
            headers: this.buildAuthHeaders(token),
            timeout: 20000,
            validateStatus: () => true,
          },
        ),
      );

      this.logger.log(
        `[master:${table}] status=${response.status} respuesta=${this.preview(
          response.data,
        )}`,
      );

      if (response.status < 200 || response.status >= 300) {
        throw new BadGatewayException(
          `No se pudieron cargar los catálogos (código ${response.status}).`,
        );
      }

      const rows = this.parseMasterRows(response.data);

      this.logger.log(
        `[master:${table}] filas=${rows.length} muestra=${this.preview(
          rows.slice(0, 5),
        )}`,
      );

      return rows;
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      throw new BadGatewayException(
        'No fue posible cargar el catálogo solicitado. Intenta nuevamente.',
      );
    }
  }

  async getAssignedPackage(companyToken?: string): Promise<unknown> {
    return this.requestAssignedPackage(undefined, companyToken);
  }

  async assignDocumentPackage(payload: { user_identification_number: number; absolut_start_plan_date: string; absolut_documents: number }, companyToken?: string): Promise<unknown> {
    return this.requestAssignedPackage(payload, companyToken);
  }

  private async requestAssignedPackage(payload: { user_identification_number: number; absolut_start_plan_date: string; absolut_documents: number } | undefined, companyToken?: string): Promise<unknown> {
    const token = this.requireToken(companyToken);
    const options = { headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true };
    try {
      const url = this.getBaseUrl() + (payload ? '/plan/assign-package-user' : '/plan/infoplanuser');
      const response = await firstValueFrom(payload ? this.httpService.put<unknown>(url, payload, options) : this.httpService.get<unknown>(url, options));
      const operation = payload ? 'assign-package-user' : 'infoplanuser';
      this.logger.log(`[plan/${operation}] status=${response.status} respuesta=${this.preview(response.data).split(token).join('[REDACTED]')}`);
      if (response.status < 200 || response.status >= 300 || (response.data && typeof response.data === 'object' && (response.data as Record<string, unknown>).success === false)) {
        const detail = this.extractErrorMessage(response.data);
        const Failure = (response.status >= 400 && response.status < 500) || (response.data as { success?: boolean })?.success === false
          ? NextPymePackageRejectedException : BadGatewayException;
        throw new Failure(detail
          ? `NextPyme rechazó la operación de documentos (HTTP ${response.status}): ${detail.split(token).join('[REDACTED]')}`
          : `No se pudo completar la operación de documentos en NextPyme (HTTP ${response.status}).`);
      }
      return response.data;
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException(payload
        ? 'No se pudo confirmar la asignación con NextPyme. Consulta el saldo antes de volver a asignar documentos.'
        : 'No se pudo consultar el saldo de documentos en NextPyme. Intenta más tarde.');
    }
  }

  usesTestResolutionEndpoint(): boolean {
    const environment = (this.configService.get('app.nodeEnv', { infer: true }) ?? 'local').toLowerCase();
    return ['local', 'development', 'qa'].includes(environment);
  }

  /** Payroll ranges are API registrations, not DIAN invoice numbering-range authorizations. */
  async getConfiguredPayrollResolutions(companyToken: string): Promise<NextPymePayrollResolution[]> {
    const token = companyToken?.trim();
    if (!token) throw new ServiceUnavailableException('Configura el token de NextPyme de la empresa.');
    try {
      const response = await firstValueFrom(this.httpService.get<unknown>(`${this.getBaseUrl()}/reports/resolutions`, {
        headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true,
      }));
      const root = response.data as { success?: boolean; data?: unknown };
      const rows = Array.isArray(response.data) ? response.data : root?.data;
      if (response.status < 200 || response.status >= 300 || root?.success === false || !Array.isArray(rows))
        throw new Error('Invalid response');
      return rows.filter(row => row && typeof row === 'object' && [9, 10].includes(Number(row.type_document_id ?? row.type_document?.id)))
        .map(row => {
          const prefix = String(row.prefix ?? '').trim();
          const nextText = row.next_consecutive == null ? '' : String(row.next_consecutive).trim();
          const suffix = nextText.startsWith(prefix) ? nextText.slice(prefix.length) : nextText;
          const next = nextText ? (/^\d+$/.test(suffix) ? Number(suffix) : NaN) : Number(row.number);
          const configuration: NonNullable<NextPymePayrollResolution['configuration']> = {};
          for (const key of ['resolution', 'resolution_date', 'technical_key', 'date_from', 'date_to'] as const) {
            if (typeof row[key] === 'string') configuration[key] = row[key];
          }
          if (row.generated_to_date != null && Number.isSafeInteger(Number(row.generated_to_date)) && Number(row.generated_to_date) >= 0)
            configuration.generated_to_date = Number(row.generated_to_date);
          return { ...(Object.keys(configuration).length ? { configuration } : {}), typeDocumentId: Number(row.type_document_id ?? row.type_document?.id), prefix,
            from: Number(row.from), to: Number(row.to), nextConsecutive: Number.isSafeInteger(next) && next > 0 ? next : null };
        });
    } catch {
      throw new BadGatewayException('No se pudieron consultar las resoluciones de nómina registradas en NextPyme. Reintenta la consulta.');
    }
  }

  async configurePayrollResolution(payload: NextPymePayrollResolutionPayload, companyToken: string): Promise<void> {
    const token = companyToken?.trim();
    if (!token) throw new ServiceUnavailableException('Configura el token de NextPyme de la empresa.');
    try {
      const response = await firstValueFrom(this.httpService.put<unknown>(`${this.getBaseUrl()}/config/resolution`, payload, {
        headers: this.buildAuthHeaders(token), timeout: 30000, validateStatus: () => true,
      }));
      if (response.status < 200 || response.status >= 300 || (response.data as { success?: boolean })?.success === false)
        throw new Error('Registration failed');
    } catch {
      throw new BadGatewayException(`NextPyme no permitió registrar el rango ${payload.prefix}. Vuelve a consultar su configuración.`);
    }
  }

  async listResolutions(
    idSoftware: string,
    companyToken?: string,
  ): Promise<NextPymeResolution[]> {
    const testEnvironment = this.usesTestResolutionEndpoint();
    const token = this.requireToken(companyToken);
    const softwareId = idSoftware?.trim();
    if (!testEnvironment && !softwareId) {
      throw new ServiceUnavailableException(
        'La empresa no tiene IDSoftware configurado.',
      );
    }

    const baseUrl = this.getBaseUrl();
    const endpoint = testEnvironment ? 'reports/resolutions' : 'numbering-range';
    const body = testEnvironment ? '' : { IDSoftware: softwareId };

    try {
      const options = {
        headers: this.buildAuthHeaders(token),
        timeout: 20000,
        validateStatus: () => true,
      };
      const response = await firstValueFrom(
        testEnvironment
          ? this.httpService.get<unknown>(`${baseUrl}/${endpoint}`, options)
          : this.httpService.post<unknown>(`${baseUrl}/${endpoint}`, body, options),
      );

      this.logger.log(
        `[${endpoint}] status=${response.status} body=${JSON.stringify(
          body,
        )} respuesta=${this.preview(response.data)}`,
      );

      if (response.status < 200 || response.status >= 300) {
        throw new BadGatewayException(
          `No se pudieron consultar las resoluciones (código ${response.status}).`,
        );
      }

      return this.parseResolutions(response.data);
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      throw new BadGatewayException(
        'No fue posible consultar las resoluciones. Intenta nuevamente.',
      );
    }
  }

  async putConfigResolution(
    payload: NextPymeConfigResolutionPayload,
    companyToken?: string,
  ): Promise<UnknownRecord> {
    const token = this.requireToken(companyToken);
    const baseUrl = this.getBaseUrl();

    const { technical_key, ...payloadWithoutKey } = payload;
    const body = technical_key?.trim()
      ? { ...payloadWithoutKey, technical_key: technical_key.trim() }
      : payloadWithoutKey;

    const requestJson = JSON.stringify(body, null, 2);
    this.logger.log(
      `[config/resolution] PUT ${baseUrl}/config/resolution body=${requestJson}`,
    );
    console.log(
      '[NextPyme config/resolution] Body antes de enviar:',
      requestJson,
    );

    try {
      const response = await firstValueFrom(
        this.httpService.put<unknown>(`${baseUrl}/config/resolution`, body, {
          headers: this.buildAuthHeaders(token),
          timeout: 30000,
          validateStatus: () => true,
        }),
      );

      const responseJson = JSON.stringify(response.data, null, 2);
      this.logger.log(
        `[config/resolution] status=${response.status} respuesta=${responseJson}`,
      );
      console.log(
        `[NextPyme config/resolution] Respuesta HTTP ${response.status}:`,
        responseJson,
      );

      if (response.status < 200 || response.status >= 300 || (response.data as { success?: boolean })?.success === false) {
        const detail = this.extractErrorMessage(response.data);
        throw new BadGatewayException(
          detail ||
            `No se pudo configurar la resolución (código ${response.status}).`,
        );
      }

      return (response.data as UnknownRecord) ?? {};
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      const axiosData = axios.isAxiosError(error)
        ? error.response?.data
        : undefined;
      this.logger.error(
        `[config/resolution] error=${
          error instanceof Error ? error.message : String(error)
        } respuesta=${JSON.stringify(axiosData, null, 2) ?? 'n/a'}`,
      );
      console.log(
        '[NextPyme config/resolution] Error al llamar el servicio:',
        error instanceof Error ? error.message : String(error),
        JSON.stringify(axiosData, null, 2),
      );

      throw new BadGatewayException(
        'No fue posible configurar la resolución. Intenta nuevamente.',
      );
    }
  }

  /** PUT /config/logo — NextPyme solo admite JPG en base64, sin prefijo data:. */
  async putConfigLogo(
    logoBase64: string,
    companyToken?: string,
  ): Promise<UnknownRecord> {
    const token = this.requireToken(companyToken);
    const baseUrl = this.getBaseUrl();
    const logo = this.toRawJpegBase64(logoBase64);
    if (!logo) {
      throw new BadGatewayException(
        'El logotipo para NextPyme debe ser JPG en base64.',
      );
    }

    this.logger.log(
      `[config/logo] PUT ${baseUrl}/config/logo logoChars=${logo.length}`,
    );

    try {
      const response = await firstValueFrom(
        this.httpService.put<unknown>(
          `${baseUrl}/config/logo`,
          { logo },
          {
            headers: this.buildAuthHeaders(token),
            timeout: 30000,
            validateStatus: () => true,
          },
        ),
      );

      const responseJson = JSON.stringify(response.data, null, 2);
      this.logger.log(
        `[config/logo] status=${response.status} respuesta=${responseJson}`,
      );
      console.log(
        `[NextPyme config/logo] Respuesta HTTP ${response.status}:`,
        responseJson,
      );

      if (response.status < 200 || response.status >= 300) {
        const detail = this.extractErrorMessage(response.data);
        throw new BadGatewayException(
          detail ||
            `No se pudo configurar el logotipo (código ${response.status}).`,
        );
      }

      return (response.data as UnknownRecord) ?? {};
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      throw new BadGatewayException(
        'No fue posible configurar el logotipo en NextPyme. Intenta nuevamente.',
      );
    }
  }

  async createSupportDocument(
    payload: NextPymeSupportDocumentCreatePayload,
    companyToken?: string,
  ): Promise<UnknownRecord> {
    const token = this.requireToken(companyToken);
    return this.postDianUblDocument(
      'support-document',
      {
        ...payload,
        seller: {
          ...payload.seller,
          merchant_registration: payload.seller.merchant_registration?.trim() || '0000000-00',
          postal_zone_code: payload.seller.postal_zone_code?.trim() || '000000',
        },
      },
      'el documento soporte',
      token,
      true,
    );
  }

  async createDebitNote(payload: unknown, companyToken: string): Promise<UnknownRecord> {
    const token = companyToken?.trim();
    if (!token) throw new ServiceUnavailableException('La empresa no tiene token de NextPyme configurado.');
    return this.postDianUblDocument('debit-note', payload, 'la nota débito', token, true);
  }

  async createCreditNote(payload: unknown, companyToken: string): Promise<UnknownRecord> {
    const token = companyToken?.trim();
    if (!token) throw new ServiceUnavailableException('La empresa no tiene token de NextPyme configurado.');
    return this.postDianUblDocument('credit-note', payload, 'la nota crédito', token, true);
  }

  async createSupportCreditNote(payload: unknown, companyToken: string): Promise<UnknownRecord> {
    const token = companyToken?.trim();
    if (!token) throw new ServiceUnavailableException('La empresa no tiene token de NextPyme configurado.');
    return this.postDianUblDocument('sd-credit-note', payload, 'la nota de ajuste', token, true);
  }

  async createInvoice(
    payload: NextPymeInvoiceCreatePayload,
    companyToken: string,
  ): Promise<UnknownRecord> {
    const token = companyToken?.trim();
    if (!token) {
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado para emitir facturas de venta.',
      );
    }
    return this.postDianUblDocument('invoice', payload, 'la factura de venta', token);
  }

  /**
   * POST /ubl2.1/send-email — envía el ZIP del documento ya aceptado por
   * la DIAN. Obligatorio `prefix` y `number`.
   * https://developers.nextpyme.plus/docs/utilities?endpoint=16
   */
  async sendRadianEvent(payload: { event_id: 1 | 2 | 3 | 4; type_rejection_id: number | null; sendmail?: boolean; document_reference: { cufe: string } }, companyToken: string): Promise<RadianEventResult> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.post<unknown>(this.getBaseUrl() + '/send-event-data', { ...payload, sendmail: payload.sendmail ?? false }, { headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true }));
      const safeBody = JSON.parse(JSON.stringify(response.data ?? null).split(token).join('[REDACTED]'));
      return parseRadianEventResult(safeBody, response.status);
    } catch { return { status: 'unknown', message: 'No se pudo confirmar el evento. Consulta su estado antes de reenviarlo.' }; }
  }

  /** Consulta oficial: POST /status/events-document/{CUFE}; no utiliza el historial local. */
  async getInvoiceRadianStatus(cufe: string, companyToken: string): Promise<InvoiceRadianStatus> {
    const token = this.requireToken(companyToken);
    if (typeof cufe !== 'string' || !/^[a-f0-9]{96}$/i.test(cufe.trim()))
      throw new BadGatewayException('El CUFE no es válido para consultar RADIAN.');
    let response: { status: number; data: unknown };
    try {
      response = await firstValueFrom(this.httpService.post<unknown>(
        this.getBaseUrl() + '/status/events-document/' + encodeURIComponent(cufe.trim().toLowerCase()), {},
        { headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true },
      ));
    } catch (error) {
      const timeout = axios.isAxiosError(error) && ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? '');
      return this.failRadianVerification(timeout ? 'RADIAN_TIMEOUT' : 'RADIAN_UNAVAILABLE', undefined, undefined, { transportCode: axios.isAxiosError(error) && /^(?:E[A-Z_]{1,30})$/.test(error.code ?? '') ? error.code : 'UNKNOWN' });
    }
    const logResponse = () => console.warn('[radian/note-eligibility:nextpyme-response] ' + JSON.stringify({ parserVersion: '2026-11-23.4', httpStatus: response.status, response: radianResponseForLog(response.data, token) }));
    if (response.status < 200 || response.status >= 300) {
      logResponse();
      const code = [401, 403].includes(response.status) ? 'RADIAN_AUTH'
        : response.status === 429 ? 'RADIAN_RATE_LIMIT' : 'RADIAN_UNAVAILABLE';
      return this.failRadianVerification(code, response.status, undefined, radianProviderDiagnostic(response.data, token));
    }
    const parsed = parseInvoiceRadianStatus(response.data);
    if (parsed) return parsed;
    logResponse();
    // Record structure only: never log the token, XML, CUFE or provider body values.
    const shape: string[] = [];
    const pending = [{ value: response.data, path: 'body', depth: 0 }];
    while (pending.length && shape.length < 20) {
      const item = pending.shift()!;
      if (item.depth > 8) continue;
      if (Array.isArray(item.value)) {
        shape.push(item.path + '[]');
        if (item.value.length) pending.push({ value: item.value[0], path: item.path + '[]', depth: item.depth + 1 });
      } else if (item.value && typeof item.value === 'object') {
        for (const key of Object.keys(item.value).slice(0, 12)) {
          const safeKey = key.split(token).join('[REDACTED]').replace(/[^a-zA-Z0-9_:.-]/g, '').slice(0, 48);
          const childPath = item.path + '.' + safeKey;
          if (shape.length < 20) shape.push(childPath);
          if (pending.length < 20) pending.push({ value: (item.value as UnknownRecord)[key], path: childPath, depth: item.depth + 1 });
        }
      }
    }
    return this.failRadianVerification('RADIAN_RESPONSE', response.status, shape, radianProviderDiagnostic(response.data, token));
  }

  private failRadianVerification(code: string, httpStatus?: number, responseShape?: string[], diagnostic?: object): never {
    console.warn('[radian/note-eligibility] ' + JSON.stringify({ code, httpStatus, responseShape, ...diagnostic }));
    throw new BadGatewayException({
      statusCode: 502,
      error: 'Bad Gateway',
      code,
      message: 'No se pudo verificar la aceptación RADIAN de esta factura en NextPyme. Intenta nuevamente antes de crear la nota.',
    });
  }

  async getRadianEventStatus(cude: string, companyToken: string): Promise<RadianEventResult> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.post<unknown>(this.getBaseUrl() + '/status/document/' + encodeURIComponent(cude), {}, { headers: this.buildAuthHeaders(token), timeout: 20000, validateStatus: () => true }));
      const safeBody = JSON.parse(JSON.stringify(response.data ?? null).split(token).join('[REDACTED]'));
      const result = parseRadianEventResult(safeBody, response.status);
      // An HTTP error from a status lookup does not prove that DIAN rejected the event.
      return { ...result, cude, status: response.status >= 200 && response.status < 300 && parseDianValidationResult(safeBody)?.isValid === false ? 'failed' : result.status === 'sent' ? 'sent' : 'unknown' };
    } catch { return { status: 'unknown', cude, message: 'No se pudo confirmar el estado del evento.' }; }
  }

  async sendDocumentEmail(
    payload: NextPymeSendEmailPayload,
    companyToken: string,
  ): Promise<UnknownRecord> {
    const token = this.requireToken(companyToken);
    const prefix = payload.prefix?.trim();
    const number = String(payload.number ?? '').trim();
    if (!prefix || !number) {
      throw new BadGatewayException(
        'El prefijo y el número del documento son obligatorios para enviar el correo.',
      );
    }
    if (payload.annexes !== undefined && (!Array.isArray(payload.annexes) || payload.annexes.some(annex =>
      !annex || typeof annex.document !== 'string' || !annex.document.trim() ||
      typeof annex.extension !== 'string' || !/^[a-z0-9]{1,10}$/i.test(annex.extension.trim())))) {
      throw new BadGatewayException('Los anexos del correo deben incluir el documento en base64 y su extensión.');
    }
    const body: NextPymeSendEmailPayload = {
      prefix,
      number,
      base64graphicrepresentation: payload.base64graphicrepresentation ?? '',
      showacceptrejectbuttons: payload.showacceptrejectbuttons === true,
      html_buttons: payload.html_buttons ?? '',
      ...(payload.html_header !== undefined ? { html_header: payload.html_header } : {}),
      ...(payload.html_body !== undefined ? { html_body: payload.html_body } : {}),
      ...(payload.html_footer !== undefined ? { html_footer: payload.html_footer } : {}),
      send_email_cc_list_as_email_cc:
        payload.send_email_cc_list_as_email_cc === true,
      ...(payload.alternate_email
        ? { alternate_email: payload.alternate_email }
        : {}),
      ...(payload.email_cc_list?.length
        ? { email_cc_list: payload.email_cc_list }
        : {}),
      ...(payload.annexes?.length ? { annexes: payload.annexes.map(annex => ({
        document: annex.document.trim(), extension: annex.extension.trim().toLowerCase(),
      })) } : {}),
    };
    try {
      console.log('[send-email] antes del servicio', {
        document: `${prefix}${number}`,
        url: `${this.getBaseUrl()}/send-email`,
        pdfBase64Length: body.base64graphicrepresentation?.length ?? 0,
        copies: body.email_cc_list?.length ?? 0,
        annexes: (body.annexes ?? []).map(annex => ({ extension: annex.extension, bytes: Buffer.byteLength(annex.document, 'base64') })),
      });
      const response = await firstValueFrom(
        this.httpService.post<unknown>(`${this.getBaseUrl()}/send-email`, body, {
          headers: this.buildAuthHeaders(token),
          timeout: 30000,
          validateStatus: () => true,
        }),
      );
      console.log('[send-email] despues del servicio', {
        document: `${prefix}${number}`, status: response.status,
        success: (response.data as UnknownRecord | null)?.success,
      });
      this.logger.log(
        `[send-email] ${prefix}${number} status=${response.status} respuesta=${this.preview(response.data)}`,
      );
      if (response.status < 200 || response.status >= 300 ||
          (response.data as UnknownRecord | null)?.success === false) {
        throw new BadGatewayException(
          this.extractErrorMessage(response.data) ||
            `No se pudo enviar el correo del documento (código ${response.status}).`,
        );
      }
      return (response.data as UnknownRecord) ?? {};
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Error no identificado';
      console.error('[send-email] error del servicio', {
        document: `${prefix}${number}`,
        error: detail.split(token).join('[REDACTED]'),
        code: axios.isAxiosError(error) ? error.code : undefined,
        status: axios.isAxiosError(error) ? error.response?.status : undefined,
      });
      if (error instanceof BadGatewayException) throw error;
      const transportError = axios.isAxiosError(error) ? error : undefined;
      const code = transportError?.code;
      const status = transportError?.response?.status;
      this.logger.warn(`[send-email] ${prefix}${number} fallo en reenvío code=${code ?? 'unknown'} status=${status ?? 'sin respuesta'}`);
      if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') {
        throw new BadGatewayException('No se pudo confirmar el envío del correo a tiempo. Comprueba si llegó antes de volver a enviarlo.');
      }
      if (transportError?.response) {
        throw new BadGatewayException(
          this.extractErrorMessage(transportError.response.data) ||
          `No se pudo reenviar el correo del documento (código ${status}).`,
        );
      }
      throw new BadGatewayException(
        'No se pudo conectar con el servicio de reenvío de correo. Inténtalo más tarde.',
      );
    }
  }

  /**
   * POST genérico a un endpoint ubl2.1 que emite un documento ante la DIAN
   * (support-document, invoice — misma forma de respuesta/validación en
   * ambos). Compartido para no duplicar el chequeo de `IsValid`: NextPyme
   * responde HTTP 200 con `success: true` incluso cuando la DIAN RECHAZÓ el
   * documento — el resultado real viaja anidado en `ResponseDian`. Sin este
   * chequeo, un documento rechazado se marcaba igual como enviado con
   * éxito. Ver parseDianValidationResult.
   */
  private async postDianUblDocument(
    endpointPath: string,
    payload: unknown,
    documentLabelForErrors: string,
    token: string,
    requireDianConfirmation = false,
  ): Promise<UnknownRecord> {
    const baseUrl = this.getBaseUrl();

    this.logger.log(
      `[${endpointPath}] POST ${baseUrl}/${endpointPath} body=${JSON.stringify(
        payload,
        null,
        2,
      )}`,
    );

    try {
      if (endpointPath === 'invoice') {
        console.log('[NextPyme invoice] Body antes de enviar:', JSON.stringify(payload, null, 2));
      }
      const response = await firstValueFrom(
        this.httpService.post<unknown>(`${baseUrl}/${endpointPath}`, payload, {
          headers: this.buildAuthHeaders(token),
          timeout: 60000,
          validateStatus: () => true,
        }),
      );

      if (endpointPath === 'invoice') {
        console.log(
          `[NextPyme invoice] Respuesta HTTP ${response.status}:`,
          JSON.stringify(invoiceResponseForLog(response.data, token), null, 2),
        );
      } else {
        this.logger.log(
          `[${endpointPath}] status=${response.status} respuesta=${this.preview(
            response.data,
          )}`,
        );
      }

      if (response.status < 200 || response.status >= 300) {
        const detail = this.extractErrorMessage(response.data);
        const body = response.data as UnknownRecord | null;
        const fieldErrors = body?.errors;
        // Authentication and structured input validation reject the request before issuance.
        // Gateways, duplicates (409), timeouts and unconfirmed responses remain uncertain.
        if ((response.status === 401 || response.status === 403 ||
            ((response.status === 400 || response.status === 422) &&
              fieldErrors && typeof fieldErrors === 'object' && !Array.isArray(fieldErrors) && Object.keys(fieldErrors).length > 0)) &&
            parseDianValidationResult(response.data)?.isValid !== true) {
          throw new JarvisDocumentRejectionException(detail || `No se pudo crear ${documentLabelForErrors}. Revisa los datos y vuelve a intentarlo.`);
        }
        throw new BadGatewayException(
          detail ||
            `No se pudo crear ${documentLabelForErrors} (código ${response.status}).`,
        );
      }

      const data = (response.data as UnknownRecord) ?? {};
      const dianValidation = parseDianValidationResult(data);

      if (dianValidation?.isValid === false) {
        const reason =
          dianValidation.errorMessage ||
          dianValidation.statusDescription ||
          dianValidation.statusMessage ||
          'La DIAN rechazó el documento.';

        this.logger.error(
          `[${endpointPath}] DIAN rechazó el documento (statusCode=${
            dianValidation.statusCode ?? 'n/a'
          }): ${reason}`,
        );

        throw new JarvisDianRejectionException(
          `La DIAN rechazó ${documentLabelForErrors}: ${reason}`,
        );
      }

      if ((endpointPath === 'invoice' || requireDianConfirmation) && data.success === false) {
        throw new BadGatewayException(
          this.extractErrorMessage(data) || `NextPyme rechazó ${documentLabelForErrors}.`,
        );
      }
      if ((endpointPath === 'invoice' || requireDianConfirmation) && dianValidation?.isValid !== true) {
        throw new BadGatewayException(
          `Hubo un error al crear ${documentLabelForErrors}: NextPyme no confirmó IsValid=true en la respuesta de la DIAN.`,
        );
      }

      return data;
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      const code = axios.isAxiosError(error) && /^[A-Z0-9_]{1,40}$/.test(error.code ?? '') ? error.code : 'UNKNOWN';
      this.logger.warn(`[${endpointPath}] Emisión sin confirmación code=${code}; no se reintentó el POST.`);
      throw new BadGatewayException({
        code: 'JARVIS_DOCUMENT_UNCONFIRMED',
        message: 'No se pudo confirmar el resultado del envío. El documento puede estar emitido en la DIAN. Revisa el historial antes de volver a enviarlo.',
      });
    }
  }

  /** Confirm an uncertain sales invoice using read operations only; never repeat issuance. */
  async recoverAcceptedInvoiceByNumber(expected: {
    prefix: string; number: number; issuerNit: string; customerIdentification: string;
    issueDate: string; currency: string; payableAmount: string;
  }, companyToken: string): Promise<UnknownRecord | null> {
    const token = this.requireToken(companyToken);
    const normalizeNit = (value: string | null | undefined) => String(value ?? '').replace(/[.\s]/g, '').replace(/-\d$/, '');
    const issuerNit = normalizeNit(expected.issuerNit);
    if (!/^\d{5,15}$/.test(issuerNit) || !/^[A-Za-z0-9_-]{1,30}$/.test(expected.prefix) ||
        !Number.isSafeInteger(expected.number) || expected.number < 1 || !expected.customerIdentification) return null;
    try {
      const filename = `FES-${expected.prefix}${expected.number}.xml`;
      const xml = (await this.downloadInvoiceXml(issuerNit, filename, token)).toString('utf8');
      const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false });
      const parse = (value: string) => {
        if (/<!DOCTYPE|<!ENTITY/i.test(value) || XMLValidator.validate(value) !== true) throw new Error('Invalid recovery XML');
        return parser.parse(value) as Record<string, any>;
      };
      let root = parse(xml);
      if (!root.Invoice && root.AttachedDocument) {
        const nested = root.AttachedDocument.Attachment?.ExternalReference?.Description;
        if (typeof nested !== 'string') return null;
        root = parse(nested);
      }
      const invoice = root.Invoice;
      if (!invoice || Array.isArray(invoice)) return null;
      const scalar = (value: any): string => String(value && typeof value === 'object' ? value['#text'] ?? '' : value ?? '').trim();
      const cufe = scalar(invoice.UUID);
      if (!/^[a-f0-9]{96}$/i.test(cufe) || scalar(invoice.ProfileExecutionID) !== '1') return null;
      const data = mapInvoiceXmlToPurchaseInvoiceDownload(xml, 'recovery', cufe);
      if (data.invoiceNumber !== `${expected.prefix}${expected.number}` ||
          normalizeNit(data.issuer.documentNumber) !== issuerNit ||
          normalizeNit(data.buyer.documentNumber) !== normalizeNit(expected.customerIdentification) ||
          data.issueDate !== expected.issueDate || data.currency !== expected.currency ||
          !Number.isFinite(Number(expected.payableAmount)) || Math.abs(data.total - Number(expected.payableAmount)) > 0.005) return null;
      const response = await firstValueFrom(this.httpService.post<unknown>(
        this.getBaseUrl() + '/status/document/' + encodeURIComponent(cufe), {},
        { headers: this.buildAuthHeaders(token), timeout: 20000, maxRedirects: 0, validateStatus: () => true },
      ));
      if (response.status < 200 || response.status >= 300 || parseDianValidationResult(response.data)?.isValid !== true) return null;
      this.logger.log(`[invoice] Emisión confirmada por consulta para ${expected.prefix}${expected.number}; no se repitió el envío.`);
      return { success: true, id: cufe, cufe, prefix: expected.prefix, number: expected.number,
        consecutive: data.invoiceNumber, xml, ResponseDian: { IsValid: true } };
    } catch {
      this.logger.warn(`[invoice] Continúa pendiente la confirmación de ${expected.prefix}${expected.number}.`);
      return null;
    }
  }

  /** Exactly one HTTP attempt: the durable purchase queue owns retries and pacing. */
  async getPurchaseInvoiceDataByCufe(cufe: string, companyToken: string): Promise<NextPymeInvoiceQueryResult> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.request<unknown>({
        method: 'GET', url: this.getInvoiceQueryUrl(), data: { qr_cufe: cufe.trim() },
        headers: this.buildAuthHeaders(token), timeout: 20000,
        maxContentLength: 10 * 1024 * 1024, maxRedirects: 0, validateStatus: () => true,
      }));
      this.logger.log(`[return-invoice-data] cufe=${cufe.trim()} status=${response.status}`);
      const message = (response.data as { message?: unknown } | null)?.message;
      if (isNotSalesInvoiceMessage(message)) throw new NotSalesInvoiceError();
      if (response.status < 200 || response.status >= 300) {
        throw new NextPymeXmlDownloadError(`NextPyme no permitió consultar la factura (HTTP ${response.status}).`, response.status, nextpymeRetryAfterMs(response.headers?.['retry-after']));
      }
      const payload = response.data as { success?: boolean } | null;
      const parsed = payload?.success === false ? null : this.parseInvoiceQueryResponse(response.data);
      if (!parsed) throw new NextPymeXmlDownloadError('NextPyme no devolvió los datos de la factura solicitada.');
      return parsed;
    } catch (error) {
      if (error instanceof NextPymeXmlDownloadError) throw error;
      throw new NextPymeXmlDownloadError('No se pudieron consultar los datos de la factura en NextPyme.');
    }
  }

  /** XML downloads must authenticate with the owning company's stored token. */
  async getInvoiceXmlByCufe(
    cufe: string,
    companyToken: string,
  ): Promise<string> {
    const token = companyToken?.trim();
    if (!token) {
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado para consultar el XML de la factura.',
      );
    }
    try {
      const response = await firstValueFrom(
        this.httpService.request<unknown>({
          method: 'POST',
          url:
            this.getBaseUrl() +
            '/xml/document/' +
            encodeURIComponent(cufe.trim()),
          headers: this.buildAuthHeaders(token),
          timeout: 30000,
          maxContentLength: 10 * 1024 * 1024,
          maxRedirects: 0,
          validateStatus: () => true,
        }),
      );
      // Log the upstream body before extraction so unexpected envelopes are visible.
      // Never log the Axios request/config, which contains the company credential.
      const responseBody =
        typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data);
      this.logger.log(
        '[xml/document] cufe=' + cufe.trim() +
          ' status=' + response.status +
          ' contentType=' + (response.headers?.['content-type'] ?? 'desconocido') +
          ' respuesta=' + (responseBody ?? '').split(token).join('[REDACTED]'),
      );
      if (response.status < 200 || response.status >= 300) {
        throw new NextPymeXmlDownloadError(
          'NextPyme no permitio descargar el XML (HTTP ' +
            response.status +
            '). Intenta de nuevo o revisa la integracion de la empresa.',
          response.status,
          nextpymeRetryAfterMs(response.headers?.['retry-after']),
        );
      }
      return extractNextPymeInvoiceXml(response.data);
    } catch (error) {
      if (error instanceof NextPymeXmlDownloadError) throw error;
      if (error instanceof BadGatewayException) throw new NextPymeXmlDownloadError(error.message);
      throw new NextPymeXmlDownloadError(
        'No se pudo obtener el XML de NextPyme. Intenta descargar la factura nuevamente.',
      );
    }
  }

  /**
   * Distingue "consultado con éxito pero la factura no existe" (`not_found`
   * — se omite la fila) de "no se pudo consultar" (`error`: timeout, rate
   * limit, 5xx, red). Ante `error`, solo reintenta si `retryable` es
   * `true` — un 400/401/404 significa que la solicitud misma está mal (CUFE
   * inexistente, token inválido), y reintentarla no cambia el resultado;
   * un 429/5xx/timeout sí puede resolverse solo. El resultado final sigue
   * siendo siempre la respuesta real de NextPyme, nunca un reemplazo del
   * Excel.
   */
  async getInvoiceByCufe(
    cufe: string,
    tokenOverride?: string,
  ): Promise<NextPymeInvoiceLookupResult> {
    const maxRetries = this.configService.get(
      'purchaseInvoiceImport.maxRetries',
      { infer: true },
    );
    let lastOutcome: NextPymeAttemptOutcome = {
      outcome: 'error',
      message: 'No se pudo consultar NextPyme.',
      retryable: true,
    };
    let totalRetryDelayMs = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (attempt > 0) {
        const delayMs = computeRetryDelayMs(attempt);
        totalRetryDelayMs += delayMs;
        this.logger.warn(
          `[cufe=${cufe}] Reintento ${attempt}/${maxRetries} en ${delayMs}ms tras: ${lastOutcome.message}`,
        );
        await delay(delayMs);
      }

      const outcome = await this.attemptGetInvoiceByCufe(cufe, tokenOverride);

      if (outcome.outcome !== 'error') {
        return {
          ...outcome,
          attempts: attempt + 1,
          retryDelayMs: totalRetryDelayMs,
        };
      }

      lastOutcome = outcome;

      if (!outcome.retryable) {
        return {
          ...outcome,
          attempts: attempt + 1,
          retryDelayMs: totalRetryDelayMs,
        };
      }
    }

    return {
      ...lastOutcome,
      attempts: maxRetries + 1,
      retryDelayMs: totalRetryDelayMs,
    };
  }

  private async attemptGetInvoiceByCufe(
    cufe: string,
    tokenOverride?: string,
  ): Promise<NextPymeAttemptOutcome> {
    // Prioriza el token propio de la empresa (companies.next_pyme_token); si
    // no tiene uno configurado, se rechaza la operación.
    const token = this.requireToken(tokenOverride);
    const url = this.getInvoiceQueryUrl();

    try {
      const response = await firstValueFrom(
        this.httpService.request<unknown>({
          method: 'GET',
          url,
          data: { qr_cufe: cufe },
          headers: this.buildAuthHeaders(token),
          timeout: 20000,
          validateStatus: () => true,
        }),
      );

      this.logger.log(
        `[return-invoice-data] cufe=${cufe} status=${response.status} respuesta=${this.preview(
          response.data,
        )}`,
      );

      if (response.status < 200 || response.status >= 300) {
        return {
          outcome: 'error',
          message: `NextPyme respondió con estado ${response.status}.`,
          status: response.status,
          retryable: !NON_RETRYABLE_HTTP_STATUS.has(response.status),
        };
      }

      const parsed = this.parseInvoiceQueryResponse(response.data);

      if (!parsed) {
        return { outcome: 'not_found' };
      }

      return { outcome: 'found', data: parsed };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Un error de red/timeout de axios (sin response) es por definición
      // transitorio — nunca es un 400/401/404, esos SÍ llegan como response
      // arriba. isAxiosError(error) && !error.response cubre tanto timeout
      // (ECONNABORTED) como caídas de conexión.
      const retryable =
        !axios.isAxiosError(error) || !error.response
          ? true
          : !NON_RETRYABLE_HTTP_STATUS.has(error.response.status);

      this.logger.warn(
        `[return-invoice-data] Error al consultar CUFE ${cufe}: ${message}`,
      );

      return { outcome: 'error', message, retryable };
    }
  }

  private parseInvoiceQueryResponse(
    payload: unknown,
  ): NextPymeInvoiceQueryResult | null {
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    const root = payload as UnknownRecord;
    const data =
      root.data && typeof root.data === 'object'
        ? (root.data as UnknownRecord)
        : null;

    if (!data || !data.seller || !data.legal_monetary_totals) {
      return null;
    }

    return {
      ...data,
      invoice_lines: Array.isArray(data.invoice_lines)
        ? data.invoice_lines
        : [],
    } as unknown as NextPymeInvoiceQueryResult;
  }

  private getInvoiceQueryUrl(): string {
    return this.configService
      .get('nextPyme.invoiceQueryUrl', { infer: true })
      .trim();
  }

  private preview(value: unknown): string {
    let serialized: string;

    try {
      serialized = JSON.stringify(value) ?? String(value);
    } catch {
      return '[no serializable]';
    }

    return serialized.length > LOG_PREVIEW_LIMIT
      ? `${serialized.slice(0, LOG_PREVIEW_LIMIT)}... (${serialized.length} chars)`
      : serialized;
  }

  private parseMasterRows(payload: unknown): NextPymeMasterRow[] {
    const records = collectRecords(payload, { parseJsonStrings: true });
    const results: NextPymeMasterRow[] = [];

    for (const record of records) {
      const idValue = findInRecord(record, ['id']);
      const name = findInRecord(record, ['name', 'nombre', 'description']);

      if (!idValue || !name) {
        continue;
      }

      const id = Number(idValue);
      if (!Number.isFinite(id)) {
        continue;
      }

      results.push({
        ...record,
        id,
        name,
        code: findInRecord(record, ['code', 'codigo']) ?? null,
        description:
          findInRecord(record, ['description', 'descripcion']) ?? null,
      });
    }

    return results;
  }

  /** POST /numbering-range responde en DOS formatos según la cuenta: la
   * lista propia de NextPyme (`{ data: [...] }`) o el sobre crudo de la DIAN
   * (GetNumberingRangeResponse). Cuando vienen ambos (o solo uno), se
   * combinan priorizando las fechas ValidDate* de la DIAN: la lista de
   * NextPyme a veces trae la vigencia ya configurada (y desfasada), y eso
   * es exactamente lo que dispara DSAB07b/DSAB08b al emitir DS. */
  private parseResolutions(payload: unknown): NextPymeResolution[] {
    const listResolutions = this.parseResolutionList(payload);
    const dianResolutions = this.parseDianNumberingRanges(payload);

    if (dianResolutions.length === 0) {
      return listResolutions;
    }

    if (listResolutions.length === 0) {
      return dianResolutions;
    }

    const merged = listResolutions.map((item) => {
      const dian = this.findMatchingResolution(dianResolutions, item);
      if (!dian) {
        return item;
      }

      return {
        ...item,
        from: dian.from ?? item.from,
        to: dian.to ?? item.to,
        resolution: dian.resolution ?? item.resolution,
        resolution_date: dian.resolution_date ?? item.resolution_date,
        date_from: dian.date_from ?? item.date_from,
        date_to: dian.date_to ?? item.date_to,
        // NextPyme a veces guarda la llave de software (UUID) en
        // technical_key; el PUT /config/resolution de factura debe usar la
        // TechnicalKey del rango DIAN.
        technical_key: dian.technical_key ?? item.technical_key,
        dianVigency: true,
      };
    });

    // La lista de NextPyme suele traer solo lo ya configurado (p. ej. SETP
    // de factura). El sobre DIAN sí trae todos los rangos vigentes, incluido
    // SEDS de documento soporte con el mismo ResolutionNumber. Si no
    // agregamos esos rangos, el selector de DS queda vacío y nunca se
    // persiste resolutions.support_document.
    const unmatchedDian = dianResolutions.filter(
      (dian) => !this.findMatchingResolution(listResolutions, dian),
    );

    return [...merged, ...unmatchedDian];
  }

  private findMatchingResolution(
    candidates: NextPymeResolution[],
    target: Pick<NextPymeResolution, 'prefix' | 'resolution'>,
  ): NextPymeResolution | undefined {
    const prefix = String(target.prefix ?? '')
      .trim()
      .toUpperCase();
    const resolution = String(target.resolution ?? '').trim();

    if (prefix && resolution) {
      const exact = candidates.find(
        (item) =>
          String(item.prefix ?? '')
            .trim()
            .toUpperCase() === prefix &&
          String(item.resolution ?? '').trim() === resolution,
      );
      if (exact) {
        return exact;
      }
    }

    // SETP (factura) y SEDS (soporte) pueden compartir ResolutionNumber.
    // Sin prefijo se fusionarían mal y el rango de DS desaparecería.
    if (prefix) {
      const byPrefix = candidates.filter(
        (item) =>
          String(item.prefix ?? '')
            .trim()
            .toUpperCase() === prefix,
      );
      if (byPrefix.length === 1) {
        return byPrefix[0];
      }
    }

    return undefined;
  }

  /** Rangos de numeración tal como los devuelve la DIAN, anidados en
   * ResponseDian.Envelope.Body...ResponseList.NumberRangeResponse. */
  private parseDianNumberingRanges(payload: unknown): NextPymeResolution[] {
    const ranges = this.readDianNumberRangeList(payload);

    return ranges
      .map((range, index) => {
        const fromNumber = Number(
          findInRecord(range, ['FromNumber']) ?? Number.NaN,
        );
        const toNumber = Number(findInRecord(range, ['ToNumber']) ?? Number.NaN);
        const prefix = findInRecord(range, ['Prefix']) ?? '';
        const technicalKey = findInRecord(range, ['TechnicalKey']);

        return {
          // La DIAN no numera los rangos; el índice solo sirve como clave
          // estable dentro de esta misma respuesta.
          id: index + 1,
          type_document_id: NEXTPYME_UNKNOWN_TYPE_DOCUMENT_ID,
          prefix,
          number: fromNumber,
          from: Number.isFinite(fromNumber) ? fromNumber : undefined,
          to: Number.isFinite(toNumber) ? toNumber : undefined,
          resolution: findInRecord(range, ['ResolutionNumber']) ?? undefined,
          resolution_date: findInRecord(range, ['ResolutionDate']) ?? undefined,
          // La resolución de documento soporte no lleva clave técnica: la
          // DIAN la devuelve en null y así se conserva.
          technical_key: technicalKey?.trim() ? technicalKey : undefined,
          date_from: findInRecord(range, ['ValidDateFrom']) ?? undefined,
          date_to: findInRecord(range, ['ValidDateTo']) ?? undefined,
          dianVigency: true,
        } satisfies NextPymeResolution;
      })
      .filter((item) => item.prefix.length > 0 && Number.isFinite(item.number));
  }

  private readDianNumberRangeList(payload: unknown): UnknownRecord[] {
    const path = [
      'ResponseDian',
      'Envelope',
      'Body',
      'GetNumberingRangeResponse',
      'GetNumberingRangeResult',
      'ResponseList',
      'NumberRangeResponse',
    ];

    let node: unknown = payload;

    for (const key of path) {
      if (!node || typeof node !== 'object') {
        node = undefined;
        break;
      }

      node = (node as UnknownRecord)[key];
    }

    // Con un solo rango, la conversión XML→JSON devuelve el objeto suelto en
    // vez de un arreglo de uno.
    const fromPath = (Array.isArray(node) ? node : node ? [node] : []).filter(
      (item): item is UnknownRecord => Boolean(item) && typeof item === 'object',
    );
    if (fromPath.length > 0) {
      return fromPath;
    }

    // Algunas cuentas anidan el sobre DIAN en otro nodo o lo mandan como
    // JSON embebido. Sin ValidDate* no hay forma de corregir DSAB07b/08b.
    return collectRecords(payload, { parseJsonStrings: true }).filter(
      (record) =>
        Boolean(
          findInRecord(record, ['Prefix', 'prefix']) &&
            findInRecord(record, ['ValidDateFrom']) &&
            findInRecord(record, ['ValidDateTo']),
        ),
    );
  }

  private parseResolutionList(payload: unknown): NextPymeResolution[] {
    const root = (payload ?? {}) as UnknownRecord;
    const data = Array.isArray(root.data)
      ? root.data
      : Array.isArray(payload)
        ? payload
        : [];

    return data
      .filter(
        (item): item is UnknownRecord =>
          Boolean(item) && typeof item === 'object',
      )
      .map((item) => {
        const typeDocument =
          item.type_document && typeof item.type_document === 'object'
            ? (item.type_document as UnknownRecord)
            : undefined;

        return {
          id: Number(item.id),
          type_document_id: Number(item.type_document_id),
          prefix: String(item.prefix ?? ''),
          number: Number(item.number),
          next_consecutive:
            item.next_consecutive != null
              ? String(item.next_consecutive)
              : undefined,
          from: item.from != null ? Number(item.from) : undefined,
          to: item.to != null ? Number(item.to) : undefined,
          resolution:
            item.resolution != null ? String(item.resolution) : undefined,
          resolution_date:
            item.resolution_date != null
              ? String(item.resolution_date)
              : undefined,
          technical_key:
            item.technical_key != null ? String(item.technical_key) : undefined,
          date_from:
            item.date_from != null ? String(item.date_from) : undefined,
          date_to: item.date_to != null ? String(item.date_to) : undefined,
          type_document: typeDocument
            ? {
                id: Number(typeDocument.id),
                name: String(typeDocument.name ?? ''),
                code:
                  typeDocument.code != null
                    ? String(typeDocument.code)
                    : undefined,
                prefix:
                  typeDocument.prefix != null
                    ? String(typeDocument.prefix)
                    : undefined,
              }
            : undefined,
        };
      })
      .filter(
        (item) =>
          Number.isFinite(item.id) &&
          Number.isFinite(item.type_document_id) &&
          Number.isFinite(item.number),
      );
  }

  private extractErrorMessage(payload: unknown): string | null {
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    const record = payload as UnknownRecord;
    const validationErrors = record.errors && typeof record.errors === 'object' && !Array.isArray(record.errors)
      ? Object.entries(record.errors).flatMap(([field, messages]) =>
          (Array.isArray(messages) ? messages : [messages])
            .filter((message): message is string => typeof message === 'string' && Boolean(message.trim()))
            .map((message) => `${field}: ${message.trim()}`),
        ).join(' | ')
      : null;
    const candidates = [
      validationErrors,
      record.message,
      record.error,
      record.errors,
      (record.dian as UnknownRecord | undefined)?.errorMessage,
      (record.dian as UnknownRecord | undefined)?.statusMessage,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }

      if (Array.isArray(candidate) && candidate.length > 0) {
        return candidate
          .map((item) => String(item))
          .filter(Boolean)
          .join(' | ');
      }
    }

    return null;
  }

  private toRawJpegBase64(value: string): string {
    const trimmed = value.trim();
    const withoutPrefix = trimmed.replace(
      /^data:image\/(?:jpeg|jpg);base64,/i,
      '',
    );
    return withoutPrefix.replace(/\s/g, '');
  }

  private requireToken(companyToken?: string): string {
    const token = companyToken?.trim();

    if (!token) {
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado.',
      );
    }

    return token;
  }

  /** Payroll requests deliberately have no automatic retry: a timeout is ambiguous. */
  async payrollRequest(endpoint: 'payroll' | 'payroll-adjust-note', body: unknown, token: string, method: 'POST' | 'PUT' = 'POST'): Promise<unknown> {
    token = this.requireToken(token);
    const url = `${this.getBaseUrl()}/${endpoint}`;
    const plainLog = (value: unknown): string =>
      (typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2))
        .split(token).join('[REDACTED]');
    console.log(
      `[NextPyme ${endpoint}] ${method} ${url} - Body antes de enviar:`,
      plainLog(body),
    );
    try {
      const response = await firstValueFrom(this.httpService.request({
        method, url, data: body,
        headers: this.buildAuthHeaders(token), timeout: 25_000,
      }));
      console.log(
        `[NextPyme ${endpoint}] Respuesta pura HTTP ${response.status}:`,
        plainLog(response.data),
      );
      return JSON.parse(JSON.stringify(response.data ?? null).split(token).join('[REDACTED]'));
    } catch (error) {
      if (axios.isAxiosError(error) && error.response) {
        console.log(
          `[NextPyme ${endpoint}] Respuesta pura de error HTTP ${error.response.status}:`,
          plainLog(error.response.data),
        );
      } else {
        console.log(
          `[NextPyme ${endpoint}] Error sin respuesta de NextPyme:`,
          plainLog(error instanceof Error ? error.message : String(error)),
        );
      }
      throw error;
    }
  }

  async payrollStatus(cune: string, token: string): Promise<unknown> {
    const response = await firstValueFrom(this.httpService.post(`${this.getBaseUrl()}/status/document/${encodeURIComponent(cune)}`, {}, {headers:this.buildAuthHeaders(token),timeout:20_000}));
    return JSON.parse(JSON.stringify(response.data ?? null).split(token).join('[REDACTED]'));
  }

  async payrollPlanInfo(token: string): Promise<unknown> {
    const response = await firstValueFrom(this.httpService.get(`${this.getBaseUrl()}/plan/infoplanuser`, {headers:this.buildAuthHeaders(token),timeout:20_000}));
    return JSON.parse(JSON.stringify(response.data ?? null).split(token).join('[REDACTED]'));
  }

  async payrollDownload(nit: string, filename: string, token: string): Promise<Buffer> {
    const response = await firstValueFrom(this.httpService.get(`${this.getBaseUrl()}/download/${encodeURIComponent(nit)}/${encodeURIComponent(filename)}`, {headers:this.buildAuthHeaders(token),timeout:20_000,responseType:'arraybuffer',maxContentLength:20*1024*1024}));
    return Buffer.from(response.data);
  }

  async downloadInvoiceXml(nit: string, filename: string, companyToken: string): Promise<Buffer> {
    const token = this.requireToken(companyToken);
    try {
      const response = await firstValueFrom(this.httpService.get<ArrayBuffer>(
        `${this.getBaseUrl()}/download/${encodeURIComponent(nit)}/${encodeURIComponent(filename)}`,
        { headers: this.buildAuthHeaders(token), timeout: 30000, responseType: 'arraybuffer', maxContentLength: 10 * 1024 * 1024, maxRedirects: 0, validateStatus: () => true },
      ));
      if (response.status < 200 || response.status >= 300) {
        throw new BadGatewayException(`NextPyme no permitió descargar el XML (HTTP ${response.status}).`);
      }
      return Buffer.from(response.data);
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException('No se pudo descargar el XML de NextPyme. Intenta nuevamente.');
    }
  }

  private getBaseUrl(): string {
    return this.configService
      .get('nextPyme.baseUrl', { infer: true })
      .replace(/\/+$/, '');
  }

  private buildAuthHeaders(token: string): Record<string, string> {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }
}
