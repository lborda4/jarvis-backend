import { attachmentMetadata, readInvoiceAttachment } from '../integration/jarvis/helpers/jarvis-invoice-attachment.helper';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { BILLING_BANK_TRANSFER } from './bank-transfer.config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { DataSource, In, MoreThan } from 'typeorm';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { initialBillingPurchases } from './initial-billing-purchases';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { Plan } from '../plan/entities/plan.entity';
import { PlanSubscriptionService } from '../plan/plan-subscription.service';
import {
  isTopUpCompatible,
  listJarvisTopUps,
  resolveJarvisTopUps,
} from '../plan/jarvis-top-ups';
import { subscriptionAccess } from '../plan/subscription-access';
import { certificateExpiration, companyTrackingDueDate } from '../admin/company-tracking';
import {
  BillingOrder,
  type BillingItem,
  type BillingSnapshot,
} from './billing-order.entity';
import {
  BILLING_CHECKOUT_GATEWAY,
  type BillingCheckoutGateway,
} from './billing-checkout.gateway';

export interface CreateBillingOrder {
  clientRequestId: string;
  kind: 'RENEWAL' | 'TOP_UP';
  planIds?: string[];
  topUpCodes?: string[];
  snapshot: BillingSnapshot;
}
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function billingAmountCents(price: unknown): number {
  const value = Number(price),
    cents = Math.round(value * 100);
  if (
    price == null ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(cents) ||
    cents <= 0 ||
    cents > 99999999999999
  )
    throw new BadRequestException(
      'Este producto todavía no tiene un precio de venta disponible.',
    );
  return cents;
}
export function billingSnapshot(
  company: Company,
  integrations: Integration[],
): BillingSnapshot {
  return {
    dueDate: companyTrackingDueDate({ ...company, integrations }),
    integrations: integrations
      .map((item) => ({
        provider: item.provider,
        planId: item.plan?.id ?? null,
        cycleId: item.jarvisDocumentCycle?.id ?? null,
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider)),
  };
}
export function sameSnapshot(a: unknown, b: BillingSnapshot): boolean {
  if (!a || typeof a !== 'object') return false;
  const value = a as BillingSnapshot;
  return (
    value.dueDate === b.dueDate &&
    Array.isArray(value.integrations) &&
    value.integrations.length === b.integrations.length &&
    b.integrations.every(
      (expected) =>
        value.integrations.filter(
          (item) =>
            item &&
            item.provider === expected.provider &&
            item.planId === expected.planId &&
            item.cycleId === expected.cycleId,
        ).length === 1,
    )
  );
}
function salePlan(plan: Plan) {
  return {
    id: plan.id,
    name: plan.name,
    code: plan.code,
    provider: plan.provider,
    documentLimit: plan.documentLimit,
    includedDocumentTypes: plan.includedDocumentTypes,
    salePriceCop: plan.salePriceCop == null ? null : Number(plan.salePriceCop),
    commercialTerms: plan.commercialTerms,
  };
}
function availablePlan(plan: Plan, company: Company) {
  try {
    billingAmountCents(plan.commercialTerms?.priceCop ?? plan.salePriceCop);
  } catch {
    return false;
  }
  return (
    plan.active &&
    (plan.provider !== IntegrationProvider.JARVIS ||
      Boolean(plan.commercialTerms)) &&
    (!company.advisorId ||
      ['BASIC', 'PLUS', 'PRO'].includes(plan.commissionClass ?? ''))
  );
}
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly expiryLookups = new Map<string, Promise<void>>();
  constructor(
    private readonly db: DataSource,
    private readonly subscriptions: PlanSubscriptionService,
    @Inject(BILLING_CHECKOUT_GATEWAY)
    private readonly checkoutGateway: BillingCheckoutGateway,
    private readonly nextPyme: NextPymeApiClient,
  ) {}
  private async context(
    companyId: string,
    manager = this.db.manager,
    lock = false,
  ) {
    const company = await manager.getRepository(Company).findOne({
      where: { id: companyId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!company) throw new NotFoundException('Empresa no encontrada.');
    const integrations = (
      await manager
        .getRepository(Integration)
        .find({ where: { companyId, active: true }, relations: { plan: true } })
    ).filter((item) =>
      [IntegrationProvider.JARVIS, IntegrationProvider.SIIGO].includes(
        item.provider,
      ),
    );
    company.integrations = integrations;
    return {
      company,
      integrations,
      snapshot: billingSnapshot(company, integrations),
    };
  }
  /** Fill only a missing expiry. A certificate lookup must never renew a plan or reset credits. */
  private async fillMissingExpiry(
    company: Company,
    integration: Integration,
  ): Promise<void> {
    const pending = this.expiryLookups.get(company.id);
    if (pending) return pending;
    const work = this.readAndSaveMissingExpiry(company, integration);
    this.expiryLookups.set(company.id, work);
    try {
      await work;
    } finally {
      if (this.expiryLookups.get(company.id) === work)
        this.expiryLookups.delete(company.id);
    }
  }

  private async readAndSaveMissingExpiry(
    company: Company,
    integration: Integration,
  ): Promise<void> {
    try {
      const token =
        company.nextPymeToken?.trim() ||
        (
          await this.db
            .getRepository(Company)
            .findOne({ where: { nit: '902086460' } })
        )?.nextPymeToken?.trim();
      if (!token) return;
      const term = await this.nextPyme.getCertificateTerm(company.nit, token);
      await this.db.transaction(async (manager) => {
        const currentCompany = await manager.getRepository(Company).findOne({
          where: { id: company.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!currentCompany || currentCompany.isDemo) return;
        const repository = manager.getRepository(Integration);
        const current = await repository.findOne({
          where: { id: integration.id, companyId: company.id, active: true },
          relations: { plan: true },
          lock: { mode: 'pessimistic_write', tables: ['integrations'] },
        });
        if (!current || current.provider !== IntegrationProvider.JARVIS) return;
        current.company = currentCompany;
        if (certificateExpiration(current.jarvisCertificateTerm)) return;
        await repository.update(current.id, { jarvisCertificateTerm: term });
      });
    } catch {
      // The provider logs a sanitized reason. Never log its certificate response or credentials.
      this.logger.warn(
        'No se pudo completar el vencimiento del certificado digital.',
      );
    }
  }

  async overview(companyId: string) {
    let context = await this.context(companyId);
    if (!context.company.isDemo) {
      const missing = context.integrations.find((item) => {
        item.company = context.company;
        return (
          item.provider === IntegrationProvider.JARVIS &&
          !certificateExpiration(item.jarvisCertificateTerm)
        );
      });
      if (missing) {
        await this.fillMissingExpiry(context.company, missing);
        context = await this.context(companyId);
      }
    }
    const { company, integrations, snapshot } = context;
    const providers = new Set(integrations.map((item) => item.provider));
    const plans = (
      await this.db.getRepository(Plan).find({ where: { active: true } })
    ).filter(
      (plan) => providers.has(plan.provider) && availablePlan(plan, company),
    );
    const subscriptions = await Promise.all(
      integrations.map(async (item) => {
        item.company = company;
        const quota = await this.subscriptions.getSubscription(
          companyId,
          item.provider,
        );
        const terms = item.plan?.commercialTerms;
        const extraEmployees = (item.commercialTopUps ?? [])
          .filter((topup) => topup.kind === 'PAYROLL_EMPLOYEES')
          .reduce((sum, item) => sum + item.units, 0);
        return {
          provider: item.provider,
          plan: item.plan ? salePlan(item.plan) : null,
          access: subscriptionAccess(item),
          documentLimit: quota.documentLimit,
          documentsUsed: quota.documentsUsed,
          documentsRemaining: quota.remaining,
          employeeLimit: terms?.modules.includes('PAYROLL')
            ? terms.employeeLimit === null
              ? null
              : terms.employeeLimit + extraEmployees
            : null,
        };
      }),
    );
    const jarvis = integrations.find(
      (item) => item.provider === IntegrationProvider.JARVIS,
    );
    if (jarvis) jarvis.company = company;
    const initialSales = await this.db.getRepository(AdvisorSale).find({
      where: { companyId, operationKey: In(['initial-JARVIS', 'initial-SIIGO']) },
      select: { id: true, operationKey: true, provider: true, kind: true, productCode: true, productName: true, priceCop: true, createdAt: true, paidAt: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return {
      company: { id: company.id, name: company.name, isDemo: company.isDemo },
      snapshot,
      subscriptions,
      plans: plans.map(salePlan),
      topUps:
        jarvis?.plan && subscriptionAccess(jarvis).canWrite
          ? listJarvisTopUps()
              .filter((item) => isTopUpCompatible(jarvis.plan!, item))
              .map(({ commissionClass, ...item }) => item)
          : [],
      bankTransfer: BILLING_BANK_TRANSFER,
      checkoutAvailable: this.checkoutGateway.available && !company.isDemo,
      initialPurchases: initialBillingPurchases(initialSales),
      previousPayments: (company.commercialActivity ?? [])
        .filter((item) => item.kind === 'PAYMENT')
        .map((item) => ({
          id: item.id,
          createdAt: item.createdAt,
          name: item.planName ?? 'Pago registrado',
          amountCop: item.amountCop ?? null,
          provider: item.provider ?? null,
        })),
    };
  }
  response(order: BillingOrder) {
    return {
      id: order.id,
      kind: order.kind,
      status: order.status,
      currency: order.currency,
      amountCents: Number(order.amountCents),
      items: order.items,
      expiresAt: order.expiresAt.toISOString(),
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      reportedAt: order.reportedAt?.toISOString() ?? null,
      paymentReport: order.paymentReport ? { ...order.paymentReport, ...(order.paymentReport.receipt ? { receipt: attachmentMetadata(order.paymentReport.receipt) } : {}) } : null,
      reviewMessage: order.reviewMessage ?? null,
    };
  }
  async orders(
    companyId: string,
    pageValue: unknown = '1',
    sizeValue: unknown = '10',
  ) {
    const page = Number(pageValue),
      pageSize = Number(sizeValue);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      ![10, 20, 50].includes(pageSize)
    )
      throw new BadRequestException('La página solicitada no es válida.');
    const repository = this.db.getRepository(BillingOrder);
    const total = await repository.count({ where: { companyId } });
    const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
    const items = await repository.find({
      where: { companyId },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (current - 1) * pageSize,
      take: pageSize,
    });
    return {
      items: items.map((item) => this.response(item)),
      total,
      page: current,
      pageSize,
    };
  }
  async create(companyId: string, userId: string, input: CreateBillingOrder) {
    if (
      !input ||
      !UUID.test(input.clientRequestId ?? '') ||
      !['TOP_UP', 'RENEWAL'].includes(input.kind)
    )
      throw new BadRequestException(
        'La compra no es válida. Actualiza e inténtalo nuevamente.',
      );
    return this.db.transaction(async (manager) => {
      const { company, integrations, snapshot } = await this.context(
        companyId,
        manager,
        true,
      );
      if (company.isDemo)
        throw new ForbiddenException(
          'Las compras no están disponibles en la empresa demo.',
        );
      if (!sameSnapshot(input.snapshot, snapshot))
        throw new ConflictException(
          'El plan o el período cambiaron. Actualiza antes de preparar la compra.',
        );
      const items: BillingItem[] = [];
      if (input.kind === 'TOP_UP') {
        if (
          input.planIds?.length ||
          !Array.isArray(input.topUpCodes) ||
          !input.topUpCodes.length
        )
          throw new BadRequestException('Selecciona una recarga del catálogo.');
        const jarvis = integrations.find(
          (item) => item.provider === IntegrationProvider.JARVIS,
        );
        if (jarvis) jarvis.company = company;
        if (!jarvis?.plan || !subscriptionAccess(jarvis).canWrite)
          throw new BadRequestException(
            'Renueva tu plan antes de comprar una recarga.',
          );
        for (const topUp of resolveJarvisTopUps(jarvis.plan, input.topUpCodes))
          items.push({
            provider: 'JARVIS',
            kind: 'TOP_UP',
            code: topUp.code,
            name: topUp.name,
            amountCents: billingAmountCents(topUp.priceCop),
            planId: jarvis.plan.id,
            units: topUp.units,
            topUpKind: topUp.kind,
          });
      } else {
        if (
          input.topUpCodes?.length ||
          !integrations.length ||
          !Array.isArray(input.planIds) ||
          input.planIds.length !== integrations.length ||
          input.planIds.some((id) => !UUID.test(id)) ||
          new Set(input.planIds).size !== input.planIds.length
        )
          throw new BadRequestException(
            'Selecciona un plan por cada integración.',
          );
        const plans = await Promise.all(
          input.planIds.map((id) =>
            manager
              .getRepository(Plan)
              .findOne({ where: { id, active: true } }),
          ),
        );
        if (
          plans.some((plan) => !plan || !availablePlan(plan, company)) ||
          integrations.some(
            (item) =>
              plans.filter((plan) => plan?.provider === item.provider)
                .length !== 1,
          )
        )
          throw new BadRequestException(
            'Selecciona planes disponibles para esta empresa.',
          );
        for (const plan of plans as Plan[])
          items.push({
            provider: plan.provider,
            kind: 'PLAN',
            code: plan.code,
            name: plan.name,
            amountCents: billingAmountCents(
              plan.commercialTerms?.priceCop ?? plan.salePriceCop,
            ),
            planId: plan.id,
            ...(plan.commercialTerms
              ? { modules: plan.commercialTerms.modules }
              : {}),
          });
      }
      items.sort((a, b) =>
        (a.provider + a.code).localeCompare(b.provider + b.code),
      );
      const amountCents = items.reduce(
        (sum, item) => sum + item.amountCents,
        0,
      );
      if (!Number.isSafeInteger(amountCents))
        throw new BadRequestException('El valor de la compra no es válido.');
      const fingerprint = createHash('sha256')
        .update(JSON.stringify({ kind: input.kind, items, snapshot }))
        .digest('hex');
      const repository = manager.getRepository(BillingOrder);
      const existing = await repository.findOne({
        where: { companyId, clientRequestId: input.clientRequestId },
      });
      if (existing) {
        if (existing.fingerprint !== fingerprint)
          throw new ConflictException(
            'La referencia ya corresponde a otra compra.',
          );
        return this.response(existing);
      }
      const reported = await repository.findOne({
        where: { companyId, fingerprint, status: 'PAYMENT_REPORTED' },
      });
      if (reported) return this.response(reported);
      const pending = await repository.findOne({
        where: {
          companyId,
          fingerprint,
          status: 'AWAITING_PAYMENT',
          expiresAt: MoreThan(new Date()),
        },
      });
      if (pending) return this.response(pending);
      const order = repository.create({
        id: randomUUID(),
        companyId,
        requestedBy: userId,
        advisorId: company.advisorId ?? null,
        clientRequestId: input.clientRequestId,
        kind: input.kind,
        status: 'AWAITING_PAYMENT',
        currency: 'COP',
        amountCents: String(amountCents),
        items,
        snapshot,
        fingerprint,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        paidAt: null,
        providerPaymentId: null,
      });
      return this.response(await repository.save(order));
    });
  }
  async cancel(companyId: string, id: string) {
    return this.db.transaction(async (manager) => {
      const repository = manager.getRepository(BillingOrder);
      const order = await repository.findOne({
        where: { id, companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Compra no encontrada.');
      if (order.status !== 'AWAITING_PAYMENT' && order.status !== 'CANCELLED')
        throw new ConflictException('Esta compra ya no puede cancelarse.');
      order.status = 'CANCELLED';
      return this.response(await repository.save(order));
    });
  }
  async paymentInstructions(companyId: string, id: string) {
    const order = await this.db
      .getRepository(BillingOrder)
      .findOne({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Compra no encontrada.');
    if (order.status !== 'AWAITING_PAYMENT' || order.expiresAt <= new Date())
      throw new ConflictException(
        'Esta compra ya no está disponible para pagar. Actualiza y prepara una nueva compra.',
      );
    const current = await this.context(companyId);
    if (
      current.company.isDemo ||
      !sameSnapshot(current.snapshot, order.snapshot)
    )
      throw new ConflictException(
        'El plan cambió. Prepara una nueva compra antes de transferir.',
      );
    return { order: this.response(order), bankTransfer: BILLING_BANK_TRANSFER };
  }
  async reportPayment(
    companyId: string,
    id: string,
    input: { reference?: string; paidOn: string; notes?: string },
    file?: Express.Multer.File,
  ) {
    const reference =
      typeof input?.reference === 'string' ? input.reference.trim() : '';
    const paidOn = input?.paidOn,
      notes = typeof input?.notes === 'string' ? input.notes.trim() : '';
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (
      (!reference && !file) ||
      (Boolean(reference) && reference.length < 4) ||
      reference.length > 120 ||
      typeof paidOn !== 'string' ||
      !/^20\d{2}-[01]\d-[0-3]\d$/.test(paidOn) ||
      !Number.isFinite(Date.parse(paidOn)) ||
      new Date(paidOn).toISOString().slice(0, 10) !== paidOn ||
      paidOn > today ||
      notes.length > 500
    )
      throw new BadRequestException(
        'Adjunta el comprobante e indica una fecha de pago válida. La nota admite hasta 500 caracteres.',
      );
    return this.db.transaction(async (manager) => {
      const company = await manager.getRepository(Company).findOne({
        where: { id: companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!company || company.isDemo)
        throw new ForbiddenException(
          'No puedes reportar pagos en esta empresa.',
        );
      const repository = manager.getRepository(BillingOrder);
      const order = await repository.findOne({
        where: { id, companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Compra no encontrada.');
      if (order.status === 'PAYMENT_REPORTED') return this.response(order);
      if (order.status !== 'AWAITING_PAYMENT' || order.paidAt)
        throw new ConflictException(
          'Esta compra ya no admite reportes de pago.',
        );
      if (
        paidOn <
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Bogota',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(order.createdAt)
      )
        throw new BadRequestException(
          'La fecha de pago no puede ser anterior a la compra.',
        );
      order.paymentReport = { reference, paidOn, notes, ...(file ? { receipt: readInvoiceAttachment(file) } : {}) };
      order.reportedAt = new Date();
      order.reviewMessage = null;
      order.status = 'PAYMENT_REPORTED';
      return this.response(await repository.save(order));
    });
  }
  async paymentReceipt(id: string, companyId?: string) {
    const order = await this.db.getRepository(BillingOrder).findOne({ where: { id, ...(companyId ? { companyId } : {}) } });
    const receipt = order?.paymentReport?.receipt;
    if (!receipt?.dataBase64) throw new NotFoundException('No se encontró el comprobante de esta compra.');
    const buffer = Buffer.from(receipt.dataBase64, 'base64');
    return new StreamableFile(buffer, { type: receipt.mimeType, length: buffer.length, disposition: `attachment; filename*=UTF-8''${encodeURIComponent(receipt.name)}` });
  }
  async checkout(companyId: string, id: string) {
    const order = await this.db
      .getRepository(BillingOrder)
      .findOne({ where: { id, companyId } });
    if (!order) throw new NotFoundException('Compra no encontrada.');
    if (order.status !== 'AWAITING_PAYMENT' || order.expiresAt <= new Date())
      throw new ConflictException(
        'Esta compra ya no está disponible para pagar. Prepara una nueva compra.',
      );
    const current = await this.context(companyId);
    if (
      current.company.isDemo ||
      !sameSnapshot(current.snapshot, order.snapshot)
    )
      throw new ConflictException(
        'El plan cambió. Actualiza y prepara una nueva compra.',
      );
    // No client endpoint can mark an order paid or activate a subscription.
    return this.checkoutGateway.createCheckout(order);
  }
}
