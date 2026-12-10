import { BadRequestException, ConflictException, Inject, Injectable, forwardRef } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AdvisorSale } from '../../advisor/advisor-sale.entity';
import { recordAdvisorSale } from '../../advisor/advisor-commission';
import { applyJarvisTopUp } from '../../admin/apply-jarvis-top-up';
import { commercialActivity } from '../../admin/commercial-activity';
import { Company } from '../../company/entities/company.entity';
import { Plan } from '../../plan/entities/plan.entity';
import { PlanSubscriptionService } from '../../plan/plan-subscription.service';
import { Integration } from '../entities/integration.entity';
import { IntegrationProvider } from '../enums/integration-provider.enum';
import { NextPymeApiClient } from './nextpyme/nextpyme-api.client';

/** Saving initial setup confirms the initial order; external allocation is idempotent per cycle. */
@Injectable()
export class JarvisInitialPackageService {
  constructor(private readonly db: DataSource, @Inject(forwardRef(() => PlanSubscriptionService)) private readonly subscriptions: PlanSubscriptionService,
    private readonly nextPyme: NextPymeApiClient) {}

  async complete(companyId: string, userId: string): Promise<void> {
    const state = await this.db.transaction(async manager => {
      const companies = manager.getRepository(Company);
      const company = await companies.findOne({ where: { id: companyId }, lock: { mode: 'pessimistic_write' } });
      if (!company) throw new BadRequestException('No se encontró la empresa de la configuración inicial.');
      if (company.isDemo) return null;
      const integration = await manager.getRepository(Integration).findOne({ where: { companyId, provider: IntegrationProvider.JARVIS, active: true }, lock: { mode: 'pessimistic_write' } });
      if (!integration?.planId) return null;
      const plan = await manager.getRepository(Plan).findOne({ where: { id: integration.planId } });
      if (!plan || plan.provider !== IntegrationProvider.JARVIS) throw new BadRequestException('La empresa no tiene un plan Jarvis válido.');
      if (company.advisorId) {
        const sales = manager.getRepository(AdvisorSale);
        const original = await sales.find({ where: { companyId, advisorId: company.advisorId, provider: 'JARVIS', operationKey: 'initial-JARVIS' } });
        const initialPlan = original.find(sale => sale.kind === 'PLAN' && sale.productCode === plan.code);
        // Never mark an old initial order paid while configuring a later renewal.
        if (initialPlan && integration.jarvisDocumentCycle && Math.abs(initialPlan.createdAt.getTime() - Date.parse(integration.jarvisDocumentCycle.startedAt)) <= 5000) {
          if (!userId?.trim()) throw new BadRequestException('No se pudo identificar quién confirma la configuración inicial.');
          await recordAdvisorSale(manager, company, plan, 'initial-JARVIS', { topUps: integration.commercialTopUps ?? [] });
          const order = await sales.find({ where: { companyId, advisorId: company.advisorId, provider: 'JARVIS', operationKey: 'initial-JARVIS' } });
          const unpaid = order.filter(sale => !sale.paidAt);
          if (unpaid.length) {
            const paidAt = new Date();
            for (const sale of unpaid) { sale.paidAt = paidAt; sale.paidBy = userId; await sales.save(sale); }
            company.commercialActivity = [...(company.commercialActivity ?? []), commercialActivity({ kind: 'PAYMENT',
              amountCop: unpaid.reduce((sum, sale) => sum + Math.round(Number(sale.priceCop) * 100), 0) / 100,
              planName: unpaid.map(sale => sale.productName).join(' + '), provider: 'JARVIS' })];
            await companies.save(company);
          }
        }
      }
      if (!(integration.pendingInitialDocuments > 0)) return null;
      if (!integration.jarvisDocumentCycle) throw new ConflictException('El plan no tiene un ciclo documental. Revisa su asignación antes de habilitar documentos.');
      if (!company.nextPymeToken?.trim()) throw new BadRequestException('Configura el token de NextPyme de la empresa antes de guardar la configuración inicial.');
      return { planId: plan.id, cycleId: integration.jarvisDocumentCycle.id, nit: company.nit };
    });
    if (!state) return;
    const platform = await this.db.getRepository(Company).findOne({ where: { nit: '902086460' } });
    const platformToken = platform?.nextPymeToken?.trim();
    if (!platformToken) throw new BadRequestException('Configura el token NextPyme de JARVIS COLOMBIA S.A.S. para habilitar documentos.');
    const identification = Number(String(state.nit ?? '').split('-')[0].replace(/\D/g, ''));
    if (!Number.isSafeInteger(identification) || identification <= 0) throw new BadRequestException('El NIT de la empresa no es válido.');
    const operation = await applyJarvisTopUp(this.db, companyId, { operationId: `setup-${state.cycleId}`, topUpCodes: [] }, async documents => {
      const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(',', '');
      await this.nextPyme.assignDocumentPackage({ user_identification_number: identification, absolut_start_plan_date: date, absolut_documents: documents }, platformToken);
    }, state.cycleId, { planId: state.planId, cycleId: state.cycleId },
      async () => (await this.subscriptions.getSubscription(companyId, IntegrationProvider.JARVIS)).documentsUsed);
    if (operation.status !== 'APPLIED') throw new ConflictException(operation.status === 'FAILED'
      ? 'La configuración quedó guardada, pero NextPyme rechazó la habilitación de documentos. Revisa la asignación del paquete antes de continuar.'
      : 'La configuración quedó guardada y la habilitación de documentos está pendiente de confirmar en NextPyme. No vuelvas a asignar el paquete.');
  }
}
