import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { ElectronicDocument } from '../entities/electronic-document.entity';
import { ElectronicDocumentType } from '../enums/electronic-document-type.enum';
import {
  applyImportStatusFilters,
  COMPLETED_STATUSES,
  FAILED_STATUSES,
  IMPORT_ROW_STATUS_FILTER,
  ImportRowStatusFilter,
} from '../helpers/import-status-filter.helper';
import { ElectronicDocumentStatus } from '../enums/electronic-document-status.enum';
import { IntegrationProvider } from '../../integration/enums/integration-provider.enum';
import { readAiCost } from '../helpers/electronic-document-ai-cost.helper';

export interface FindElectronicDocumentsFilters {
  provider?: IntegrationProvider;
  documentIds?: string[];
  electronicDocumentType?: ElectronicDocumentType;
  status?: string;
  companyId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  search?: string;
  supplierNits?: string[];
  issueDates?: string[];
  issueDateFrom?: string;
  issueDateTo?: string;
  siigoDocumentNumbers?: string[];
  importStatuses?: ImportRowStatusFilter[];
  page: number;
  limit: number;
}

export interface ElectronicDocumentFilterOptions {
  issueDates: string[];
  siigoDocumentNumbers: string[];
  importStatuses: ImportRowStatusFilter[];
  suppliers: Array<{ nit: string; name: string }>;
}

@Injectable()
export class ElectronicDocumentsRepository {
  constructor(
    @InjectRepository(ElectronicDocument)
    private readonly repository: Repository<ElectronicDocument>,
  ) {}

  create(
    data: Pick<
      ElectronicDocument,
      | 'companyId'
      | 'cufe'
      | 'documentNumberThird'
      | 'documentTypeThird'
      | 'electronicDocumentType'
      | 'status'
      | 'supplierExistsInSiigo'
      | 'payload'
    > & Partial<Pick<ElectronicDocument, 'provider'>>,
  ): ElectronicDocument {
    return this.repository.create(data);
  }

  async save(document: ElectronicDocument): Promise<ElectronicDocument> {
    if (!document.id) return this.repository.save(document);
    return this.repository.manager.transaction(async (manager) => {
      const documents = manager.getRepository(ElectronicDocument);
      const current = await documents.findOne({
        where: { id: document.id, companyId: document.companyId },
        lock: { mode: 'pessimistic_write' },
      });
      // A payload saved by another worker must not undo a legacy assignment.
      if (current?.provider && !document.provider) {
        document.provider = current.provider;
        document.status = current.status;
        document.supplierExistsInSiigo = current.supplierExistsInSiigo;
      }
      // GET /generation puede terminar mientras el contador o la IA guardan
      // una copia anterior del payload. El costo vigente siempre se conserva.
      const cost = readAiCost(current?.payload?.aiSuggestion);
      if (cost && document.payload) {
        document.payload.aiSuggestion = {
          retentions: [], ...document.payload.aiSuggestion, ...cost,
        };
      }
      return documents.save(document);
    });
  }

  /** Do not load invoice payload/draft for PDF downloads. */
  findDownloadContext(id: string): Promise<ElectronicDocument | null> {
    return this.repository.findOne({
      where: { id },
      select: {
        id: true,
        companyId: true,
        cufe: true,
        electronicDocumentType: true,
        company: { id: true, nextPymeToken: true },
      },
      relations: { company: true },
    });
  }

  findById(id: string): Promise<ElectronicDocument | null> {
    return this.repository.findOne({
      where: { id },
      relations: { company: true },
    });
  }

  /** Facturas de compra de esta empresa sin cuenta/producto, para completar
   * al entrar al historial — no hay barrido global. */
  findMissingPurchaseAiSuggestions(
    companyId: string,
    limit = 100,
  ): Promise<Array<{ id: string; companyId: string }>> {
    return this.repository.query(
      `
      SELECT d.id, d.company_id AS "companyId"
      FROM electronic_documents d
      WHERE d.company_id = $1
        AND d.provider = 'SIIGO'
        AND d.electronic_document_type = 'PURCHASE_INVOICE'
        AND d.status NOT IN ('PURCHASE_CREATED', 'COMPLETED')
        AND d.already_in_siigo = false
        AND EXISTS (SELECT 1 FROM integrations g WHERE g.company_id = d.company_id AND g.provider = 'SIIGO' AND g.active = true)
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(d.payload->'items') WITH ORDINALITY AS entry(item, position)
          WHERE coalesce(item->'accountMapping'->>'code', '') = ''
            AND coalesce(d.draft->'items'->((position - 1)::int)->>'producto', '') = ''
            AND NOT (item ? 'aiSuggestion')
            AND coalesce((CASE
              WHEN item ? 'aiSuggestion' THEN item->'aiSuggestion'
              WHEN d.payload->'aiSuggestion' ? 'items' THEN d.payload->'aiSuggestion'->'items'->((position - 1)::int)
              ELSE d.payload->'aiSuggestion'
            END)->'account'->>'code', '') = ''
            AND coalesce((CASE
              WHEN item ? 'aiSuggestion' THEN item->'aiSuggestion'
              WHEN d.payload->'aiSuggestion' ? 'items' THEN d.payload->'aiSuggestion'->'items'->((position - 1)::int)
              ELSE d.payload->'aiSuggestion'
            END)->'product'->>'code', '') = ''
        )
      ORDER BY d.created_at, d.id LIMIT $2
    `,
      [companyId, limit],
    );
  }

  async assignProviderIfUnset(id: string, companyId: string, provider: IntegrationProvider): Promise<void> {
    await this.repository.createQueryBuilder().update(ElectronicDocument)
      .set({
        provider,
        supplierExistsInSiigo: () => "CASE WHEN status IN ('PURCHASE_CREATED', 'COMPLETED') THEN supplier_exists_in_siigo ELSE NULL END",
        status: () => "CASE WHEN status IN ('PURCHASE_CREATED', 'COMPLETED') THEN status ELSE 'PENDING' END",
      })
      .where('id = :id AND company_id = :companyId AND provider IS NULL', { id, companyId })
      .execute();
  }

  async deleteById(id: string): Promise<void> {
    await this.repository.delete({ id });
  }

  /** Variante en lote de findById+deleteById — evita 2×N round trips a la
   * BD (uno por documento) cuando se borran muchos registros de una vez
   * desde el dashboard; ver deleteLocalDocuments en el service. */
  findByCompanyAndIds(
    companyId: string,
    ids: string[],
  ): Promise<ElectronicDocument[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.repository.find({
      where: { companyId, id: In(ids) },
    });
  }

  async deleteByIds(ids: string[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    await this.repository.delete({ id: In(ids) });
  }

  async findAll(
    filters: FindElectronicDocumentsFilters,
  ): Promise<{ items: ElectronicDocument[]; total: number }> {
    const query = this.repository
      .createQueryBuilder('document')
      .leftJoin('document.company', 'company')
      .addSelect(['company.id', 'company.name'])
      .orderBy('document.createdAt', 'DESC');

    if (filters.electronicDocumentType) {
      query.andWhere(
        'document.electronicDocumentType = :electronicDocumentType',
        {
          electronicDocumentType: filters.electronicDocumentType,
        },
      );
    }

    if (filters.provider) {
      query.andWhere('(document.provider = :provider OR document.provider IS NULL)', { provider: filters.provider });
    }

    if (filters.status?.trim()) {
      query.andWhere('document.status = :status', {
        status: filters.status.trim(),
      });
    }

    if (filters.companyId?.trim()) {
      query.andWhere('document.companyId = :companyId', {
        companyId: filters.companyId.trim(),
      });
    }

    if (filters.documentIds?.length) {
      query.andWhere('document.id IN (:...documentIds)', {
        documentIds: filters.documentIds,
      });
    }

    if (filters.dateFrom) {
      query.andWhere('document.createdAt >= :dateFrom', {
        dateFrom: filters.dateFrom,
      });
    }

    if (filters.dateTo) {
      query.andWhere('document.createdAt <= :dateTo', {
        dateTo: filters.dateTo,
      });
    }

    if (filters.search?.trim() && filters.electronicDocumentType === ElectronicDocumentType.PURCHASE_INVOICE) {
      const term = '%' + filters.search.trim().replace(/[\\%_]/g, (character) => '\\' + character) + '%';
      query.andWhere("(document.cufe ILIKE :term OR document.payload->'invoice'->>'number' ILIKE :term)", { term });
    } else if (filters.search?.trim()) {
      const term = `%${filters.search.trim()}%`;
      query.andWhere(
        new Brackets((qb) => {
          qb.where('document.cufe ILIKE :term', { term })
            .orWhere('document.documentNumberThird ILIKE :term', { term })
            .orWhere("document.payload->'invoice'->>'number' ILIKE :term", {
              term,
            })
            .orWhere("document.payload->'supplier'->>'name' ILIKE :term", {
              term,
            })
            .orWhere(
              "document.payload->'supplier'->>'documentNumber' ILIKE :term",
              { term },
            );
        }),
      );
    }

    if (filters.supplierNits?.length) {
      query.andWhere('document.documentNumberThird IN (:...supplierNits)', {
        supplierNits: filters.supplierNits,
      });
    }

    if (filters.issueDates?.length) {
      query.andWhere(
        "document.payload->'invoice'->>'issueDate' IN (:...issueDates)",
        { issueDates: filters.issueDates },
      );
    }

    if (filters.issueDateFrom) {
      query.andWhere(
        "document.payload->'invoice'->>'issueDate' >= :issueDateFrom",
        { issueDateFrom: filters.issueDateFrom },
      );
    }

    if (filters.issueDateTo) {
      query.andWhere(
        "document.payload->'invoice'->>'issueDate' <= :issueDateTo",
        { issueDateTo: filters.issueDateTo },
      );
    }

    if (filters.siigoDocumentNumbers?.length) {
      query.andWhere(
        'document.siigoDocumentNumber IN (:...siigoDocumentNumbers)',
        { siigoDocumentNumbers: filters.siigoDocumentNumbers },
      );
    }

    applyImportStatusFilters(query, filters.importStatuses ?? []);

    const total = await query.getCount();
    const items = await query
      .skip((filters.page - 1) * filters.limit)
      .take(filters.limit)
      .getMany();

    return { items, total };
  }

  async findFilterOptions(
    companyId: string,
    electronicDocumentType?: ElectronicDocumentType,
    provider?: IntegrationProvider,
  ): Promise<ElectronicDocumentFilterOptions> {
    const baseQuery = this.repository
      .createQueryBuilder('document')
      .where('document.companyId = :companyId', { companyId });

    if (provider) {
      baseQuery.andWhere('(document.provider = :provider OR document.provider IS NULL)', { provider });
    }

    if (electronicDocumentType) {
      baseQuery.andWhere(
        'document.electronicDocumentType = :electronicDocumentType',
        {
          electronicDocumentType,
        },
      );
    }

    const issueDateRows = await baseQuery
      .clone()
      .select("DISTINCT document.payload->'invoice'->>'issueDate'", 'issueDate')
      .andWhere("document.payload->'invoice'->>'issueDate' IS NOT NULL")
      .andWhere("document.payload->'invoice'->>'issueDate' <> ''")
      .orderBy("document.payload->'invoice'->>'issueDate'", 'ASC')
      .getRawMany<{ issueDate: string }>();

    const siigoNumberRows = await baseQuery
      .clone()
      .select('DISTINCT document.siigoDocumentNumber', 'siigoDocumentNumber')
      .andWhere('document.siigoDocumentNumber IS NOT NULL')
      .orderBy('document.siigoDocumentNumber', 'ASC')
      .getRawMany<{ siigoDocumentNumber: string }>();

    const supplierRows = await baseQuery
      .clone()
      .select('document.documentNumberThird', 'nit')
      .addSelect("document.payload->'supplier'->>'name'", 'name')
      .andWhere('document.documentNumberThird IS NOT NULL')
      .andWhere("document.documentNumberThird <> ''")
      .distinct(true)
      .orderBy("document.payload->'supplier'->>'name'", 'ASC')
      .getRawMany<{ nit: string; name: string | null }>();

    const statusRows = await baseQuery
      .clone()
      .select('document.status', 'status')
      .addSelect('document.supplierExistsInSiigo', 'supplierExistsInSiigo')
      .addSelect('document.alreadyInSiigo', 'alreadyInSiigo')
      .getRawMany<{
        status: string;
        supplierExistsInSiigo: boolean | null;
        alreadyInSiigo: boolean;
      }>();

    const importStatuses = new Set<ImportRowStatusFilter>();

    for (const row of statusRows) {
      importStatuses.add(
        mapRawDocumentToImportStatus(
          row.status,
          row.supplierExistsInSiigo,
          row.alreadyInSiigo,
        ),
      );
    }

    return {
      issueDates: issueDateRows
        .map((row) => row.issueDate?.trim())
        .filter((value): value is string => Boolean(value)),
      siigoDocumentNumbers: siigoNumberRows
        .map((row) => row.siigoDocumentNumber?.trim())
        .filter((value): value is string => Boolean(value)),
      importStatuses: [...importStatuses].sort((left, right) =>
        left.localeCompare(right, 'es', { sensitivity: 'base' }),
      ),
      suppliers: supplierRows
        .map((row) => ({
          nit: row.nit.trim(),
          name: row.name?.trim() || row.nit.trim(),
        }))
        .filter((supplier) => supplier.nit.length > 0),
    };
  }

  /**
   * Un candidato por proveedor distinto (NIT + tipo de documento) que sigue
   * en "Requiere proveedor" (mismo criterio que el bracket REQUIERE_PROVEEDOR
   * de applyImportStatusFilters: supplierExistsInSiigo=false o status
   * SUPPLIER_NOT_FOUND, sin contar fallidos/completados) — pensado para los
   * modales de creación masiva de terceros (tanto Jarvis como SIIGO, de ahí
   * que no tenga nada específico de ninguno de los dos proveedores): agrupa
   * las filas repetidas de un mismo proveedor en un solo candidato a crear,
   * con el id del documento más reciente para poder reanudar su preparación
   * (y la de sus hermanos, ver resolvePendingSiblings en
   * JarvisDocumentPreparationService / SiigoSupplierCreationService) apenas
   * se cree el tercero.
   */
  async findPendingSupplierCandidates(companyId: string, provider?: IntegrationProvider): Promise<
    Array<{
      documentId: string;
      documentNumberThird: string;
      documentTypeThird: string | null;
      supplierName: string | null;
    }>
  > {
    const rows = await this.repository
      .createQueryBuilder('document')
      .distinctOn([
        'document.documentNumberThird',
        'document.documentTypeThird',
      ])
      .select('document.id', 'documentId')
      .addSelect('document.documentNumberThird', 'documentNumberThird')
      .addSelect('document.documentTypeThird', 'documentTypeThird')
      .addSelect("document.payload->'supplier'->>'name'", 'supplierName')
      .where('document.companyId = :companyId', { companyId })
      .andWhere('(document.provider = :provider OR document.provider IS NULL)', { provider: provider ?? IntegrationProvider.SIIGO })
      .andWhere('document.documentNumberThird IS NOT NULL')
      .andWhere("document.documentNumberThird <> ''")
      .andWhere(
        new Brackets((qb) => {
          qb.where('document.supplierExistsInSiigo = false').orWhere(
            'document.status = :supplierNotFoundStatus',
            {
              supplierNotFoundStatus:
                ElectronicDocumentStatus.SUPPLIER_NOT_FOUND,
            },
          );
        }),
      )
      .andWhere('document.status NOT IN (:...excludedStatuses)', {
        excludedStatuses: [...FAILED_STATUSES, ...COMPLETED_STATUSES],
      })
      .orderBy('document.documentNumberThird', 'ASC')
      .addOrderBy('document.documentTypeThird', 'ASC')
      .addOrderBy('document.createdAt', 'DESC')
      .getRawMany<{
        documentId: string;
        documentNumberThird: string;
        documentTypeThird: string | null;
        supplierName: string | null;
      }>();

    return rows;
  }

  findByCompanySupplierAndStatus(
    companyId: string,
    documentNumberThird: string,
    status: ElectronicDocumentStatus,
    excludeId?: string,
    provider?: IntegrationProvider,
  ): Promise<ElectronicDocument[]> {
    const query = this.repository
      .createQueryBuilder('document')
      .where('document.companyId = :companyId', { companyId })
      .andWhere('document.documentNumberThird = :documentNumberThird', {
        documentNumberThird,
      })
      .andWhere('document.status = :status', { status });
    if (provider) query.andWhere('document.provider = :provider', { provider });
    // Creating a supplier from the catalog has no source document to exclude.
    if (excludeId?.trim()) query.andWhere('document.id != :excludeId', { excludeId: excludeId.trim() });
    return query.getMany();
  }

  /** Documentos ya existentes para esas CUFEs en esa empresa — usado para no
   * duplicar un documento si una fila de import se reprocesa (ej. worker
   * caído justo después de crear el documento pero antes de guardar su id
   * en la fila del job). Devuelve un Map<cufe, documentId> para lookup O(1). */
  async findByCompanyAndCufes(
    companyId: string,
    cufes: string[],
    provider?: IntegrationProvider,
  ): Promise<Map<string, string>> {
    if (cufes.length === 0) {
      return new Map();
    }

    const rows = await this.repository.find({
      where: { companyId, cufe: In(cufes), ...(provider ? { provider } : {}) },
      select: { id: true, cufe: true },
    });

    return new Map(
      rows
        .filter((row): row is ElectronicDocument & { cufe: string } =>
          Boolean(row.cufe),
        )
        .map((row) => [row.cufe, row.id]),
    );
  }

  async findDistinctCompanies(): Promise<
    Array<{ id: string; name: string; nit: string }>
  > {
    const rows = await this.repository
      .createQueryBuilder('document')
      .innerJoin('document.company', 'company')
      .select('company.id', 'id')
      .addSelect('company.name', 'name')
      .addSelect('company.nit', 'nit')
      .distinct(true)
      .orderBy('company.name', 'ASC')
      .getRawMany<{ id: string; name: string; nit: string }>();

    return rows;
  }
}

function mapRawDocumentToImportStatus(
  status: string,
  supplierExistsInSiigo: boolean | null,
  alreadyInSiigo: boolean,
): ImportRowStatusFilter {
  if (status === ElectronicDocumentStatus.PURCHASE_CREATED) {
    // alreadyInSiigo SÍ es una columna real (a diferencia de
    // "requiresReview"), así que esta distinción no tiene el límite de
    // "solo se sabe para la página cargada" que sigue aplicando a
    // REQUIERE_REVISION más abajo (ver comentario al final del archivo).
    return alreadyInSiigo
      ? IMPORT_ROW_STATUS_FILTER.EXISTENTE_EN_SIIGO
      : IMPORT_ROW_STATUS_FILTER.LISTA;
  }

  if (
    status === ElectronicDocumentStatus.PURCHASE_FAILED ||
    status === ElectronicDocumentStatus.FAILED
  ) {
    return IMPORT_ROW_STATUS_FILTER.ERROR;
  }

  if (
    supplierExistsInSiigo !== true &&
    supplierExistsInSiigo !== false &&
    status !== ElectronicDocumentStatus.SUPPLIER_NOT_FOUND &&
    status !== ElectronicDocumentStatus.PURCHASE_CREATED
  ) {
    return IMPORT_ROW_STATUS_FILTER.EN_PROCESO;
  }

  if (
    supplierExistsInSiigo === false ||
    status === ElectronicDocumentStatus.SUPPLIER_NOT_FOUND
  ) {
    return IMPORT_ROW_STATUS_FILTER.REQUIERE_PROVEEDOR;
  }

  return IMPORT_ROW_STATUS_FILTER.PENDIENTE;
}
