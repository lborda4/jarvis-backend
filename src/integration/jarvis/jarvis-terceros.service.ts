import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SHARED_DEMO_COMPANY_ID, SHARED_DEMO_TOKEN } from '../../advisor/shared-demo.constants';
import { normalizeSupportDocumentType } from '../../invoices/helpers/support-document-type.helper';
import { mapWithConcurrency } from '../../common/helpers/concurrency.helper';
import { CompaniesRepository } from '../../company/repositories/companies.repository';
import { ElectronicDocumentsRepository } from '../../electronic-document/repositories/electronic-documents.repository';
import { normalizeJarvisDocumentNumber } from './helpers/jarvis-document-number.helper';
import { terceroPaymentMethods } from './helpers/jarvis-tercero-payment-methods.helper';
import { normalizeCopyEmails } from './helpers/jarvis-copy-emails.helper';
import { jarvisNitCheckDigit } from './helpers/jarvis-nit-check-digit';
import { IntegrationProvider } from '../enums/integration-provider.enum';
import { IntegrationsRepository } from '../repositories/integrations.repository';
import {
  CreateJarvisTercerosBulkResponseDto,
  CreateJarvisTerceroRequestDto,
  CreateJarvisTerceroResponseDto,
  CreateJarvisTercerosBulkRequestDto,
  JarvisTerceroDto,
  JarvisTercerosListResponseDto,
  ListJarvisMunicipalitiesResponseDto,
  ListJarvisTypeLiabilitiesResponseDto,
  ListJarvisTypeRegimesResponseDto,
  ListPendingJarvisSuppliersResponseDto,
  LookupJarvisTerceroNitResponseDto,
  PendingJarvisSupplierDto,
} from './dto/jarvis-tercero.dto';
import { JarvisTercero } from './entities/jarvis-tercero.entity';
import { JarvisDocumentType } from './enums/jarvis-document-type.enum';
import { jarvisBranchCode } from './helpers/jarvis-branch-code';
import { JarvisEntityType } from './enums/jarvis-entity-type.enum';
import { JarvisTaxRegime } from './enums/jarvis-tax-regime.enum';
import { normalizeJarvisCredentials } from './helpers/jarvis-credentials.helper';
import { JarvisDocumentPreparationService } from './jarvis-document-preparation.service';
import { NextPymeMasterCatalogService } from './nextpyme/nextpyme-master-catalog.service';
import { NextPymeRutService } from './nextpyme-rut.service';
import { JarvisTercerosRepository } from './repositories/jarvis-terceros.repository';

const PENDING_SUPPLIERS_LOOKUP_CONCURRENCY = 5;

const VALID_DOCUMENT_TYPES = new Set<string>(Object.values(JarvisDocumentType));
const VALID_ENTITY_TYPES = new Set<string>(Object.values(JarvisEntityType));
const VALID_TAX_REGIMES = new Set<string>(Object.values(JarvisTaxRegime));

/** Valor por defecto de "Tipo de responsabilidad" — código de la tabla
 * maestra de NextPyme type_liabilities, id 117 (pedido explícito). */
const DEFAULT_TAX_RESPONSIBILITY = 'R-99-PN';

/** Bogotá, D.C. — mismo fallback que NextPymeMasterCatalogService. */
const DEFAULT_MUNICIPALITY_ID = 149;

function parseCatalogId(value?: number | string | null): number | null {
  const parsed =
    typeof value === 'string' ? Number.parseInt(value, 10) : value;
  if (!Number.isInteger(parsed) || (parsed ?? 0) <= 0) {
    return null;
  }

  return parsed ?? null;
}

@Injectable()
export class JarvisTercerosService {
  constructor(
    private readonly integrationsRepository: IntegrationsRepository,
    private readonly jarvisTercerosRepository: JarvisTercerosRepository,
    private readonly nextPymeRutService: NextPymeRutService,
    private readonly electronicDocumentsRepository: ElectronicDocumentsRepository,
    private readonly jarvisDocumentPreparationService: JarvisDocumentPreparationService,
    private readonly nextPymeMasterCatalogService: NextPymeMasterCatalogService,
    private readonly companiesRepository: CompaniesRepository,
  ) {}

  /** Catálogo real de NextPyme (tabla maestra type_liabilities) para el
   * desplegable "Tipo de responsabilidad" al crear un tercero. */
  async listDocumentIdentifications(companyId?: string) {
    return { items: await this.nextPymeMasterCatalogService.getDocumentIdentifications(companyId) };
  }
  async listTypeLiabilities(companyId?: string): Promise<ListJarvisTypeLiabilitiesResponseDto> {
    const rows = await this.nextPymeMasterCatalogService.getTypeLiabilities(companyId);

    return {
      items: rows
        .filter((row) => row.code)
        .map((row) => ({
          id: row.id,
          code: String(row.code),
          name: row.name,
        })),
    };
  }

  /** Catálogo real de NextPyme (tabla maestra municipalities) para el
   * desplegable "Municipio" al crear un tercero. */
  async listMunicipalities(companyId?: string): Promise<ListJarvisMunicipalitiesResponseDto> {
    const rows = await this.nextPymeMasterCatalogService.getMunicipalities(companyId);

    return {
      items: rows
        .filter((row) => row.name)
        .map((row) => ({
          id: row.id,
          code: row.code ? String(row.code) : null,
          name: row.name,
        }))
        .sort((left, right) =>
          left.name.localeCompare(right.name, 'es', { sensitivity: 'base' }),
        ),
    };
  }

  /** Catálogo real de NextPyme (tabla maestra type_regime) para el
   * desplegable "Tipo de régimen" al crear un tercero. */
  async listTypeRegimes(companyId?: string): Promise<ListJarvisTypeRegimesResponseDto> {
    const rows = await this.nextPymeMasterCatalogService.getTypeRegimes(companyId);

    return {
      items: rows
        .filter((row) => row.name)
        .map((row) => ({
          id: row.id,
          code: row.code ? String(row.code) : null,
          name: row.name,
        })),
    };
  }

  async listPaymentMethods(companyId: string) {
    const company = this.requireCompanyId(companyId);
    await this.requireJarvisIntegration(company);
    return { items: terceroPaymentMethods(await this.nextPymeMasterCatalogService.getPaymentMethods(company)) };
  }

  async list(
    companyId: string,
    search?: string,
  ): Promise<JarvisTercerosListResponseDto> {
    const trimmedCompanyId = this.requireCompanyId(companyId);
    await this.requireJarvisIntegration(trimmedCompanyId);

    const items = await this.jarvisTercerosRepository.findByCompany(
      trimmedCompanyId,
      search,
    );
    let regimeNames = new Map<string, string>();
    try {
      regimeNames = await this.getTypeRegimeNameMap(trimmedCompanyId);
    } catch {
      regimeNames = new Map();
    }

    return {
      items: items.map((item) =>
        this.toDto(item, regimeNames.get('code:' + item.taxRegime) ?? regimeNames.get('id:' + item.typeRegimeId) ?? null),
      ),
      total: items.length,
    };
  }

  async remove(id: string, companyId: string): Promise<{ success: boolean }> {
    const company = this.requireCompanyId(companyId);
    await this.requireJarvisIntegration(company);
    const result = await this.jarvisTercerosRepository.deleteByIdAndCompany(id, company);
    if (!result.affected) throw new NotFoundException('El tercero no existe para esta empresa.');
    return { success: true };
  }

  async update(id: string, request: CreateJarvisTerceroRequestDto, companyId: string): Promise<CreateJarvisTerceroResponseDto> {
    return this.saveTercero(request, companyId, id);
  }

  async create(request: CreateJarvisTerceroRequestDto, companyId: string): Promise<CreateJarvisTerceroResponseDto> {
    return this.saveTercero(request, companyId);
  }

  private async saveTercero(
    request: CreateJarvisTerceroRequestDto,
    companyId: string,
    terceroId?: string,
  ): Promise<CreateJarvisTerceroResponseDto> {
    const trimmedCompanyId = this.requireCompanyId(companyId);
    const integration = await this.requireJarvisIntegration(trimmedCompanyId);

    const target = terceroId !== undefined
      ? await this.jarvisTercerosRepository.findByIdAndCompany(terceroId, trimmedCompanyId)
      : null;
    if (terceroId !== undefined && !target) throw new NotFoundException('El tercero no existe para esta empresa.');
    const branchCode = jarvisBranchCode(request.branch_code, target?.branchCode ?? 0);

    const identification = await this.nextPymeMasterCatalogService.resolveDocumentIdentification(
      request.document_type, trimmedCompanyId, request.type_document_identification_id ??
        (target?.documentType === normalizeSupportDocumentType(request.document_type) ? target.typeDocumentIdentificationId : undefined));
    const documentType = identification.value;

    const documentNumber = normalizeJarvisDocumentNumber(
      request.document_number,
    );
    if (!documentNumber) {
      throw new BadRequestException('El número de documento es obligatorio.');
    }

    const name = request.name?.trim();
    if (!name) {
      throw new BadRequestException('El nombre del tercero es obligatorio.');
    }

    const isNonResident = request.is_non_resident === undefined
      ? target?.isNonResident ?? null
      : request.is_non_resident;
    if (isNonResident !== null && typeof isNonResident !== 'boolean') {
      throw new BadRequestException('La residencia fiscal debe ser verdadera, falsa o sin definir.');
    }
    const entityType = request.entity_type;
    if (entityType && !VALID_ENTITY_TYPES.has(entityType)) {
      throw new BadRequestException('El tipo de persona no es válido.');
    }

    if (request.tax_regime && !VALID_TAX_REGIMES.has(request.tax_regime)) {
      throw new BadRequestException('El régimen tributario no es válido.');
    }

    const municipalityId = parseCatalogId(request.municipality_id);

    const existing =
      await this.jarvisTercerosRepository.findByCompanyAndDocument(
        trimmedCompanyId,
        documentType,
        documentNumber,
        branchCode,
      );

    if (existing && (terceroId === undefined || existing.id !== terceroId)) {
      throw new ConflictException(
        `El tercero ya está creado con ese tipo y número de documento y la sucursal ${branchCode}.`,
      );
    }

    const { taxRegime, typeRegimeId, taxResponsibility } = await this.resolveTaxSelection(request, trimmedCompanyId);
    const checkDigit = await this.resolveCheckDigit(trimmedCompanyId, documentType, documentNumber, request.check_digit,
      target?.documentType === documentType && target.documentNumber === documentNumber ? target.checkDigit : undefined);
    let paymentMethodId = target?.paymentMethodId ?? null;
    if (request.payment_method_id !== undefined) {
      if (!Number.isSafeInteger(request.payment_method_id) || request.payment_method_id < 1)
        throw new BadRequestException('Selecciona un método de pago válido.');
      const { items } = await this.listPaymentMethods(trimmedCompanyId);
      if (!items.some(method => method.id === request.payment_method_id))
        throw new BadRequestException('Selecciona Efectivo o Consignación bancaria.');
      paymentMethodId = request.payment_method_id;
    }
    const data = {
        paymentMethodId,
        typeDocumentIdentificationId: identification.id,
        companyId: trimmedCompanyId,
        integrationId: integration.id,
        documentType,
        documentNumber,
        branchCode,
        checkDigit,
        name,
        entityType: entityType ?? null,
        isNonResident,
        taxRegime: taxRegime ?? null,
        taxResponsibility,
        email: request.email?.trim() || null,
        copyEmails: normalizeCopyEmails(request.copy_emails === undefined ? target?.copyEmails ?? [] : request.copy_emails, request.email),
        phone: request.phone?.trim() || null,
        address: request.address?.trim() || null,
        municipalityId,
        typeRegimeId,
      };
    let tercero: JarvisTercero;
    try {
      tercero = await this.jarvisTercerosRepository.save(target ? Object.assign(target, data) : this.jarvisTercerosRepository.create(data));
    } catch (error) {
      const database = (error as { driverError?: { code?: string; constraint?: string } }).driverError;
      if (database?.code === '23505' && database.constraint === 'IDX_jarvis_terceros_company_document')
        throw new ConflictException(`El tercero ya está creado con ese tipo y número de documento y la sucursal ${branchCode}.`);
      throw error;
    }

    return {
      success: true,
      tercero: this.toDto(tercero),
    };
  }

  /**
   * Candidatos a crear para el modal de creación masiva: un proveedor
   * distinto por cada documento en "Requiere proveedor" (ver
   * findPendingSupplierCandidates), enriquecido con la consulta a NextPyme —
   * igual que el autocompletado del modal uno por uno (ver
   * CreateJarvisTerceroModal en el frontend), pero para todos los pendientes
   * de una vez. Si NextPyme falla para un proveedor puntual, ese proveedor
   * simplemente queda con el nombre que ya traía el documento importado y
   * sin correo — no tumba el listado completo.
   */
  async listPendingSuppliers(
    companyId: string,
  ): Promise<ListPendingJarvisSuppliersResponseDto> {
    const trimmedCompanyId = this.requireCompanyId(companyId);
    await this.requireJarvisIntegration(trimmedCompanyId);

    const pendingRows =
      await this.electronicDocumentsRepository.findPendingSupplierCandidates(
        trimmedCompanyId,
        IntegrationProvider.JARVIS,
      );
    const companyToken = await this.resolveCompanyNextPymeToken(
      trimmedCompanyId,
    );

    const items = await mapWithConcurrency<
      (typeof pendingRows)[number],
      PendingJarvisSupplierDto
    >(pendingRows, PENDING_SUPPLIERS_LOOKUP_CONCURRENCY, async (row) => {
      const documentType = normalizeSupportDocumentType(
        row.documentTypeThird ?? undefined,
      ) as JarvisDocumentType;
      const documentNumber = normalizeJarvisDocumentNumber(
        row.documentNumberThird,
      );

      let name = row.supplierName?.trim() || null;
      let email: string | null = null;

      if (documentNumber.length >= 5) {
        try {
          const lookup = await this.nextPymeRutService.lookupDocument(
            documentType,
            documentNumber,
            companyToken,
          );

          if (lookup.found) {
            name = lookup.name?.trim() || name;
            email = lookup.email?.trim() || null;
          }
        } catch {
          // Ver comentario del método: un fallo puntual no bloquea el resto.
        }
      }

      return {
        document_id: row.documentId,
        document_type: documentType,
        document_number: documentNumber,
        name,
        email,
      };
    });

    return { items };
  }

  /**
   * Crea varios terceros de una sola vez desde el modal de creación masiva.
   * A diferencia de `create`, un proveedor que ya tiene tercero no rompe el
   * lote entero — se cuenta como "skipped" y se sigue con el resto. Por cada
   * proveedor creado, reanuda la preparación de UN documento pendiente suyo
   * (`document_id`, tomado del listado de GET terceros/pending); el resto de
   * documentos del mismo proveedor se resuelven solos vía
   * resolvePendingSiblings en JarvisDocumentPreparationService.
   */
  async createBulk(
    request: CreateJarvisTercerosBulkRequestDto,
    companyId: string,
  ): Promise<CreateJarvisTercerosBulkResponseDto> {
    const trimmedCompanyId = this.requireCompanyId(companyId);
    const integration = await this.requireJarvisIntegration(trimmedCompanyId);

    const defaults = await this.resolveTaxSelection({}, trimmedCompanyId);
    let created = 0;
    let skipped = 0;
    const documentIdsToResume: string[] = [];

    for (const supplier of request.suppliers ?? []) {
      const documentType = normalizeSupportDocumentType(
        supplier.document_type,
      );
      const identification = await this.nextPymeMasterCatalogService.resolveDocumentIdentification(documentType, trimmedCompanyId);

      const documentNumber = normalizeJarvisDocumentNumber(
        supplier.document_number,
      );
      const name = supplier.name?.trim();
      if (!documentNumber || !name) {
        continue;
      }

      const existing =
        await this.jarvisTercerosRepository.findByCompanyAndDocument(
          trimmedCompanyId,
          documentType,
          documentNumber,
        );

      if (existing) {
        let changed = false;
        if (existing.typeDocumentIdentificationId == null) {
          existing.typeDocumentIdentificationId = identification.id; changed = true;
        }
        if (documentType === JarvisDocumentType.NIT && !existing.checkDigit?.trim()) {
          existing.checkDigit = await this.resolveCheckDigit(trimmedCompanyId, documentType, documentNumber); changed = true;
        }
        if (changed) await this.jarvisTercerosRepository.save(existing);
        skipped += 1;
        if (supplier.document_id?.trim()) {
          documentIdsToResume.push(supplier.document_id.trim());
        }
        continue;
      }

      await this.jarvisTercerosRepository.save(
        this.jarvisTercerosRepository.create({
          companyId: trimmedCompanyId,
          integrationId: integration.id,
          typeDocumentIdentificationId: identification.id,
          documentType,
          documentNumber,
          checkDigit: await this.resolveCheckDigit(trimmedCompanyId, documentType, documentNumber),
          name,
          entityType: null,
          taxRegime: defaults.taxRegime,
          taxResponsibility: defaults.taxResponsibility,
          email: supplier.email?.trim() || null,
          phone: null,
          address: null,
          municipalityId: DEFAULT_MUNICIPALITY_ID,
          typeRegimeId: defaults.typeRegimeId,
        }),
      );

      created += 1;
      if (supplier.document_id?.trim()) {
        documentIdsToResume.push(supplier.document_id.trim());
      }
    }

    if (documentIdsToResume.length > 0) {
      this.jarvisDocumentPreparationService.prepareDocumentsInBackground(
        documentIdsToResume,
        trimmedCompanyId,
      );
    }

    return { created, skipped };
  }

  async lookupNit(
    companyId: string,
    documentType?: string,
    identificationNumber?: string,
    documentIdentificationId?: number,
  ): Promise<LookupJarvisTerceroNitResponseDto> {
    const trimmedCompanyId = this.requireCompanyId(companyId);

    let resolvedDocumentType = documentType ?? JarvisDocumentType.NIT;
    if (documentIdentificationId != null) resolvedDocumentType = (await this.nextPymeMasterCatalogService.resolveDocumentIdentification(documentType, trimmedCompanyId, documentIdentificationId)).value;
    if (documentIdentificationId == null && !VALID_DOCUMENT_TYPES.has(resolvedDocumentType)) await this.nextPymeMasterCatalogService.resolveDocumentIdentificationId(resolvedDocumentType, trimmedCompanyId);

    const documentNumber = (identificationNumber ?? '')
      .split('-')[0]
      .replace(/\D/g, '');
    if (documentNumber.length < 5 || documentNumber.length > 15) {
      throw new BadRequestException(
        'Ingresa un número de documento válido de entre 5 y 15 dígitos.',
      );
    }

    const companyToken = await this.resolveCompanyNextPymeToken(
      trimmedCompanyId,
    );

    if (documentIdentificationId != null) return this.nextPymeRutService.lookupDocument(resolvedDocumentType, documentNumber, companyToken, documentIdentificationId);
    return this.nextPymeRutService.lookupDocument(
      resolvedDocumentType,
      documentNumber,
      companyToken,
    );
  }

  /** Complete missing NIT digits without overwriting an explicitly supplied or previously saved DV. */
  private async resolveCheckDigit(companyId: string, documentType: string, documentNumber: string, provided?: string, current?: string | null): Promise<string | null> {
    if (documentType !== JarvisDocumentType.NIT) {
      if (documentType !== JarvisDocumentType.CC) return null;
      const optionalDigit = String(provided ?? current ?? '').trim();
      if (optionalDigit && !/^[0-9]$/.test(optionalDigit)) throw new BadRequestException('El dígito de verificación debe ser un solo número.');
      return optionalDigit || null;
    }
    const digit = String(provided ?? '').trim();
    if (digit && !/^[0-9]$/.test(digit)) throw new BadRequestException('El dígito de verificación debe ser un solo número.');
    const calculated = jarvisNitCheckDigit(documentNumber);
    if (calculated === null) throw new BadRequestException('El NIT debe contener entre 1 y 15 dígitos, sin incluir el dígito de verificación.');
    if (digit) return digit;
    if (current != null && /^[0-9]$/.test(current.trim())) return current.trim();
    try {
      const token = await this.resolveCompanyNextPymeToken(companyId);
      const lookup = await this.nextPymeRutService.lookupDocument(JarvisDocumentType.NIT, documentNumber, token);
      const found = String(lookup.check_digit ?? '').trim();
      if (lookup.found && normalizeJarvisDocumentNumber(lookup.document_number) === documentNumber && /^[0-9]$/.test(found)) return found;
    } catch {
      // A missing lookup/token must not leave a numeric NIT without its deterministic DV.
    }
    return calculated;
  }

  /** Credencial exclusiva para consultas de terceros; la demo usa el emisor Jarvis. */
  private async resolveCompanyNextPymeToken(
    companyId: string,
  ): Promise<string | undefined> {
    // Only RUT/RUES lookups use the issuer credential. Keep the demo token
    // unchanged for document transmission, catalogs and every other operation.
    if (companyId === SHARED_DEMO_COMPANY_ID) {
      const issuer = await this.companiesRepository.findByNit('902086460');
      const token = issuer?.nextPymeToken?.trim();
      if (!token || token === SHARED_DEMO_TOKEN) {
        throw new ServiceUnavailableException(
          'Configura el token de NextPyme de Jarvis para consultar terceros en la demo.',
        );
      }
      return token;
    }
    const company = await this.companiesRepository.findById(companyId);
    return company?.nextPymeToken?.trim() || undefined;
  }

  private requireCompanyId(companyId: string): string {
    const trimmedCompanyId = companyId?.trim();

    if (!trimmedCompanyId) {
      throw new BadRequestException(
        'No se pudo determinar la empresa activa del usuario autenticado.',
      );
    }

    return trimmedCompanyId;
  }

  private async requireJarvisIntegration(companyId: string) {
    const jarvis =
      await this.integrationsRepository.findByCompanyAndProvider(
        companyId,
        IntegrationProvider.JARVIS,
      );

    if (jarvis) {
      return jarvis;
    }

    const siigo =
      await this.integrationsRepository.findByCompanyAndProvider(
        companyId,
        IntegrationProvider.SIIGO,
      );

    if (siigo) {
      return siigo;
    }

    throw new NotFoundException(
      'La empresa activa no tiene integración Jarvis o SIIGO configurada.',
    );
  }

  private async getTypeRegimeNameMap(companyId: string): Promise<Map<string, string>> {
    const rows = await this.nextPymeMasterCatalogService.getTypeRegimes(companyId);
    return new Map(
      rows
        .filter((row) => row.name)
        .flatMap((row) => [['id:' + row.id, row.name], ['code:' + row.code, row.name]] as [string, string][]),
    );
  }

  private async resolveTaxSelection(request: Pick<CreateJarvisTerceroRequestDto, 'tax_regime' | 'type_regime_id' | 'tax_responsibility'>, companyId: string) {
    const [regimes, liabilities] = await Promise.all([
      this.nextPymeMasterCatalogService.getTypeRegimes(companyId),
      this.nextPymeMasterCatalogService.getTypeLiabilities(companyId),
    ]);
    const code = request.tax_regime?.trim();
    const legacyId = parseCatalogId(request.type_regime_id);
    const regime = ['48', '49'].includes(code ?? '')
      ? regimes.find(row => String(row.code).trim() === code)
      : legacyId ? regimes.find(row => row.id === legacyId)
      : regimes.find(row => String(row.code).trim() === (code && code !== JarvisTaxRegime.SIMPLIFIED ? '48' : '49'));
    const liabilityCode = request.tax_responsibility?.trim().toUpperCase() || DEFAULT_TAX_RESPONSIBILITY;
    const liability = liabilities.find(row => String(row.code).trim().toUpperCase() === liabilityCode);
    if (!regime || !['48', '49'].includes(String(regime.code).trim()))
      throw new BadRequestException('Selecciona un régimen disponible en la tabla maestra de NextPyme.');
    if (!liability) throw new BadRequestException('Selecciona una responsabilidad disponible en la tabla maestra de NextPyme.');
    return { taxRegime: String(regime.code).trim() as JarvisTaxRegime, typeRegimeId: regime.id, taxResponsibility: String(liability.code).trim() };
  }

  private toDto(
    tercero: JarvisTercero,
    typeRegimeName?: string | null,
  ): JarvisTerceroDto {
    return {
      id: tercero.id,
      document_type: tercero.documentType,
      type_document_identification_id: tercero.typeDocumentIdentificationId ?? null,
      document_number: tercero.documentNumber,
      check_digit: tercero.checkDigit,
      name: tercero.name,
      entity_type: tercero.entityType,
      is_non_resident: tercero.isNonResident ?? null,
      tax_regime: tercero.taxRegime,
      tax_responsibility: tercero.taxResponsibility,
      email: tercero.email,
      copy_emails: tercero.copyEmails ?? [],
      phone: tercero.phone,
      address: tercero.address,
      municipality_id: tercero.municipalityId,
      type_regime_id: tercero.typeRegimeId,
      branch_code: tercero.branchCode ?? 0,
      payment_method_id: tercero.paymentMethodId ?? null,
      type_regime_name: typeRegimeName ?? null,
      created_at: tercero.createdAt.toISOString(),
      updated_at: tercero.updatedAt.toISOString(),
    };
  }
}
