import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { AxiosRequestConfig } from 'axios';
import { firstValueFrom } from 'rxjs';
import {
  SIIGO_API_BASE_URL,
  SIIGO_AUTH_PATH,
  SIIGO_CUSTOMERS_PATH,
  SIIGO_DOCUMENT_TYPES_PATH,
  SIIGO_PURCHASES_PATH,
  SIIGO_PURCHASE_SUPPORT_DOCUMENTS_PATH,
  SIIGO_PAYMENT_TYPES_PATH,
  SIIGO_TAXES_PATH,
  SIIGO_COST_CENTERS_PATH,
  SIIGO_TEST_BALANCE_PATH,
  SIIGO_TEST_BALANCE_BY_THIRD_PARTY_PATH,
  SIIGO_PRODUCTS_PATH,
  SIIGO_FIXED_ASSETS_PATH,
} from '../constants/siigo.constants';
import { SiigoAuthRequestDto } from '../dto/siigo-auth-request.dto';
import { SiigoPurchaseRequestDto } from '../dto/siigo-purchase-request.dto';
import { SiigoSupplierRequestDto } from '../dto/siigo-supplier-request.dto';
import { SiigoSupportDocumentRequestDto } from '../dto/siigo-support-document-request.dto';
import { formatAuthorizationHeader } from '../helpers/siigo-auth.helper';
import {
  SiigoAuthResponse,
  SiigoCustomer,
  SiigoCustomersListResponse,
  SiigoCostCenter,
  SiigoDocumentType,
  SiigoPaymentType,
  SiigoProductsListResponse,
  SiigoFixedAsset,
  SiigoFixedAssetsListResponse,
  SiigoPurchaseResponse,
  SiigoPurchasesListResponse,
  SiigoSupportDocumentDeleteResponse,
  SiigoSupportDocumentResponse,
  SiigoTax,
  SiigoTestBalanceByThirdPartyReportRequest,
  SiigoTestBalanceReportRequest,
  SiigoTestBalanceReportResponse,
} from '../interfaces/siigo-api.interface';

export class SiigoHttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

const LOG_BODY_PREVIEW_LIMIT = 2000;
/** Sin este timeout, una petición que SIIGO deja "colgada" en vez de
 * responder rápido (lo que hace bajo su rate limit en vez de un 429
 * inmediato) bloquea para siempre el worker de mapWithConcurrency que la
 * está esperando — con 5 workers fijos, basta con que esto le pase a 5
 * documentos de un lote grande para que el resto de la cola nunca se
 * llegue a procesar. Bug real reportado en producción: de un lote de 100,
 * ~20 quedaron congelados en "EN PROCESO" sin ningún error en los logs. */
const SIIGO_HTTP_TIMEOUT_MS = 30_000;
/** Reintentos con backoff SOLO para 429 (rate limit) — un lote grande de
 * documentos puede fácilmente superar el límite de SIIGO; reintentar unas
 * pocas veces evita que un throttle transitorio deje el documento
 * permanentemente fallido. */
const SIIGO_RATE_LIMIT_MAX_ATTEMPTS = 4;
const SIIGO_RATE_LIMIT_BASE_DELAY_MS = 2_000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class SiigoHttpClient {
  private readonly logger = new Logger(SiigoHttpClient.name);

  constructor(private readonly httpService: HttpService) {}

  async authenticate(payload: SiigoAuthRequestDto): Promise<SiigoAuthResponse> {
    return this.request<SiigoAuthResponse>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_AUTH_PATH}`,
      headers: {
        'Content-Type': 'application/json',
      },
      data: payload,
    });
  }

  async findCustomerByIdentificationAndBranch(
    accessToken: string,
    identification: string,
    branchOffice = 0,
    partnerId?: string,
  ): Promise<SiigoCustomer | null> {
    this.logger.debug(
      `[SIIGO supplier lookup] identification=${identification}, branch_office=${branchOffice}`,
    );
    const response = await this.request<SiigoCustomersListResponse>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_CUSTOMERS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        identification,
        branch_office: branchOffice,
      },
    });

    if (!response || !Array.isArray(response.results)) {
      throw new Error(
        'SIIGO devolvió una respuesta de terceros sin results válido.',
      );
    }

    this.logger.debug(
      `[SIIGO supplier lookup] identification=${identification}, branch_office=${branchOffice}, results=${response.results.length}`,
    );
    return response.results[0] ?? null;
  }

  async createCustomer(
    accessToken: string,
    payload: SiigoSupplierRequestDto,
    partnerId?: string,
  ): Promise<SiigoCustomer> {
    return this.request<SiigoCustomer>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_CUSTOMERS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async createPurchase(
    accessToken: string,
    payload: SiigoPurchaseRequestDto,
    partnerId?: string,
  ): Promise<SiigoPurchaseResponse> {
    return this.request<SiigoPurchaseResponse>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PURCHASES_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async getPurchase(
    accessToken: string,
    id: string,
    partnerId?: string,
  ): Promise<SiigoPurchaseResponse> {
    return this.request<SiigoPurchaseResponse>({
      method: 'GET',
      url:
        SIIGO_API_BASE_URL +
        SIIGO_PURCHASES_PATH +
        '/' +
        encodeURIComponent(id),
      headers: this.buildAuthHeaders(accessToken, partnerId),
    });
  }

  async findPurchase(accessToken: string, id: string, partnerId?: string): Promise<SiigoPurchaseResponse | null> {
    try {
      const purchase = await this.getPurchase(accessToken, id, partnerId);
      if (!purchase || typeof purchase.id !== 'string' || purchase.id.toLowerCase() !== id.toLowerCase()) {
        throw new Error('SIIGO devolvió una respuesta de compra inválida. Vuelve a consultar.');
      }
      return purchase;
    }
    catch (error) {
      if (error instanceof SiigoHttpError && error.status === 404) return null;
      throw error;
    }
  }

  async updatePurchase(
    accessToken: string,
    id: string,
    payload: SiigoPurchaseRequestDto,
    partnerId?: string,
  ): Promise<SiigoPurchaseResponse> {
    return this.request<SiigoPurchaseResponse>({
      method: 'PUT',
      url:
        SIIGO_API_BASE_URL +
        SIIGO_PURCHASES_PATH +
        '/' +
        encodeURIComponent(id),
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async listPurchases(
    accessToken: string,
    page: number,
    pageSize: number,
    partnerId?: string,
  ): Promise<SiigoPurchasesListResponse> {
    return this.request<SiigoPurchasesListResponse>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PURCHASES_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        page,
        page_size: pageSize,
      },
    });
  }

  async deletePurchase(
    accessToken: string,
    siigoPurchaseId: string,
    partnerId?: string,
  ): Promise<SiigoSupportDocumentDeleteResponse> {
    return this.request<SiigoSupportDocumentDeleteResponse>({
      method: 'DELETE',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PURCHASES_PATH}/${encodeURIComponent(siigoPurchaseId)}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
    });
  }

  async createSupportDocument(
    accessToken: string,
    payload: SiigoSupportDocumentRequestDto,
    partnerId?: string,
  ): Promise<SiigoSupportDocumentResponse> {
    return this.request<SiigoSupportDocumentResponse>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PURCHASE_SUPPORT_DOCUMENTS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async deleteSupportDocument(
    accessToken: string,
    siigoSupportDocumentId: string,
    partnerId?: string,
  ): Promise<SiigoSupportDocumentDeleteResponse> {
    return this.request<SiigoSupportDocumentDeleteResponse>({
      method: 'DELETE',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PURCHASE_SUPPORT_DOCUMENTS_PATH}/${encodeURIComponent(siigoSupportDocumentId)}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
    });
  }

  async listDocumentTypes(
    accessToken: string,
    type: string,
    partnerId?: string,
  ): Promise<SiigoDocumentType[]> {
    const response = await this.request<
      SiigoDocumentType[] | { results?: SiigoDocumentType[] }
    >({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_DOCUMENT_TYPES_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        type,
      },
    });

    if (Array.isArray(response)) {
      return response;
    }

    return Array.isArray(response.results) ? response.results : [];
  }

  async listPaymentTypes(
    accessToken: string,
    documentType: string,
    partnerId?: string,
  ): Promise<SiigoPaymentType[]> {
    const response = await this.request<SiigoPaymentType[]>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PAYMENT_TYPES_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        document_type: documentType,
      },
    });

    return Array.isArray(response) ? response : [];
  }

  async listTaxes(
    accessToken: string,
    partnerId?: string,
  ): Promise<SiigoTax[]> {
    const response = await this.request<SiigoTax[]>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_TAXES_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
    });

    return Array.isArray(response) ? response : [];
  }

  async listCostCenters(
    accessToken: string,
    partnerId?: string,
  ): Promise<SiigoCostCenter[]> {
    const response = await this.request<SiigoCostCenter[]>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_COST_CENTERS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
    });

    return Array.isArray(response) ? response : [];
  }

  async listProducts(
    accessToken: string,
    page: number,
    pageSize: number,
    partnerId?: string,
  ): Promise<SiigoProductsListResponse> {
    return this.request<SiigoProductsListResponse>({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_PRODUCTS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        page,
        page_size: pageSize,
      },
    });
  }

  async listFixedAssets(
    accessToken: string,
    page: number,
    pageSize: number,
    partnerId?: string,
  ): Promise<SiigoFixedAssetsListResponse> {
    const response = await this.request<
      SiigoFixedAssetsListResponse | SiigoFixedAsset[]
    >({
      method: 'GET',
      url: `${SIIGO_API_BASE_URL}${SIIGO_FIXED_ASSETS_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      params: {
        page,
        page_size: pageSize,
      },
    });

    if (Array.isArray(response)) {
      return {
        pagination: {
          page,
          page_size: pageSize,
          total_results: response.length,
        },
        results: response,
      };
    }

    return response;
  }

  async createTestBalanceReport(
    accessToken: string,
    payload: SiigoTestBalanceReportRequest,
    partnerId?: string,
  ): Promise<SiigoTestBalanceReportResponse> {
    return this.request<SiigoTestBalanceReportResponse>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_TEST_BALANCE_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async createTestBalanceByThirdPartyReport(
    accessToken: string,
    payload: SiigoTestBalanceByThirdPartyReportRequest,
    partnerId?: string,
  ): Promise<SiigoTestBalanceReportResponse> {
    return this.request<SiigoTestBalanceReportResponse>({
      method: 'POST',
      url: `${SIIGO_API_BASE_URL}${SIIGO_TEST_BALANCE_BY_THIRD_PARTY_PATH}`,
      headers: this.buildAuthHeaders(accessToken, partnerId),
      data: payload,
    });
  }

  async downloadExternalFile(fileUrl: string): Promise<Buffer> {
    const response = await firstValueFrom(
      this.httpService.get(fileUrl, {
        responseType: 'arraybuffer',
        validateStatus: () => true,
      }),
    );

    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `No se pudo descargar el archivo Excel desde SIIGO (estado ${response.status}).`,
      );
    }

    return Buffer.from(response.data);
  }

  private buildAuthHeaders(
    accessToken: string,
    partnerId?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: formatAuthorizationHeader(accessToken),
      'Content-Type': 'application/json',
    };

    if (partnerId) {
      headers['Partner-Id'] = partnerId;
      headers['Partner-ID'] = partnerId;
    }

    return headers;
  }

  private async request<T>(config: AxiosRequestConfig): Promise<T> {
    const requestPreview = this.preview(config.data);

    this.logger.debug(
      `[SIIGO HTTP] ${config.method} ${config.url}${
        requestPreview ? ` body=${requestPreview}` : ''
      }`,
    );

    for (
      let attempt = 1;
      attempt <= SIIGO_RATE_LIMIT_MAX_ATTEMPTS;
      attempt += 1
    ) {
      const response = await firstValueFrom(
        this.httpService.request<T>({
          timeout: SIIGO_HTTP_TIMEOUT_MS,
          validateStatus: () => true,
          ...config,
        }),
      );

      if (response.status === 429 && attempt < SIIGO_RATE_LIMIT_MAX_ATTEMPTS) {
        const waitMs = SIIGO_RATE_LIMIT_BASE_DELAY_MS * attempt;

        this.logger.warn(
          `[SIIGO HTTP] ${config.method} ${config.url} respondió 429 (rate limit) — reintento ${attempt}/${SIIGO_RATE_LIMIT_MAX_ATTEMPTS - 1} en ${waitMs}ms.`,
        );

        await delay(waitMs);
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        const errorBody = this.preview(response.data);

        this.logger.error(
          `[SIIGO HTTP] ${config.method} ${config.url} respondió con estado ${response.status}: ${errorBody}` +
            (requestPreview ? ` | body enviado=${requestPreview}` : ''),
        );

        throw new SiigoHttpError(response.status,
          `SIIGO respondió con estado ${response.status}: ${errorBody}`,
        );
      }

      this.logger.debug(
        `[SIIGO HTTP] ${config.method} ${config.url} -> ${response.status} ${this.preview(response.data)}`,
      );

      return response.data;
    }

    throw new Error(
      `SIIGO respondió con estado 429 (rate limit) tras ${SIIGO_RATE_LIMIT_MAX_ATTEMPTS} intentos.`,
    );
  }

  private preview(value: unknown): string {
    if (value === undefined) {
      return '';
    }

    // Redact credential fields before truncating request and response previews.
    let parsedValue = value;
    if (typeof value === 'string') {
      try {
        parsedValue = JSON.parse(value);
      } catch {
        // Non-JSON responses remain available for diagnosing provider errors.
      }
    }

    const serialized =
      typeof parsedValue === 'string'
        ? parsedValue
        : JSON.stringify(parsedValue, (key, entry) =>
            /^(access_?key|access_?token|refresh_?token|token|password|authorization)$/i.test(
              key,
            )
              ? '[REDACTED]'
              : entry,
          );

    return serialized.length > LOG_BODY_PREVIEW_LIMIT
      ? `${serialized.slice(0, LOG_BODY_PREVIEW_LIMIT)}… (${serialized.length} chars)`
      : serialized;
  }
}
