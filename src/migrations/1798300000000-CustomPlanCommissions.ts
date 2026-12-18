import type { MigrationInterface, QueryRunner } from 'typeorm';
export class CustomPlanCommissions1798300000000 implements MigrationInterface {
  name = 'CustomPlanCommissions1798300000000';
  async up(runner: QueryRunner) {
    await runner.query("ALTER TABLE plans ADD COLUMN commission_percentage numeric(5,2) NULL");
    // Some deployed schemas no longer contain the checks from earlier migrations.
    // Recreate them below, whether or not the old named constraints still exist.
    await runner.query("ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_commission_class_check");
    await runner.query("ALTER TABLE plans ADD CONSTRAINT plans_commission_class_check CHECK (commission_class IN ('BASIC','PLUS','PRO','CUSTOM'))");
    await runner.query("ALTER TABLE plans ADD CONSTRAINT plans_commission_percentage_check CHECK ((commission_class IS NOT DISTINCT FROM 'CUSTOM' AND commission_percentage IS NOT NULL AND commission_percentage BETWEEN 0 AND 100) OR (commission_class IS DISTINCT FROM 'CUSTOM' AND commission_percentage IS NULL))");
    await runner.query("ALTER TABLE advisor_sales DROP CONSTRAINT IF EXISTS advisor_sales_commission_class_check, DROP CONSTRAINT IF EXISTS advisor_sales_commission_rule");
    await runner.query("ALTER TABLE advisor_sales ADD CONSTRAINT advisor_sales_commission_class_check CHECK (commission_class IN ('BASIC','PLUS','PRO','CUSTOM'))");
    await runner.query("ALTER TABLE advisor_sales ADD CONSTRAINT advisor_sales_commission_rule CHECK (((commission_stage='INITIAL' AND ((commission_class='BASIC' AND commission_rate=10) OR (commission_class='PLUS' AND commission_rate=15) OR (commission_class='PRO' AND commission_rate=20))) OR (commission_stage='RENEWAL' AND kind='PLAN' AND ((commission_class='BASIC' AND commission_rate=5) OR (commission_class='PLUS' AND commission_rate=7.5) OR (commission_class='PRO' AND commission_rate=10)))) OR (commission_class='CUSTOM' AND commission_rate BETWEEN 0 AND 100))");
  }
  async down(runner: QueryRunner) {
    await runner.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM plans WHERE commission_class='CUSTOM') OR EXISTS (SELECT 1 FROM advisor_sales WHERE commission_class='CUSTOM') THEN RAISE EXCEPTION 'No se puede revertir mientras existan comisiones personalizadas; se conserva el historial.'; END IF; END; $$");
    await runner.query("ALTER TABLE advisor_sales DROP CONSTRAINT advisor_sales_commission_class_check, DROP CONSTRAINT advisor_sales_commission_rule");
    await runner.query("ALTER TABLE advisor_sales ADD CONSTRAINT advisor_sales_commission_class_check CHECK (commission_class IN ('BASIC','PLUS','PRO'))");
    await runner.query("ALTER TABLE advisor_sales ADD CONSTRAINT advisor_sales_commission_rule CHECK ((commission_stage='INITIAL' AND ((commission_class='BASIC' AND commission_rate=10) OR (commission_class='PLUS' AND commission_rate=15) OR (commission_class='PRO' AND commission_rate=20))) OR (commission_stage='RENEWAL' AND kind='PLAN' AND ((commission_class='BASIC' AND commission_rate=5) OR (commission_class='PLUS' AND commission_rate=7.5) OR (commission_class='PRO' AND commission_rate=10))))");
    await runner.query("ALTER TABLE plans DROP CONSTRAINT plans_commission_class_check, DROP CONSTRAINT plans_commission_percentage_check, DROP COLUMN commission_percentage");
    await runner.query("ALTER TABLE plans ADD CONSTRAINT plans_commission_class_check CHECK (commission_class IN ('BASIC','PLUS','PRO'))");
  }
}
