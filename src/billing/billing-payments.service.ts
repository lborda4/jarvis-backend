import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { BillingOrder } from './billing-order.entity';
import {
  BillingService,
  billingSnapshot,
  sameSnapshot,
} from './billing.service';
import { Company } from '../company/entities/company.entity';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { AdminService } from '../admin/admin.service';
import { resolveJarvisTopUps } from '../plan/jarvis-top-ups';
import { subscriptionAccess } from '../plan/subscription-access';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { commercialActivity } from '../admin/commercial-activity';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
@Injectable()
export class BillingPaymentsService {
  constructor(
    private readonly db: DataSource,
    private readonly billing: BillingService,
    private readonly admin: AdminService,
  ) {}
  async list(pageValue: unknown = '1', companyId?: string) {
    const page = Number(pageValue);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > 1000000 ||
      (companyId && !UUID.test(companyId))
    )
      throw new BadRequestException('Consulta de pagos inválida.');
    const repository = this.db.getRepository(BillingOrder);
    const where = {
      ...(companyId ? { companyId } : {}),
      status: In([
        'PAYMENT_REPORTED',
        'PAID_PENDING_APPROVAL',
        'ACTIVATING',
        'FAILED',
        ...(companyId ? ['COMPLETED'] : []),
      ]),
    };
    const total = await repository.count({ where }),
      current = Math.min(page, Math.max(1, Math.ceil(total / 10)));
    const rows = await repository.find({
      where,
      relations: { company: true },
      order: { createdAt: 'ASC', id: 'ASC' },
      skip: (current - 1) * 10,
      take: 10,
    });
    return {
      items: rows.map((order) => ({
        ...this.billing.response(order),
        company: {
          id: order.companyId,
          name: order.company.name,
          nit: order.company.nit,
        },
      })),
      total,
      page: current,
      pageSize: 10,
    };
  }
  receipt(id: string) { return this.billing.paymentReceipt(id); }
  async confirm(
    id: string,
    userId: string,
    input: { reference: string; amountCents: number },
  ) {
    const reference =
      typeof input?.reference === 'string'
        ? input.reference.trim().toUpperCase()
        : '';
    if (
      !/^[A-Z0-9][A-Z0-9._\/-]{3,119}$/.test(reference) ||
      !Number.isSafeInteger(input?.amountCents)
    )
      throw new BadRequestException(
        'Indica la referencia del movimiento bancario y el valor recibido.',
      );
    try {
      await this.db.transaction(async (manager) => {
        const repository = manager.getRepository(BillingOrder);
        const order = await repository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!order) throw new NotFoundException('Compra no encontrada.');
        if (Number(order.amountCents) !== input.amountCents)
          throw new ConflictException(
            'El valor recibido debe coincidir con el total de esta compra. No se ha activado ningún saldo.',
          );
        if (order.paidAt) {
          if (order.providerPaymentId !== 'BANK:' + reference)
            throw new ConflictException(
              'Esta compra ya fue confirmada con otro movimiento bancario.',
            );
          return;
        }
        if (order.status !== 'PAYMENT_REPORTED')
          throw new ConflictException(
            'El cliente debe reportar el pago antes de confirmarlo.',
          );
        order.providerPaymentId = 'BANK:' + reference;
        order.paidAt = new Date();
        order.verifiedBy = userId;
        order.status = 'PAID_PENDING_APPROVAL';
        order.reviewMessage = null;
        await repository.save(order);
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException(
          'Ese movimiento bancario ya está asociado a otra compra.',
        );
      throw error;
    }
    return this.activate(id, userId);
  }
  async reject(id: string, reason: unknown) {
    if (
      typeof reason !== 'string' ||
      reason.trim().length < 5 ||
      reason.trim().length > 500
    )
      throw new BadRequestException(
        'Escribe el motivo de la devolución, entre 5 y 500 caracteres.',
      );
    return this.db.transaction(async (manager) => {
      const repository = manager.getRepository(BillingOrder);
      const order = await repository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Compra no encontrada.');
      if (order.paidAt || order.status !== 'PAYMENT_REPORTED')
        throw new ConflictException(
          'Solo puedes devolver un reporte que todavía no se haya confirmado en el banco.',
        );
      order.status = 'AWAITING_PAYMENT';
      order.reviewMessage = reason.trim();
      // Retain the submitted report for traceability; a new report replaces it.
      order.expiresAt = new Date(Date.now() + 86400000);
      return this.billing.response(await repository.save(order));
    });
  }
  async activate(id: string, userId: string) {
    const order = await this.db.getRepository(BillingOrder).findOneBy({ id });
    if (!order) throw new NotFoundException('Compra no encontrada.');
    if (order.status === 'COMPLETED') return this.billing.response(order);
    if (!order.paidAt || !order.verifiedBy)
      throw new ConflictException('Primero confirma el ingreso en el banco.');
    try {
      if (order.kind === 'RENEWAL') {
        await this.admin.applyBillingRenewal(order, order.verifiedBy);
      } else {
        // Validate and claim under the same company lock used by all plan/top-up operations.
        await this.db.transaction(async (manager) => {
          const company = await manager
            .getRepository(Company)
            .findOne({
              where: { id: order.companyId },
              lock: { mode: 'pessimistic_write' },
            });
          if (
            !company ||
            company.isDemo ||
            company.advisorId !== order.advisorId
          )
            throw new ConflictException(
              'La empresa cambió. Revisa la compra antes de activarla.',
            );
          const orders = manager.getRepository(BillingOrder);
          const current = await orders.findOne({
            where: { id },
            lock: { mode: 'pessimistic_write' },
          });
          if (current?.status === 'COMPLETED') return;
          const integrations = await manager
            .getRepository(Integration)
            .find({
              where: { companyId: company.id, active: true },
              relations: { plan: true },
            });
          const applicable = integrations.filter((item) =>
            [IntegrationProvider.JARVIS, IntegrationProvider.SIIGO].includes(
              item.provider,
            ),
          );
          if (
            !current ||
            !sameSnapshot(billingSnapshot(company, applicable), order.snapshot)
          )
            throw new ConflictException(
              'El plan o el período cambiaron. El pago está confirmado y requiere revisión; no se ha aplicado otra recarga.',
            );
          const jarvis = applicable.find(
            (item) => item.provider === IntegrationProvider.JARVIS,
          );
          if (jarvis) jarvis.company = company;
          if (!jarvis?.plan || !subscriptionAccess(jarvis).canWrite)
            throw new ConflictException(
              'El plan debe estar vigente para aplicar esta recarga.',
            );
          const products = resolveJarvisTopUps(
            jarvis.plan,
            order.items.map((item) => item.code),
          );
          if (
            products.some(
              (product) =>
                !order.items.some(
                  (item) =>
                    item.code === product.code &&
                    item.units === product.units &&
                    item.amountCents === Math.round(product.priceCop * 100),
                ),
            )
          )
            throw new ConflictException(
              'El catálogo cambió. Revisa los productos y el valor pagado.',
            );
          current.status = 'ACTIVATING';
          current.reviewMessage = null;
          await orders.save(current);
        });
        const result = await this.admin.applyCompanyJarvisTopUp(
          order.companyId,
          {
            operationId: 'billing-' + id,
            topUpCodes: order.items.map((item) => item.code),
          },
          {
            planId: order.items[0].planId,
            cycleId:
              order.snapshot.integrations.find(
                (item) => item.provider === 'JARVIS',
              )?.cycleId ?? null,
          },
        );
        if (result.operation.status !== 'APPLIED')
          throw new ConflictException(
            result.operation.status === 'UNCERTAIN' ||
              result.operation.status === 'PROCESSING'
              ? 'El pago está confirmado, pero el proveedor aún no confirma el saldo. Revisa la operación antes de volver a aplicar documentos.'
              : 'El pago está confirmado, pero la recarga no se pudo aplicar. Revisa la configuración del cliente.',
          );
      }
      return await this.db.transaction(async (manager) => {
        const companies = manager.getRepository(Company);
        const company = await companies.findOne({
          where: { id: order.companyId },
          lock: { mode: 'pessimistic_write' },
        });
        const orders = manager.getRepository(BillingOrder);
        const current = await orders.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!company || !current)
          throw new NotFoundException('Compra no encontrada.');
        if (current.status === 'COMPLETED')
          return this.billing.response(current);
        if (current.kind === 'TOP_UP') {
          // applyJarvisTopUp owns the stable sale source; settle it once after activation.
          await manager
            .getRepository(AdvisorSale)
            .createQueryBuilder()
            .update()
            .set({ paidAt: current.paidAt!, paidBy: current.verifiedBy! })
            .where(
              'company_id = :companyId AND operation_key = :key AND paid_at IS NULL',
              { companyId: company.id, key: 'topup-billing-' + id },
            )
            .execute();
          company.commercialActivity = [
            ...(company.commercialActivity ?? []),
            commercialActivity({
              kind: 'PAYMENT',
              billingOrderId: current.id,
              amountCop: Number(current.amountCents) / 100,
              planName: current.items.map((item) => item.name).join(' + '),
              provider: 'JARVIS',
            }),
          ];
          await companies.save(company);
        }
        current.status = 'COMPLETED';
        current.reviewMessage = null;
        current.activationAppliedAt ??= new Date();
        return this.billing.response(await orders.save(current));
      });
    } catch (error) {
      const message =
        error instanceof BadRequestException ||
        error instanceof ConflictException
          ? error.message
          : 'El pago está confirmado y la activación requiere revisión. Contacta a administración.';
      await this.db
        .getRepository(BillingOrder)
        .createQueryBuilder()
        .update()
        .set({ status: 'FAILED', reviewMessage: message.slice(0, 1000) })
        .where('id = :id AND status <> :done', { id, done: 'COMPLETED' })
        .execute();
      return this.billing.response(
        await this.db.getRepository(BillingOrder).findOneByOrFail({ id }),
      );
    }
  }
}
