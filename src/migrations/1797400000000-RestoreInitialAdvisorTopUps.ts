import { createHash } from 'crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { COMMISSION_RATES, commissionCop } from '../advisor/advisor-commission';
import { TOP_UP_CLASSES } from '../advisor/commission-catalog';
import type { JarvisTopUp } from '../plan/jarvis-top-ups';

/** Recupera solo líneas comerciales iniciales guardadas pero excluidas por falta de token. */
export class RestoreInitialAdvisorTopUps1797400000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const orders = await runner.query(`SELECT c.id AS "companyId", c.name AS "companyName", c.nit AS "companyNit",
      c.advisor_id AS "advisorId", i.commercial_top_ups AS "topUps", initial.created_at AS "createdAt"
      FROM integrations i JOIN companies c ON c.id=i.company_id JOIN plans p ON p.id=i.plan_id
      JOIN advisor_sales initial ON initial.company_id=c.id AND initial.advisor_id=c.advisor_id
        AND initial.operation_key='initial-JARVIS' AND initial.kind='PLAN' AND initial.product_code=p.code
      WHERE i.provider='JARVIS' AND i.active=true AND i.pending_initial_documents>0
        AND initial.created_at >= COALESCE((i.jarvis_document_cycle->>'startedAt')::timestamptz, i.subscription_started_at)-interval '5 seconds'
        AND jsonb_array_length(i.commercial_top_ups)>0`);
    for (const order of orders) {
      for (const item of order.topUps as JarvisTopUp[]) {
        if (item.kind !== 'DOCUMENTS') continue;
        const commissionClass = item.commissionClass ?? TOP_UP_CLASSES[item.code];
        const rate = commissionClass && COMMISSION_RATES[commissionClass];
        const price = Number(item.priceCop);
        if (!rate || !Number.isFinite(price) || price < 0) throw new Error(`Revisar recarga inicial ${order.companyId}/${item.code}: datos comerciales incompletos.`);
        const sourceKey = createHash('sha256').update(JSON.stringify([order.companyId, 'initial-JARVIS', 'TOP_UP', item.code])).digest('hex');
        await runner.query(`INSERT INTO advisor_sales(source_key,operation_key,activation,advisor_id,company_id,company_name,company_nit,
          provider,kind,product_code,product_name,price_cop,commission_class,commission_rate,commission_stage,commission_cop,created_at,paid_at,paid_by)
          VALUES($1,'initial-JARVIS','APPLIED',$2,$3,$4,$5,'JARVIS','TOP_UP',$6,$7,$8,$9,$10,'INITIAL',$11,$12,NULL,NULL)
          ON CONFLICT(source_key) DO NOTHING`, [sourceKey, order.advisorId, order.companyId, order.companyName, order.companyNit,
          item.code, item.name, price.toFixed(2), commissionClass, rate, commissionCop(price, rate), order.createdAt]);
      }
    }
  }
  async down() {
    throw new Error('Las líneas del pedido inicial pueden tener pagos posteriores. Su reversión requiere revisión explícita.');
  }
}
