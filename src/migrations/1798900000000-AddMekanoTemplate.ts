import type { MigrationInterface, QueryRunner } from 'typeorm';

/** An independent add-on: never replace existing subscriptions or document quotas. */
export class AddMekanoTemplate1798900000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE jarvis_addon_products (
      code varchar(50) PRIMARY KEY, name varchar(100) NOT NULL,
      price_cop numeric(14,2) NOT NULL CHECK(price_cop >= 0),
      billing_mode varchar(10) NOT NULL CHECK(billing_mode IN ('ONE_TIME','MONTHLY','ANNUAL')),
      active boolean NOT NULL DEFAULT true)`);
    await q.query(`INSERT INTO jarvis_addon_products(code,name,price_cop,billing_mode)
      VALUES('MEKANO_TEMPLATE','Plantilla Mekano',105000,'ANNUAL')`);
    await q.query(`CREATE TABLE mekano_company_access (
      company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE RESTRICT,
      product_code varchar(50) NOT NULL REFERENCES jarvis_addon_products(code),
      active boolean NOT NULL DEFAULT true, price_cop numeric(14,2) NOT NULL,
      activated_by uuid NOT NULL REFERENCES users(id), activated_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE mekano_access_events (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
      actor_id uuid NOT NULL REFERENCES users(id), action varchar(15) NOT NULL,
      request_id uuid NOT NULL, price_cop numeric(14,2) NOT NULL, expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id,request_id))`);
    await q.query(`CREATE TABLE mekano_settings (
      company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
      settings jsonb NOT NULL, next_number bigint NOT NULL DEFAULT 1 CHECK(next_number BETWEEN 1 AND 9999999999),
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE mekano_accounts (
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code varchar(30) NOT NULL, name varchar(150) NOT NULL, reference varchar(20) NOT NULL,
      active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(company_id,code))`);
    await q.query(`CREATE TABLE mekano_party_rules (
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      party_nit varchar(15) NOT NULL, party_name varchar(200) NOT NULL,
      classification varchar(15) NOT NULL CHECK(classification IN ('MERCHANDISE','EXPENSE')),
      account_code varchar(30), updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(company_id,party_nit),
      FOREIGN KEY(company_id,account_code) REFERENCES mekano_accounts(company_id,code),
      CHECK((classification='EXPENSE' AND account_code IS NOT NULL) OR (classification='MERCHANDISE' AND account_code IS NULL)))`);
    await q.query(`CREATE TABLE mekano_document_overrides (
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      document_id uuid NOT NULL REFERENCES purchase_download_documents(id) ON DELETE RESTRICT,
      classification varchar(15) NOT NULL CHECK(classification IN ('MERCHANDISE','EXPENSE')),
      account_code varchar(30), document_kind varchar(20), updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(company_id,document_id),
      FOREIGN KEY(company_id,account_code) REFERENCES mekano_accounts(company_id,code),
      CHECK((classification='EXPENSE' AND account_code IS NOT NULL) OR (classification='MERCHANDISE' AND account_code IS NULL)))`);
    await q.query(`CREATE TABLE mekano_exports (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
      created_by uuid NOT NULL REFERENCES users(id), document_count integer NOT NULL,
      row_count integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE mekano_document_numbers (
      company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      document_id uuid NOT NULL REFERENCES purchase_download_documents(id) ON DELETE RESTRICT,
      document_type varchar(5) NOT NULL, prefix varchar(5) NOT NULL, number bigint NOT NULL,
      PRIMARY KEY(company_id,document_id), UNIQUE(company_id,document_type,prefix,number))`);
  }
  async down(q: QueryRunner): Promise<void> {
    for (const table of [
      'mekano_document_numbers',
      'mekano_exports',
      'mekano_document_overrides',
      'mekano_party_rules',
      'mekano_accounts',
      'mekano_settings',
      'mekano_access_events',
      'mekano_company_access',
      'jarvis_addon_products',
    ]) {
      await q.query(`DROP TABLE ${table}`);
    }
  }
}
