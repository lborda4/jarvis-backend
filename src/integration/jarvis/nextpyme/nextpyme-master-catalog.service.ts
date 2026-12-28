import { documentIdentificationValue } from '../helpers/jarvis-document-identifications';
import { payrollContractOptions } from '../helpers/payroll-contract-types.helper';
import { CompaniesRepository } from '../../../company/repositories/companies.repository';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { IntegrationProvider } from '../../enums/integration-provider.enum';
import { normalizeJarvisCredentials } from '../helpers/jarvis-credentials.helper';
import { IntegrationsRepository } from '../../repositories/integrations.repository';
import {
  NextPymeApiClient,
  NextPymeMasterRow,
  NextPymeResolution,
} from './nextpyme-api.client';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const RESOLUTIONS_CACHE_TTL_MS = CACHE_TTL_MS;
const MAX_RESOLUTION_CACHE_ENTRIES = 100;
const SUPPORT_DOCUMENT_TYPE_ID = 11;
const ELECTRONIC_INVOICE_TYPE_ID = 1;
const DEFAULT_MUNICIPALITY_ID = 149; // Bogotá, D.C.
const DEFAULT_UNIT_MEASURE_ID = 70; // Unidad
const DEFAULT_ITEM_IDENTIFICATION_ID = 4;
const DEFAULT_GENERATION_TRANSMISSION_ID = 1;
const IVA_TAX_ID = 1;

interface CacheEntry<T> {
  loadedAt: number;
  value: T;
}

@Injectable()
export class NextPymeMasterCatalogService {
  private readonly resolutionsCache = new Map<string, CacheEntry<NextPymeResolution[]> & { credentials: string }>();
  private readonly resolutionsInFlight = new Map<string, { credentials: string; promise: Promise<NextPymeResolution[]> }>();
  private readonly cache = new Map<string, CacheEntry<NextPymeMasterRow[]>>();
  private readonly tableInFlight = new Map<
    string,
    Promise<NextPymeMasterRow[]>
  >();

  constructor(
    private readonly nextPymeApiClient: NextPymeApiClient,
    private readonly companies: CompaniesRepository,
    private readonly integrations: IntegrationsRepository,
  ) {}

  async requireCompanyToken(companyId?: string): Promise<string> {
    const company = companyId?.trim()
      ? await this.companies.findById(companyId.trim())
      : null;
    const token = company?.nextPymeToken?.trim();
    if (!token)
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado.',
      );
    return token;
  }

  getSupportDocumentTypeId(): number {
    return SUPPORT_DOCUMENT_TYPE_ID;
  }

  async getDocumentIdentifications(companyId?: string) {
    const rows = await this.getTable('type_document_identifications', await this.requireCompanyToken(companyId));
    const valid = rows.filter(row => Number.isSafeInteger(row.id) && row.id > 0);
    if (!valid.length) throw new ServiceUnavailableException('No se pudieron cargar los tipos de documento de NextPyme. Intenta nuevamente.');
    return valid;
  }
  async resolveDocumentIdentification(value: string | undefined, companyId: string, selectedId?: number | null) {
    const rows = await this.getDocumentIdentifications(companyId);
    if (selectedId != null && (!Number.isSafeInteger(selectedId) || selectedId < 1)) throw new ServiceUnavailableException('Selecciona un identificador válido de NextPyme.');
    const type = String(value ?? 'NIT').trim().toUpperCase();
    const matches = rows.filter(row => selectedId != null ? row.id === selectedId : documentIdentificationValue(row) === type || String(row.code ?? '').trim().toUpperCase() === type);
    if (matches.length !== 1) throw new ServiceUnavailableException('El identificador de documento no está disponible en el catálogo de NextPyme.');
    return { ...matches[0], value: documentIdentificationValue(matches[0]) };
  }
  async resolveDocumentIdentificationId(value: string, companyId?: string): Promise<number> {
    const rows = await this.getDocumentIdentifications(companyId);
    const type = String(value ?? '').trim().toUpperCase();
    const matches = rows.filter(row => documentIdentificationValue(row) === type || String(row.code ?? '').trim().toUpperCase() === type);
    if (matches.length !== 1) throw new ServiceUnavailableException('El tipo de documento del tercero no corresponde a un tipo disponible en NextPyme. Actualiza el tercero.');
    return matches[0].id;
  }

  async getPayrollWorkerCatalogs(companyId: string) {
    const token=await this.requireCompanyToken(companyId);
    const [workerTypes,workerSubtypes,identifications,paymentMethods,contracts]=await Promise.all([
      this.getTable('type_workers',token),this.getTable('sub_type_workers',token),
      this.getPayrollDocumentIdentifications(token),this.getTable('payment_methods',token),
      this.getTable('type_contracts',token),
    ]);
    return {workerTypes,workerSubtypes,identifications,paymentMethods,contractTypes: payrollContractOptions(contracts)};
  }

  private async getPayrollDocumentIdentifications(token: string): Promise<NextPymeMasterRow[]> {
    const rows = await this.getTable('payroll_type_document_identifications', token);
    if (!rows.length) {
      throw new ServiceUnavailableException('No se pudieron cargar los tipos de documento de nómina desde NextPyme. Intenta nuevamente.');
    }
    return rows;
  }

  async getPayrollOvertimeSurcharges(companyId: string) {
    const rows = await this.getTable('type_overtime_surcharges', await this.requireCompanyToken(companyId));
    if (!rows.length) throw new ServiceUnavailableException('No pudimos cargar los recargos de nómina. Intenta de nuevo.');
    return rows;
  }

  async getPayrollDisabilityTypes(companyId: string) {
    const rows = await this.getTable('type_disabilities', await this.requireCompanyToken(companyId));
    if (!rows.length) throw new ServiceUnavailableException('No se pudieron cargar los tipos de incapacidad de NextPyme. Intenta nuevamente.');
    return rows;
  }

  async getPayrollPeriodId(companyId: string, frequency: 'Mensual' | 'Quincenal') {
    const rows = await this.getTable('payroll_periods', await this.requireCompanyToken(companyId));
    const row = rows.find(row => row.name?.trim().toLocaleLowerCase('es') === frequency.toLocaleLowerCase('es') && row.state !== false && row.state !== 0 && row.state !== '0' && row.state !== 'false' && !row.deleted_at);
    if (!row) throw new ServiceUnavailableException('No se pudo consultar el período de nómina de NextPyme. Intenta nuevamente.');
    return row.id;
  }
  async getPayrollLawDeductions(companyId: string) {
    const rows = await this.getTable('type_law_deductions', await this.requireCompanyToken(companyId));
    const active = rows.filter(row => row.state !== false && row.state !== 0 && row.state !== '0' && row.state !== 'false' && !row.deleted_at);
    if (!active.length) throw new ServiceUnavailableException('No se pudieron cargar los tipos de deducción de ley de NextPyme. Intenta nuevamente.');
    return active;
  }

  getElectronicInvoiceTypeId(): number {
    return ELECTRONIC_INVOICE_TYPE_ID;
  }

  invalidateResolutionsCache(companyId: string): void {
    this.resolutionsCache.delete(companyId.trim());
    this.resolutionsInFlight.delete(companyId.trim());
  }

  async listResolutions(companyId?: string, options?: { force?: boolean }): Promise<NextPymeResolution[]> {
    const testEnvironment = this.nextPymeApiClient.usesTestResolutionEndpoint();
    // Validate current credentials before reading cached company data.
    const [idSoftware, token] = await Promise.all([
      testEnvironment ? Promise.resolve('') : this.requireIdSoftware(companyId),
      this.requireCompanyToken(companyId),
    ]);
    const company = companyId!.trim();
    const credentials = JSON.stringify([testEnvironment, idSoftware, token]);
    const cached = this.resolutionsCache.get(company);
    if (!options?.force && cached?.credentials === credentials && Date.now() - cached.loadedAt < RESOLUTIONS_CACHE_TTL_MS)
      return cached.value;
    const inFlight = this.resolutionsInFlight.get(company);
    if (inFlight?.credentials === credentials) return inFlight.promise;

    const promise = this.nextPymeApiClient.listResolutions(idSoftware, token).then(value => {
      // An invalidation or credential change must not let an older response refill the cache.
      if (this.resolutionsInFlight.get(company)?.promise === promise) {
        this.resolutionsCache.delete(company);
        this.resolutionsCache.set(company, { credentials, value, loadedAt: Date.now() });
        while (this.resolutionsCache.size > MAX_RESOLUTION_CACHE_ENTRIES)
          this.resolutionsCache.delete(this.resolutionsCache.keys().next().value!);
      }
      return value;
    }).finally(() => {
      if (this.resolutionsInFlight.get(company)?.promise === promise) this.resolutionsInFlight.delete(company);
    });
    this.resolutionsInFlight.set(company, { credentials, promise });
    return promise;
  }

  private async requireIdSoftware(companyId?: string): Promise<string> {
    const trimmedCompanyId = companyId?.trim();
    const [jarvis, siigo] = trimmedCompanyId
      ? await Promise.all([
          this.integrations.findByCompanyAndProvider(
            trimmedCompanyId,
            IntegrationProvider.JARVIS,
          ),
          this.integrations.findByCompanyAndProvider(
            trimmedCompanyId,
            IntegrationProvider.SIIGO,
          ),
        ])
      : [null, null];

    const candidates = [jarvis, siigo].map((integration) =>
      normalizeJarvisCredentials(integration?.credentials ?? {}),
    );
    const idSoftware = candidates
      .map((credentials) => credentials.id_software)
      .map((value) => value?.trim())
      .find(Boolean);

    if (!idSoftware) {
      throw new ServiceUnavailableException(
        'Falta configurar el IDSoftware de esta empresa. Solicita al administrador que lo registre para consultar las resoluciones.',
      );
    }

    return idSoftware;
  }

  getDefaultUnitMeasureId(): number {
    return DEFAULT_UNIT_MEASURE_ID;
  }

  getDefaultItemIdentificationId(): number {
    return DEFAULT_ITEM_IDENTIFICATION_ID;
  }

  getDefaultGenerationTransmissionId(): number {
    return DEFAULT_GENERATION_TRANSMISSION_ID;
  }

  getIvaTaxId(): number {
    return IVA_TAX_ID;
  }

  async getNoteDiscrepancyResponses(kind: 'credit' | 'debit', companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      kind === 'debit' ? 'debit_note_discrepancy_responses' : 'credit_note_discrepancy_responses',
      await this.requireCompanyToken(companyId),
    );
  }
  async getTypeRejections(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'type_rejections',
      await this.requireCompanyToken(companyId),
    );
  }

  async getTaxes(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable('taxes', await this.requireCompanyToken(companyId));
  }

  async getPaymentMethods(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'payment_methods',
      await this.requireCompanyToken(companyId),
    );
  }

  async getPaymentForms(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'payment_forms',
      await this.requireCompanyToken(companyId),
    );
  }

  async getTypeCurrencies(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'type_currencies',
      await this.requireCompanyToken(companyId),
    );
  }

  async resolveCurrencyId(
    codeOrName?: string | null,
    companyId?: string,
  ): Promise<number | null> {
    const currencies = await this.getTypeCurrencies(companyId);
    const needle = this.normalizeText(codeOrName);

    if (!needle) {
      return null;
    }

    const byCode = currencies.find(
      (item) => this.normalizeText(item.code) === needle,
    );
    if (byCode) {
      return byCode.id;
    }

    const byName = currencies.find((item) =>
      this.normalizeText(item.name).includes(needle),
    );
    return byName?.id ?? null;
  }

  async getMunicipalities(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'municipalities',
      await this.requireCompanyToken(companyId),
    );
  }

  /** Unidades de medida DIAN (tabla maestra `unit_measures`). El catálogo es
   * se consulta y cachea con el token propio de cada empresa. */
  async getUnitMeasures(tokenOverride?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable('unit_measures', tokenOverride);
  }

  async getTypeLiabilities(companyId?: string): Promise<NextPymeMasterRow[]> {
    return this.getTable(
      'type_liabilities',
      await this.requireCompanyToken(companyId),
    );
  }

  async getTypeRegimes(companyId?: string): Promise<NextPymeMasterRow[]> {
    const token = await this.requireCompanyToken(companyId);
    let lastError: unknown;
    for (const table of ['type_regimes', 'type_regime']) {
      try {
        const rows = (await this.getTable(table, token))
          .filter(row => ['48', '49'].includes(String(row.code).trim()));
        if (rows.length) return rows;
      } catch (error) { lastError = error; }
    }
    if (lastError) throw lastError;
    return [];
  }

  async resolveMunicipalityId(
    municipalityName?: string | null,
    cityName?: string | null,
    cityCode?: string | null,
    companyId?: string,
  ): Promise<number> {
    const municipalities = await this.getMunicipalities(companyId);
    const code = cityCode?.replace(/\D/g, '');

    if (code) {
      const byCode = municipalities.find(
        (item) => String(item.code ?? '').replace(/\D/g, '') === code,
      );
      if (byCode) {
        return byCode.id;
      }
    }

    const candidates = [municipalityName, cityName]
      .map((value) => this.normalizeText(value))
      .filter(Boolean);

    for (const candidate of candidates) {
      const exact = municipalities.find(
        (item) => this.normalizeText(item.name) === candidate,
      );
      if (exact) {
        return exact.id;
      }
    }

    for (const candidate of candidates) {
      const partial = municipalities.find((item) =>
        this.normalizeText(item.name).includes(candidate),
      );
      if (partial) {
        return partial.id;
      }
    }

    return DEFAULT_MUNICIPALITY_ID;
  }

  async resolveLiabilityId(
    codeOrName?: string | null,
    companyId?: string,
  ): Promise<number> {
    const liabilities = await this.getTypeLiabilities(companyId);
    const needle = this.normalizeText(codeOrName);

    if (needle) {
      const byCode = liabilities.find(
        (item) => this.normalizeText(item.code) === needle,
      );
      if (byCode) {
        return byCode.id;
      }

      const byName = liabilities.find((item) =>
        this.normalizeText(item.name).includes(needle),
      );
      if (byName) {
        return byName.id;
      }
    }

    const fallback = !needle && liabilities.find(
      (item) => this.normalizeText(item.code) === 'r99pn',
    );
    if (fallback) return fallback.id;
    throw new ServiceUnavailableException('No se pudo identificar la responsabilidad tributaria en la tabla maestra de NextPyme.');
  }

  async resolveRegimeId(
    vatRegime?: string | null,
    companyId?: string,
  ): Promise<number> {
    const regimes = await this.getTypeRegimes(companyId);
    const needle = this.normalizeText(vatRegime);

    if (
      needle.includes('nonvat') ||
      needle.includes('noresponsable') ||
      needle === '49'
    ) {
      const nonResponsible = regimes.find(
        (item) =>
          this.normalizeText(item.code) === '49' ||
          this.normalizeText(item.name).includes('noresponsable'),
      );
      if (nonResponsible) {
        return nonResponsible.id;
      }
      throw new ServiceUnavailableException('No se pudo identificar el régimen no responsable de IVA en el catálogo de emisión.');
    }

    if (needle && !['48', 'vatresponsible', 'responsabledeiva'].includes(needle))
      throw new ServiceUnavailableException('El código de régimen no existe en la tabla maestra de NextPyme.');
    const responsible = regimes.find(
      (item) =>
        this.normalizeText(item.code) === '48' ||
        (this.normalizeText(item.name).includes('responsabledeiva') && !this.normalizeText(item.name).includes('noresponsable')),
    );

    if (responsible) return responsible.id;
    throw new ServiceUnavailableException('No se pudo identificar el régimen responsable de IVA en el catálogo de emisión.');
  }

  private async getTable(
    table: string,
    tokenOverride?: string,
  ): Promise<NextPymeMasterRow[]> {
    if (!tokenOverride?.trim())
      throw new ServiceUnavailableException(
        'La empresa no tiene un token de NextPyme configurado.',
      );
    const cacheKey = tokenOverride.trim() + ':' + table;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);

    if (cached?.value.length && now - cached.loadedAt < CACHE_TTL_MS) {
      return cached.value;
    }

    const inFlight = this.tableInFlight.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const request = this.nextPymeApiClient
      .fetchMasterTable(table, tokenOverride)
      .then((value) => {
        if (value.length) this.cache.set(cacheKey, { loadedAt: now, value });
        return value;
      })
      .finally(() => {
        this.tableInFlight.delete(cacheKey);
      });

    this.tableInFlight.set(cacheKey, request);
    return request;
  }

  private normalizeText(value?: string | null): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase()
      .trim();
  }
}
