import type { MigrationInterface, QueryRunner } from 'typeorm';
export class BillingBankTransfers1796686400000 implements MigrationInterface {
  name = 'BillingBankTransfers1796686400000';
  async up(queryRunner: QueryRunner) {
    await queryRunner.query(`ALTER TABLE billing_orders
      ADD COLUMN IF NOT EXISTS payment_report jsonb NULL,
      ADD COLUMN IF NOT EXISTS reported_at timestamptz NULL,
      ADD COLUMN IF NOT EXISTS verified_by uuid NULL,
      ADD COLUMN IF NOT EXISTS activation_applied_at timestamptz NULL,
      ADD COLUMN IF NOT EXISTS review_message text NULL`);
    await queryRunner.query(`DO $$ DECLARE c record; BEGIN
      FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'billing_orders'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%AWAITING_PAYMENT%'
      LOOP EXECUTE format('ALTER TABLE billing_orders DROP CONSTRAINT %I',c.conname); END LOOP;
    END $$`);
    await queryRunner.query(
      `ALTER TABLE billing_orders ADD CONSTRAINT billing_orders_bank_status_check CHECK (status IN ('AWAITING_PAYMENT','PAYMENT_REPORTED','PAID_PENDING_APPROVAL','ACTIVATING','COMPLETED','FAILED','CANCELLED'))`,
    );
  }
  async down(queryRunner: QueryRunner) {
    await queryRunner.query(
      `UPDATE billing_orders SET status='AWAITING_PAYMENT' WHERE status='PAYMENT_REPORTED'`,
    );
    await queryRunner.query(`ALTER TABLE billing_orders DROP CONSTRAINT billing_orders_bank_status_check,
      ADD CONSTRAINT billing_orders_status_check CHECK (status IN ('AWAITING_PAYMENT','PAID_PENDING_APPROVAL','ACTIVATING','COMPLETED','FAILED','CANCELLED')),
      DROP COLUMN payment_report, DROP COLUMN reported_at, DROP COLUMN verified_by, DROP COLUMN activation_applied_at, DROP COLUMN review_message`);
  }
}
