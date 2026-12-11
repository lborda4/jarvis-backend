import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AdvisorCommissionPayouts1798000000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE advisor_commission_payouts (
      id uuid PRIMARY KEY, advisor_id uuid NOT NULL REFERENCES advisors(id) ON DELETE RESTRICT,
      amount_cop numeric(18,2) NOT NULL CHECK (amount_cop > 0),
      paid_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(`CREATE INDEX advisor_commission_payouts_advisor_idx ON advisor_commission_payouts(advisor_id, created_at)`);
    await runner.query(`CREATE TABLE advisor_commission_payout_items (
      sale_id uuid PRIMARY KEY REFERENCES advisor_sales(id) ON DELETE RESTRICT,
      payout_id uuid NOT NULL REFERENCES advisor_commission_payouts(id) ON DELETE RESTRICT,
      amount_cop numeric(14,2) NOT NULL CHECK (amount_cop > 0)
    )`);
    await runner.query(`CREATE INDEX advisor_commission_payout_items_payout_idx ON advisor_commission_payout_items(payout_id)`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE advisor_commission_payout_items');
    await runner.query('DROP TABLE advisor_commission_payouts');
  }
}
