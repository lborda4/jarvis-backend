import type { MigrationInterface, QueryRunner } from 'typeorm';

/** JARVIS Calculadora de comisiones.xlsx, Comisiones. Catalog prices only. */
export class UpdateJarvisWorkbookPrices1796900000000 implements MigrationInterface {
  name = 'UpdateJarvisWorkbookPrices1796900000000';

  async up(runner: QueryRunner) {
    const prices = [
      ['jarvis_billing_initial_annual', 139900],
      ['jarvis_billing_regular_annual', 139900],
      ['jarvis_payroll_basic_annual', 129900],
      ['jarvis_compliance_initial_annual', 225900],
      ['jarvis_compliance_unlimited_annual', 720000],
    ] as const;
    for (const [code, price] of prices) await runner.query(
      `UPDATE plans SET sale_price_cop=$2,
        commercial_terms=jsonb_set(commercial_terms, '{priceCop}', to_jsonb($2::numeric)), updated_at=now()
        WHERE provider='JARVIS' AND code=$1
        AND (sale_price_cop IS DISTINCT FROM $2::numeric
          OR commercial_terms->>'priceCop' IS DISTINCT FROM $2::text)`,
      [code, price],
    );
    // Orders, advisor sales, paid commissions, capacities and subscription dates retain their snapshots.
    // Siigo pricing is intentionally deferred; causacion remains a COP 400,000 workbook reference.
  }

  async down() {
    // Keep published commercial prices on rollback, as with the original catalog migration.
  }
}
