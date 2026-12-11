import type { MigrationInterface, QueryRunner } from 'typeorm';

/** PORTAFOLIO INICIAL.xlsx, Resumen C7:C11. Catalog prices, never historical transactions. */
export class ApplyConfirmedPortfolioPrices1797900000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const prices = [
      ['jarvis_billing_initial_annual', 139900],
      ['jarvis_billing_regular_annual', 139900],
      ['jarvis_payroll_basic_annual', 129900],
      ['jarvis_compliance_initial_annual', 225900],
      ['jarvis_compliance_unlimited_annual', 720000],
    ] as const;
    for (const [code, price] of prices) await runner.query(
      `UPDATE plans SET sale_price_cop=$2,
        commercial_terms=jsonb_set(COALESCE(commercial_terms, '{}'::jsonb), '{priceCop}', to_jsonb($2::numeric)), updated_at=now()
        WHERE provider='JARVIS' AND code=$1
          AND (sale_price_cop IS DISTINCT FROM $2::numeric OR commercial_terms->>'priceCop' IS DISTINCT FROM $2::text)`,
      [code, price],
    );
  }
  async down(): Promise<void> {
    // Retain published catalog prices and all historical order/commission snapshots on rollback.
  }
}
