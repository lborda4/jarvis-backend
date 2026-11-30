import type { MigrationInterface, QueryRunner } from 'typeorm';
export class BillingOrders1796600000000 implements MigrationInterface {
  name = 'BillingOrders1796600000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS billing_orders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
      requested_by uuid NOT NULL, advisor_id uuid NULL, client_request_id uuid NOT NULL,
      kind varchar(10) NOT NULL CHECK (kind IN ('RENEWAL','TOP_UP')),
      status varchar(32) NOT NULL DEFAULT 'AWAITING_PAYMENT' CHECK (status IN ('AWAITING_PAYMENT','PAID_PENDING_APPROVAL','ACTIVATING','COMPLETED','FAILED','CANCELLED')),
      currency varchar(3) NOT NULL DEFAULT 'COP' CHECK (currency='COP'), amount_cents bigint NOT NULL CHECK (amount_cents>0),
      items jsonb NOT NULL, snapshot jsonb NOT NULL, fingerprint varchar(64) NOT NULL, expires_at timestamptz NOT NULL,
      paid_at timestamptz NULL, provider_payment_id varchar NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "UQ_billing_order_request" UNIQUE (company_id,client_request_id)
    )`);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_billing_orders_company_created ON billing_orders (company_id,created_at DESC)',
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE billing_orders');
  }
}
