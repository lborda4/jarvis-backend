import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CancelUnlinkedAdvisorCommissions1798100000000 implements MigrationInterface {
  name = 'CancelUnlinkedAdvisorCommissions1798100000000';
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE advisor_sales ADD COLUMN commission_cancelled_at timestamptz NULL');
    // Apply the same rule to clients already unlinked/reassigned, preserving settled payouts.
    await runner.query(`UPDATE advisor_sales sale SET commission_cancelled_at = now()
      FROM companies company WHERE company.id = sale.company_id
      AND company.advisor_id IS DISTINCT FROM sale.advisor_id
      AND NOT EXISTS (SELECT 1 FROM advisor_commission_payout_items item WHERE item.sale_id = sale.id)`);
  }
  async down(runner: QueryRunner) {
    // Removing the marker would silently restore cancelled financial obligations.
    await runner.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM advisor_sales WHERE commission_cancelled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'No se puede revertir mientras existan comisiones canceladas.'; END IF; END; $$`);
    await runner.query('ALTER TABLE advisor_sales DROP COLUMN commission_cancelled_at');
  }
}
