import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { commissionMonth } from './advisor-commission';

type PendingSale = { id: string; amount: string };
export function payoutSnapshot(rows: PendingSale[]): string {
  return createHash('sha256').update(JSON.stringify(rows.map(row => [row.id, row.amount]).sort((a, b) => a[0].localeCompare(b[0])))).digest('hex');
}

@Injectable()
export class AdvisorPayoutsService {
  constructor(private readonly db: DataSource) {}

  private async requireAdvisor(manager: EntityManager, id: string) {
    const [advisor] = await manager.query('SELECT id FROM advisors WHERE id = $1', [id]);
    if (!advisor) throw new NotFoundException('Comercial no encontrado.');
  }

  private pending(manager: EntityManager, id: string, lock = false): Promise<PendingSale[]> {
    return manager.query(`SELECT sale.id, sale.commission_cop::text AS amount FROM advisor_sales sale
      WHERE sale.advisor_id = $1 AND sale.activation = 'APPLIED' AND sale.paid_at IS NOT NULL
      AND sale.commission_cancelled_at IS NULL AND sale.commission_cop > 0 AND NOT EXISTS (SELECT 1 FROM advisor_commission_payout_items item WHERE item.sale_id = sale.id)
      ORDER BY sale.id ${lock ? 'FOR UPDATE OF sale' : ''}`, [id]);
  }

  private async read(manager: EntityManager, id: string) {
    await this.requireAdvisor(manager, id);
    const month = commissionMonth(undefined);
    const [totals] = await manager.query(`SELECT
      COALESCE(SUM(COALESCE(item.amount_cop, sale.commission_cop)), 0)::text AS total,
      COALESCE(SUM(COALESCE(item.amount_cop, sale.commission_cop)) FILTER (WHERE sale.paid_at >= $2 AND sale.paid_at < $3), 0)::text AS month,
      COALESCE(SUM(item.amount_cop), 0)::text AS paid,
      COALESCE(SUM(sale.commission_cop) FILTER (WHERE item.sale_id IS NULL), 0)::text AS pending
      FROM advisor_sales sale LEFT JOIN advisor_commission_payout_items item ON item.sale_id = sale.id
      WHERE sale.advisor_id = $1 AND (item.sale_id IS NOT NULL OR (sale.activation = 'APPLIED' AND sale.paid_at IS NOT NULL AND sale.commission_cancelled_at IS NULL))`, [id, month.start, month.end]);
    const history = await manager.query(`SELECT payout.id, payout.amount_cop::text AS "amountCop", payout.created_at AS "paidAt",
      actor.name AS "paidByName", (SELECT COUNT(*)::int FROM advisor_commission_payout_items item WHERE item.payout_id = payout.id) AS "salesCount"
      FROM advisor_commission_payouts payout JOIN users actor ON actor.id = payout.paid_by
      WHERE payout.advisor_id = $1 ORDER BY payout.created_at DESC, payout.id DESC`, [id]);
    const pending = await this.pending(manager, id);
    return { advisorId: id, month: month.month, totalCommissionCop: Number(totals.total), monthCommissionCop: Number(totals.month),
      paidCommissionCop: Number(totals.paid), pendingCommissionCop: Number(totals.pending), snapshot: payoutSnapshot(pending),
      history: history.map(row => ({ ...row, amountCop: Number(row.amountCop) })) };
  }

  summary(id: string) {
    return this.db.transaction('REPEATABLE READ', manager => this.read(manager, id));
  }

  async pay(id: string, actor: string, input: { requestId?: unknown; snapshot?: unknown }) {
    if (!input || typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)
      || typeof input.snapshot !== 'string' || !/^[0-9a-f]{64}$/.test(input.snapshot)) throw new BadRequestException('Actualiza el resumen antes de registrar el pago.');
    return this.db.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`advisor-payout:${id}`]);
      await this.requireAdvisor(manager, id);
      const [existing] = await manager.query('SELECT advisor_id FROM advisor_commission_payouts WHERE id = $1', [input.requestId]);
      if (existing) {
        if (existing.advisor_id !== id) throw new ConflictException('El identificador del pago ya fue utilizado.');
        return this.read(manager, id);
      }
      const rows = await this.pending(manager, id, true);
      if (payoutSnapshot(rows) !== input.snapshot) throw new ConflictException('El saldo cambió. Actualiza el resumen y revisa el nuevo valor antes de pagar.');
      if (!rows.length) throw new ConflictException('Este comercial no tiene comisiones por pagar.');
      const ids = rows.map(row => row.id);
      await manager.query(`INSERT INTO advisor_commission_payouts (id, advisor_id, amount_cop, paid_by)
        SELECT $1, $2, SUM(commission_cop), $3 FROM advisor_sales WHERE id = ANY($4::uuid[])`, [input.requestId, id, actor, ids]);
      await manager.query(`INSERT INTO advisor_commission_payout_items (sale_id, payout_id, amount_cop)
        SELECT id, $1, commission_cop FROM advisor_sales WHERE id = ANY($2::uuid[])`, [input.requestId, ids]);
      return this.read(manager, id);
    });
  }
}
