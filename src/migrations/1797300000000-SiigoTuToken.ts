import { MigrationInterface, QueryRunner } from 'typeorm';

export class SiigoTuToken1797300000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Preserve plan IDs, prices, quotas, download history and the original consumption period.
    await q.query(`UPDATE plans SET name='Tu token',provider='SIIGO' WHERE code='PURCHASE_DOWNLOADS'`);
    // Standalone download customers become SIIGO customers. Existing accounting plans take precedence.
    await q.query(`UPDATE integrations old SET provider='SIIGO'
      WHERE old.provider='PURCHASES' AND NOT EXISTS(SELECT 1 FROM integrations current
        WHERE current.company_id=old.company_id AND current.provider='SIIGO')`);
    await q.query(`UPDATE integrations current SET plan_id=old.plan_id,active=old.active,
      subscription_status=old.subscription_status,subscription_started_at=old.subscription_started_at,
      included_document_types=old.included_document_types,document_limits=NULL
      FROM integrations old WHERE old.provider='PURCHASES' AND current.provider='SIIGO'
        AND current.company_id=old.company_id AND (NOT current.active OR current.plan_id IS NULL)`);
    await q.query(`UPDATE integrations SET active=false WHERE provider='PURCHASES'`);
    await q.query(`UPDATE purchase_download_accounts a SET active=false FROM integrations i
      JOIN plans p ON p.id=i.plan_id WHERE i.company_id=a.company_id AND i.provider='SIIGO'
      AND p.code<>'PURCHASE_DOWNLOADS'`);
  }
  async down() {
    // Reversing would make SIIGO assignments disagree with the catalog and could lose paid plan choices.
    throw new Error('Tu token conserva asignaciones e historial. Revertir requiere una migración de datos explícita.');
  }
}
