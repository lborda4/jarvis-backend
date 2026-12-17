import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { withPostgresAdvisoryLock } from '../common/helpers/postgres-advisory-lock.helper';
import { ElectronicDocument } from '../electronic-document/entities/electronic-document.entity';
import { ElectronicDocumentStatus } from '../electronic-document/enums/electronic-document-status.enum';
import { ElectronicDocumentType } from '../electronic-document/enums/electronic-document-type.enum';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { JarvisSalesInvoice } from '../integration/jarvis/entities/jarvis-sales-invoice.entity';
import { JarvisRadianEvent } from '../integration/jarvis/entities/jarvis-radian-event.entity';
import { JarvisResolutionKind } from '../integration/jarvis/enums/jarvis-resolution-kind.enum';
import { IntegrationsRepository } from '../integration/repositories/integrations.repository';
import { Plan } from './entities/plan.entity';
import { SubscriptionStatus } from './enums/subscription-status.enum';
import { PlansRepository } from './repositories/plans.repository';
import { jarvisConsumptionStart, jarvisDocumentLimit, jarvisManualDocumentsUsed, jarvisSubscriptionPeriod } from './jarvis-subscription';
import { assignJarvisCertificateTerm, type JarvisCertificateTerm } from './jarvis-certificate-term';
import { isSiigoTokenPlan } from './siigo-token-plan';
import { subscriptionAccess } from './subscription-access';
import { sessionBillingStatus, type SessionBillingStatus } from './session-billing-status';

export type DocumentQuotaNoticeCode = 'LOW' | 'EXHAUSTED';

export interface DocumentQuotaNotice {
  code: DocumentQuotaNoticeCode;
  message: string;
  remaining: number;
  documentLimit: number;
  documentsUsed: number;
}

export interface DocumentQuotaSnapshot { documentLimit: number | null; documentsUsed: number; remaining: number | null; }
export interface PlanSubscriptionSnapshot {
  expiresAt?: string | null;
  expired?: boolean;
  notStarted?: boolean;
  documentQuotas?: Partial<Record<ElectronicDocumentType, DocumentQuotaSnapshot>>;
  quotaNotice?: DocumentQuotaNotice | null;
  status: SubscriptionStatus | null;
  startedAt: string | null;
  documentLimit: number | null;
  documentsUsed: number;
  remaining: number | null;
  includedDocumentTypes: ElectronicDocumentType[];
  plan: {
    id: string;
    name: string;
    code: string;
    documentLimit: number | null;
    includedDocumentTypes: ElectronicDocumentType[];
  } | null;
}

const JARVIS_BILLABLE_KINDS = [
  JarvisResolutionKind.ELECTRONIC_INVOICE,
  JarvisResolutionKind.SUPPORT_DOCUMENT,
] as const;

const JARVIS_LOW_QUOTA_RATIO = 0.1;

const ALLOWED_DOCUMENT_TYPES = new Set<ElectronicDocumentType>([
  ElectronicDocumentType.SUPPORT_DOCUMENT,
  ElectronicDocumentType.PURCHASE_INVOICE,
]);

@Injectable()
export class PlanSubscriptionService {
  constructor(
    private readonly plansRepository: PlansRepository,
    @Inject(forwardRef(() => IntegrationsRepository))
    private readonly integrationsRepository: IntegrationsRepository,
    @InjectRepository(ElectronicDocument)
    private readonly electronicDocumentsRepository: Repository<ElectronicDocument>,
    @InjectRepository(JarvisSalesInvoice)
    private readonly jarvisSalesInvoicesRepository: Repository<JarvisSalesInvoice>,
    @InjectRepository(JarvisRadianEvent)
    private readonly radianEventsRepository: Repository<JarvisRadianEvent>,
  ) {}
  async withSiigoQuotaLock<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return withPostgresAdvisoryLock(this.electronicDocumentsRepository.manager.connection, 'siigo-quota:' + companyId, work);
  }

  async withJarvisQuotaLock<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return withPostgresAdvisoryLock(this.electronicDocumentsRepository.manager.connection, 'jarvis-quota:' + companyId, work);
  }

  private limitFor(integration: Integration, type: ElectronicDocumentType): number | null {
    const override = integration.provider === IntegrationProvider.SIIGO ? integration.documentLimits?.[type] : undefined;
    return override !== undefined ? override : integration.plan?.documentLimit ?? null;
  }

  async saveSiigoDocumentLimits(companyId: string, limits: { purchaseInvoice: number | null; supportDocument: number | null }): Promise<PlanSubscriptionSnapshot> {
    for (const value of [limits?.purchaseInvoice, limits?.supportDocument]) {
      if (value !== null && (!Number.isSafeInteger(value) || value! < 0)) throw new BadRequestException('Los cupos deben ser enteros mayores o iguales a cero, o null para ilimitado.');
    }
    return this.withSiigoQuotaLock(companyId, async () => {
      const integration = await this.integrationsRepository.findByCompanyAndProviderWithPlan(companyId, IntegrationProvider.SIIGO);
      if (!integration) throw new NotFoundException('La empresa no tiene integración Siigo.');
      integration.includedDocumentTypes = [...ALLOWED_DOCUMENT_TYPES];
      integration.subscriptionStatus ??= SubscriptionStatus.ACTIVE;
      integration.documentLimits = { [ElectronicDocumentType.PURCHASE_INVOICE]: limits.purchaseInvoice, [ElectronicDocumentType.SUPPORT_DOCUMENT]: limits.supportDocument };
      await this.integrationsRepository.save(integration);
      return this.buildSnapshot(integration);
    });
  }

  /** Login/bootstrap snapshot: stored certificates, selected resolutions and existing quota counters. No provider requests. */
  async getSessionBillingStatus(companyId: string): Promise<SessionBillingStatus> {
    const integrations = await this.integrationsRepository.findAllByCompanyId(companyId);
    const rows = await Promise.all(integrations
      .filter(item => item.companyId === companyId && item.active && [IntegrationProvider.JARVIS, IntegrationProvider.SIIGO].includes(item.provider))
      .map(async integration => ({ integration, subscription: await this.buildSnapshot(integration) })));
    return sessionBillingStatus(companyId, rows);
  }

  async getSubscription(
    companyId: string,
    provider: IntegrationProvider,
  ): Promise<PlanSubscriptionSnapshot> {
    const integration =
      await this.integrationsRepository.findByCompanyAndProviderWithPlan(
        companyId,
        provider,
      );

    if (!integration) {
      return this.emptySnapshot();
    }

    return this.buildSnapshot(integration);
  }

  async assertCanMutate(companyId: string, provider: IntegrationProvider) {
    const integration = await this.integrationsRepository.findByCompanyAndProviderWithPlan(companyId, provider);
    if (integration && !subscriptionAccess(integration).canWrite)
      throw new ForbiddenException('La suscripción está vencida o inactiva. Solo puedes consultar documentos.');
  }

  resolveIncludedDocumentTypes(
    integration: Integration,
  ): ElectronicDocumentType[] {
    if (isSiigoTokenPlan(integration.plan)) return [ElectronicDocumentType.PURCHASE_INVOICE];
    if (integration.provider === IntegrationProvider.JARVIS) {
      return [...ALLOWED_DOCUMENT_TYPES];
    }

    const fromIntegration = this.normalizeDocumentTypes(
      integration.includedDocumentTypes,
    );

    if (fromIntegration.length > 0) {
      return fromIntegration;
    }

    return this.normalizeDocumentTypes(integration.plan?.includedDocumentTypes);
  }

  /**
   * Todo-o-nada: lanza ForbiddenException si `quantity` no cabe completo en
   * el cupo restante del plan. Pensado para creaciones de UN documento (o un
   * lote chico) donde no tiene sentido crear "una parte" — ver
   * resolveAllowedQuantity para el caso de lotes grandes (ej. importación
   * masiva de Factura de compra) donde sí conviene procesar hasta agotar el
   * cupo en vez de rechazar todo.
   */
  async assertCanCreateDocuments(params: {
    companyId: string;
    provider: IntegrationProvider;
    documentType: ElectronicDocumentType;
    quantity: number;
  }): Promise<void> {
    const { quantity } = params;
    const { allowed, documentLimit, documentsUsed } =
      await this.resolveAllowedQuantity({
        companyId: params.companyId,
        provider: params.provider,
        documentType: params.documentType,
        requestedQuantity: quantity,
      });

    if (allowed < quantity) {
      throw new ForbiddenException(
        this.buildLimitReachedMessage(
          documentLimit,
          documentsUsed,
          quantity,
          params.provider,
        ),
      );
    }
  }

  /**
   * Devuelve cuántos de los `requestedQuantity` documentos pedidos caben en
   * el cupo restante del plan (0..requestedQuantity), en vez de solo
   * aceptar/rechazar todo el lote — así el llamador puede procesar hasta
   * agotar el cupo y reportar el resto como pendiente por límite de plan, en
   * vez de descartar una importación completa porque excede el límite total
   * del plan (ej. 500 filas contra un plan de 100 documentos). Sigue
   * lanzando ForbiddenException para las condiciones que SÍ son todo-o-nada
   * (sin plan activo, suscripción suspendida, tipo de documento no
   * incluido) — esas no tienen un "parcial" razonable.
   */
  async resolveAllowedQuantity(params: {
    companyId: string;
    provider: IntegrationProvider;
    documentType: ElectronicDocumentType;
    requestedQuantity: number;
  }): Promise<{
    allowed: number;
    documentLimit: number | null;
    documentsUsed: number;
  }> {
    const { companyId, provider, documentType, requestedQuantity } = params;

    const integration =
      await this.integrationsRepository.findByCompanyAndProviderWithPlan(
        companyId,
        provider,
      );

    if (!integration || (!integration.plan?.id && !(integration.provider === IntegrationProvider.SIIGO && integration.documentLimits))) {
      throw new ForbiddenException(
        'La integración no tiene un plan activo. Contacte al administrador.',
      );
    }

    if (integration.subscriptionStatus !== SubscriptionStatus.ACTIVE) {
      throw new ForbiddenException(
        'La suscripción de esta integración está suspendida o cancelada. Contacte al administrador.',
      );
    }

    if (provider === IntegrationProvider.JARVIS && jarvisSubscriptionPeriod(integration).expired) {
      throw new ForbiddenException('La suscripción anual venció. Renueva el plan para seguir enviando documentos.');
    }
    if (provider === IntegrationProvider.JARVIS && jarvisSubscriptionPeriod(integration).notStarted) {
      throw new ForbiddenException('La vigencia de la suscripción Jarvis aún no ha comenzado.');
    }
    if (provider === IntegrationProvider.SIIGO && !subscriptionAccess(integration).canWrite)
      throw new ForbiddenException('La suscripción SIIGO venció. Solo puedes consultar documentos; no puedes importar ni realizar cambios.');

    if (isSiigoTokenPlan(integration.plan)) throw new ForbiddenException('Tu token permite descargar compras. No incluye causación ni envío a Siigo.');

    const includedTypes = this.resolveIncludedDocumentTypes(integration);
    const isJarvis = provider === IntegrationProvider.JARVIS;

    if (!isJarvis && !includedTypes.includes(documentType)) {
      throw new ForbiddenException(
        `La suscripción no incluye el tipo de documento ${documentType}.`,
      );
    }

    const documentLimit = isJarvis
      ? jarvisDocumentLimit(integration)
      : this.limitFor(integration, documentType);

    if (requestedQuantity <= 0) {
      return { allowed: 0, documentLimit, documentsUsed: 0 };
    }

    if (documentLimit == null) {
      return { allowed: requestedQuantity, documentLimit: null, documentsUsed: 0 };
    }

    const startedAt = isJarvis ? jarvisConsumptionStart(integration) : integration.subscriptionStartedAt ?? integration.createdAt;
    const documentsUsed = isJarvis
      ? await this.countJarvisBillableDocuments(companyId, startedAt) + jarvisManualDocumentsUsed(integration)
      : await this.countDocumentsSince(
          companyId,
          documentType,
          startedAt,
          provider,
        );
    const remaining = Math.max(0, documentLimit - documentsUsed);

    return {
      allowed: Math.min(requestedQuantity, remaining),
      documentLimit,
      documentsUsed,
    };
  }

  private buildLimitReachedMessage(
    documentLimit: number | null,
    documentsUsed: number,
    requestedQuantity: number,
    provider?: IntegrationProvider,
  ): string {
    const remaining =
      documentLimit == null ? null : Math.max(0, documentLimit - documentsUsed);

    if (provider === IntegrationProvider.JARVIS && remaining === 0) {
      return 'Se le acabaron los documentos disponibles del plan. Las notas crédito, débito y de ajuste siguen siendo ilimitadas durante la vigencia del plan.';
    }

    return (
      `Ha alcanzado el límite del plan (${documentLimit} documentos). ` +
      `Usados: ${documentsUsed}, disponibles: ${remaining}, solicitados: ${requestedQuantity}.`
    );
  }

  async assignPlan(params: {
    integration: Integration;
    planId: string;
    subscriptionStatus?: SubscriptionStatus;
    restartSubscription?: boolean;
    includedDocumentTypes?: ElectronicDocumentType[];
    jarvisCertificateTerm?: JarvisCertificateTerm;
  }): Promise<Integration> {
    const plan = await this.plansRepository.findById(params.planId);

    if (!plan) {
      throw new NotFoundException('El plan seleccionado no existe o está inactivo.');
    }

    if (plan.provider !== params.integration.provider) {
      throw new BadRequestException(
        `El plan ${plan.code} no aplica para la integración ${params.integration.provider}.`,
      );
    }

    const wasTokenPlan = isSiigoTokenPlan(params.integration.plan);
    const tokenPlan = isSiigoTokenPlan(plan);
    const shouldRestart =
      params.restartSubscription === true || !params.integration.planId;

    if (params.integration.provider === IntegrationProvider.JARVIS && !params.jarvisCertificateTerm)
      throw new BadRequestException('Consulta la vigencia del certificado digital antes de asignar un plan Jarvis.');

    params.integration.plan = plan;
    params.integration.subscriptionStatus =
      params.subscriptionStatus ?? SubscriptionStatus.ACTIVE;

    if (params.includedDocumentTypes !== undefined) {
      params.integration.includedDocumentTypes = this.normalizeDocumentTypes(
        params.includedDocumentTypes,
      );
    } else if (
      this.normalizeDocumentTypes(params.integration.includedDocumentTypes)
        .length === 0
    ) {
      params.integration.includedDocumentTypes = this.normalizeDocumentTypes(
        plan.includedDocumentTypes,
      );
    }

    if (shouldRestart || !params.integration.subscriptionStartedAt) {
      params.integration.subscriptionStartedAt = new Date();
    }

    if (params.integration.provider === IntegrationProvider.JARVIS) {
      assignJarvisCertificateTerm(params.integration, params.jarvisCertificateTerm!);
      params.integration.commercialTopUps = [];
      params.integration.pendingInitialDocuments = plan.documentLimit === null ? 0 : plan.documentLimit + 1;
    }

    if (tokenPlan || wasTokenPlan) {
      if (tokenPlan) {
        params.integration.includedDocumentTypes = [ElectronicDocumentType.PURCHASE_INVOICE];
        params.integration.documentLimits = null;
      } else if (params.includedDocumentTypes === undefined) {
        params.integration.includedDocumentTypes = this.normalizeDocumentTypes(plan.includedDocumentTypes);
      }
      return this.electronicDocumentsRepository.manager.connection.transaction(async manager => {
        await manager.query("SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))", [params.integration.companyId]);
        const saved = await manager.getRepository(Integration).save(params.integration);
        if (tokenPlan) {
          await manager.query(`INSERT INTO purchase_download_accounts(company_id,plan_id,active) VALUES($1,$2,true)
            ON CONFLICT(company_id) DO UPDATE SET plan_id=$2,active=true,updated_at=now()`, [saved.companyId, plan.id]);
        } else {
          await manager.query('UPDATE purchase_download_accounts SET active=false,updated_at=now() WHERE company_id=$1', [saved.companyId]);
        }
        return saved;
      });
    }
    return this.integrationsRepository.save(params.integration);
  }

  async updateIncludedDocumentTypes(
    integration: Integration,
    documentTypes: ElectronicDocumentType[],
  ): Promise<Integration> {
    integration.includedDocumentTypes =
      this.normalizeDocumentTypes(documentTypes);
    return this.integrationsRepository.save(integration);
  }

  async updateSubscriptionStatus(
    integration: Integration,
    status: SubscriptionStatus,
  ): Promise<Integration> {
    integration.subscriptionStatus = status;
    return this.integrationsRepository.save(integration);
  }

  normalizeDocumentTypes(
    documentTypes?: ElectronicDocumentType[] | null,
  ): ElectronicDocumentType[] {
    const unique = [
      ...new Set(
        (documentTypes ?? []).filter((type) =>
          ALLOWED_DOCUMENT_TYPES.has(type),
        ),
      ),
    ];

    return unique;
  }

  private async buildSnapshot(
    integration: Integration,
  ): Promise<PlanSubscriptionSnapshot> {
    const plan = integration.plan;
    if (isSiigoTokenPlan(plan)) {
      const [account] = await this.electronicDocumentsRepository.manager.query(`SELECT a.active,a.expires_at,
        (SELECT count(*)::int FROM purchase_download_documents d WHERE d.company_id=a.company_id AND d.created_at>=a.period_start) used
        FROM purchase_download_accounts a WHERE a.company_id=$1`, [integration.companyId]);
      const used = account?.used ?? 0;
      const limit = plan!.documentLimit;
      const remaining = limit === null ? null : Math.max(0, limit - used);
      return { status: !account?.active ? SubscriptionStatus.SUSPENDED : integration.subscriptionStatus,
        startedAt: integration.subscriptionStartedAt?.toISOString() ?? null,
        expiresAt: account?.expires_at ? new Date(account.expires_at).toISOString() : null,
        expired: Boolean(account?.expires_at && new Date(account.expires_at) <= new Date()),
        documentLimit: limit, documentsUsed: used, remaining,
        includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE],
        plan: { id: plan!.id, name: plan!.name, code: plan!.code, documentLimit: limit, includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE] } };
    }
    const includedDocumentTypes = this.resolveIncludedDocumentTypes(integration);

    if (!plan && !(integration.provider === IntegrationProvider.SIIGO && integration.documentLimits)) {
      return {
        ...this.emptySnapshot(),
        status: integration.subscriptionStatus,
        startedAt: integration.subscriptionStartedAt?.toISOString() ?? null,
        includedDocumentTypes,
      };
    }

    const isJarvis = integration.provider === IntegrationProvider.JARVIS;
    const period = isJarvis ? jarvisSubscriptionPeriod(integration) : null;
    const inactive = period?.expired || period?.notStarted;
    const siigoAccess = integration.provider === IntegrationProvider.SIIGO ? subscriptionAccess(integration) : null;
    const startedAt = isJarvis ? jarvisConsumptionStart(integration) : integration.subscriptionStartedAt ?? integration.createdAt;
    const usagePerType = isJarvis
      ? []
      : await Promise.all(
          includedDocumentTypes.map((documentType) =>
            this.countDocumentsSince(integration.companyId, documentType, startedAt, integration.provider),
          ),
        );
    const documentQuotas = integration.provider === IntegrationProvider.SIIGO
      ? Object.fromEntries(includedDocumentTypes.map((type, index) => {
          const documentLimit = this.limitFor(integration, type);
          const documentsUsed = usagePerType[index];
          return [type, { documentLimit, documentsUsed, remaining: documentLimit === null ? null : Math.max(0, documentLimit - documentsUsed) }];
        })) : undefined;
    const documentsUsed = isJarvis
      ? inactive ? 0 : await this.countJarvisBillableDocuments(integration.companyId, startedAt) + jarvisManualDocumentsUsed(integration)
      : usagePerType.reduce((sum, count) => sum + count, 0);
    const quotaValues = documentQuotas ? Object.values(documentQuotas) : [];
    const documentLimit = documentQuotas
      ? (quotaValues.some(quota => quota.documentLimit === null) ? null : quotaValues.reduce((sum, quota) => sum + quota.documentLimit!, 0))
      : isJarvis ? jarvisDocumentLimit(integration) : plan?.documentLimit ?? null;
    const remaining = documentQuotas
      ? (quotaValues.some(quota => quota.remaining === null) ? null : quotaValues.reduce((sum, quota) => sum + quota.remaining!, 0))
      : documentLimit === null ? null : Math.max(0, documentLimit - documentsUsed);

    return {
      status: integration.subscriptionStatus,
      startedAt: period?.start.toISOString() ?? integration.subscriptionStartedAt?.toISOString() ?? null,
      documentLimit,
      documentsUsed,
      remaining: period?.expired || period?.notStarted ? 0 : remaining,
      includedDocumentTypes,
      ...(isJarvis
        ? { expiresAt: period?.end?.toISOString() ?? null, expired: period?.expired ?? false, notStarted: period?.notStarted ?? false, quotaNotice: period?.expired || period?.notStarted ? null : this.buildJarvisQuotaNotice(documentLimit, documentsUsed, remaining) }
        : {}),
      ...(siigoAccess ? { expiresAt: siigoAccess.expiresAt, expired: siigoAccess.expired, notStarted: false } : {}),
      ...(documentQuotas ? { documentQuotas } : {}),
      plan: plan ? {
        id: plan.id,
        name: plan.name,
        code: plan.code,
        documentLimit: plan.documentLimit,
        includedDocumentTypes: plan.includedDocumentTypes ?? [],
      } : null,
    };
  }

  private async countDocumentsSince(
    companyId: string,
    documentType: ElectronicDocumentType,
    since: Date,
    provider: IntegrationProvider,
  ): Promise<number> {
    const query = this.electronicDocumentsRepository
      .createQueryBuilder('document')
      .where('document.companyId = :companyId', { companyId })
      .andWhere('document.electronicDocumentType = :documentType', {
        documentType,
      })
      .andWhere('document.status = :status', {
        status: ElectronicDocumentStatus.PURCHASE_CREATED,
      })
      .andWhere('document.createdAt >= :since', { since });
    if (provider === IntegrationProvider.SIIGO) query.andWhere('document.alreadyInSiigo = :alreadyInSiigo', { alreadyInSiigo: false });
    return query.getCount();
  }

  /** Documentos enviados y eventos RADIAN aceptados por la DIAN. */
  private async countJarvisBillableDocuments(
    companyId: string,
    since: Date,
  ): Promise<number> {
    const [supportDocuments, salesDocuments, radianEvents, payrollDocuments] = await Promise.all([
      this.countDocumentsSince(
        companyId,
        ElectronicDocumentType.SUPPORT_DOCUMENT,
        since,
        IntegrationProvider.JARVIS,
      ),
      this.jarvisSalesInvoicesRepository
        .createQueryBuilder('invoice')
        .where('invoice.companyId = :companyId', { companyId })
        .andWhere('invoice.documentKind IN (:...kinds)', {
          kinds: [...JARVIS_BILLABLE_KINDS],
        })
        .andWhere('invoice.sentAt >= :since', { since })
        .getCount(),
      this.radianEventsRepository
        .createQueryBuilder('event')
        .where('event.companyId = :companyId', { companyId })
        .andWhere('event.status = :status', { status: 'sent' })
        .andWhere('event.sentAt >= :since', { since })
        .getCount(),
      this.electronicDocumentsRepository.query(
        `SELECT count(*)::int AS used FROM jarvis_payroll_documents WHERE company_id=$1 AND original_id IS NULL AND sent_at >= $2 AND status IN ('ACCEPTED','PROCESSING','UNCERTAIN')`,
        [companyId, since],
      ).then(rows => Number(rows[0]?.used ?? 0)),
    ]);
    return supportDocuments + salesDocuments + radianEvents + payrollDocuments;
  }

  buildJarvisQuotaNotice(
    documentLimit: number | null,
    documentsUsed: number,
    remaining: number | null,
  ): DocumentQuotaNotice | null {
    if (documentLimit == null || remaining == null) {
      return null;
    }

    if (remaining <= 0) {
      return {
        code: 'EXHAUSTED',
        message: 'Se le acabaron los documentos disponibles del plan.',
        remaining: 0,
        documentLimit,
        documentsUsed,
      };
    }

    if (remaining <= documentLimit * JARVIS_LOW_QUOTA_RATIO) {
      return {
        code: 'LOW',
        message: `Le quedan ${remaining} de ${documentLimit} documentos disponibles. Se le están acabando.`,
        remaining,
        documentLimit,
        documentsUsed,
      };
    }

    return null;
  }

  private emptySnapshot(): PlanSubscriptionSnapshot {
    return {
      status: null,
      startedAt: null,
      documentLimit: null,
      documentsUsed: 0,
      remaining: null,
      includedDocumentTypes: [],
      plan: null,
    };
  }
}
