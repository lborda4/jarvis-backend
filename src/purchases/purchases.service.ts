import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { mapInvoiceXmlToPurchaseInvoiceDownload } from '../electronic-document/mappers/invoice-xml-to-purchase-invoice-download.mapper';
import { parseDianSalesInvoiceExcel } from '../invoices/helpers/sales-invoice-excel.helper';
import { validatePurchaseInvoiceExcelRows } from '../invoices/helpers/purchase-invoice-import-validation.helper';

export const purchaseNit = (value: string) => String(value ?? '').split('-')[0].replace(/\D/g, '');
export function validatePurchaseOwnership(detail: { cufe: string; buyer: { documentNumber: string | null } }, nit: string, cufe: string) {
  if (detail.cufe.toLowerCase() !== cufe.toLowerCase() || !purchaseNit(nit) || purchaseNit(detail.buyer.documentNumber ?? '') !== purchaseNit(nit))
    throw new ForbiddenException('El XML no corresponde a una compra de esta empresa.');
}
type JobRow = { rowIndex: number; cufe: string; issuerName: string; errors: string[]; status?: string; error?: string; documentId?: string };
@Injectable()
export class PurchasesService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private worker?: Promise<void>;
  private wakeRequested = false;
  private stopped = false;
  private busy = false;
  private logger = new Logger(PurchasesService.name);
  constructor(private db: DataSource, private nextpyme: NextPymeApiClient) {}
  onModuleInit() { this.wakeWorker(); }
  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Solo consulta al arrancar, recibir trabajo o recuperar una carga conocida. */
  private wakeWorker(): void {
    if (this.stopped) return;
    this.wakeRequested = true;
    if (this.worker) return;
    if (this.timer) clearTimeout(this.timer);
    this.worker = Promise.resolve().then(async () => {
      do {
        this.wakeRequested = false;
        while (!this.stopped && await this.tick()) { /* Vaciar la cola. */ }
      } while (this.wakeRequested && !this.stopped);
      if (this.stopped) return;
      // Tras un reinicio puede haber una carga cuya concesión aún no venció.
      // Programar solo su recuperación; una cola vacía queda sin temporizador.
      const [running] = await this.db.query(`SELECT
        ceil(extract(epoch FROM (min(updated_at) + interval '2 minutes' - now())) * 1000)::float AS "retryAfterMs"
        FROM purchase_download_jobs WHERE status='RUNNING'`);
      if (running?.retryAfterMs != null) this.scheduleWake(Math.max(5000, Number(running.retryAfterMs) + 100));
    }).catch(() => {
      this.logger.error('No se pudo procesar la cola de Mis compras.');
      this.scheduleWake(30000);
    }).finally(() => {
      this.worker = undefined;
      // Una solicitud pudo insertar un trabajo mientras terminaba el vaciado.
      if (this.wakeRequested) this.wakeWorker();
    });
  }

  private scheduleWake(delay: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; this.wakeWorker(); }, delay);
    this.timer.unref();
  }
  async account(companyId: string, write = false) {
    const [row] = await this.db.query(`SELECT a.*,p.name,p.document_limit,p.sale_price_cop,
      c.next_pyme_token,c.nit,c.is_demo,(SELECT count(*)::int FROM purchase_download_documents d WHERE d.company_id=a.company_id AND d.created_at>=a.period_start) used
      FROM purchase_download_accounts a JOIN plans p ON p.id=a.plan_id JOIN companies c ON c.id=a.company_id
      JOIN integrations i ON i.company_id=a.company_id AND i.provider='PURCHASES' AND i.active=true
      WHERE a.company_id=$1 AND a.active=true AND p.active=true AND p.provider='PURCHASES'`, [companyId]);
    if (!row) throw new ForbiddenException('La empresa no tiene habilitado el plan Mis compras.');
    if (write && row.is_demo) throw new ForbiddenException('La consulta real de compras no está disponible en la empresa de prueba.');
    row.expired = Boolean(row.expires_at && new Date(row.expires_at) <= new Date());
    if (write && row.expired) throw new ForbiddenException('El plan Mis compras está vencido. Puedes consultar y descargar tus documentos; renueva para cargar nuevas compras.');
    return row;
  }
  async status(companyId: string) {
    const row = await this.account(companyId);
    return { name: row.name, documentLimit: row.document_limit, documentsUsed: row.used,
      remaining: row.document_limit == null ? null : Math.max(0, row.document_limit - row.used),
      expiresAt: row.expires_at, expired: row.expired, configured: Boolean(row.next_pyme_token),
      priceCop: row.sale_price_cop == null ? null : Number(row.sale_price_cop) };
  }
  preview(file?: Express.Multer.File): JobRow[] {
    if (!file || !/\.xlsx?$/i.test(file.originalname)) throw new BadRequestException('Adjunta el Excel de facturas recibidas de la DIAN (.xls o .xlsx).');
    const { rows } = parseDianSalesInvoiceExcel(file.buffer);
    if (!rows.length || rows.length > 200) throw new BadRequestException('El archivo debe contener entre 1 y 200 facturas de compra.');
    const report = validatePurchaseInvoiceExcelRows(rows);
    return rows.map((row, index) => ({ rowIndex: index + 1, cufe: row.cufe.trim().toLowerCase(), issuerName: row.issuerName,
      errors: [...report.errors.filter(error => error.rowIndex === index + 1).map(error => error.reason),
        ...(!/^[a-f\d]{96}$/i.test(row.cufe.trim()) ? ['El CUFE debe tener 96 caracteres hexadecimales.'] : [])] }));
  }
  async start(companyId: string, file: Express.Multer.File | undefined, selectedRows: unknown) {
    const account = await this.account(companyId, true);
    if (!account.next_pyme_token) throw new BadRequestException('Administración debe configurar el token de NextPyme de la empresa antes de cargar compras.');
    if (!Array.isArray(selectedRows) || !selectedRows.length || selectedRows.some(n => !Number.isInteger(n))) throw new BadRequestException('Selecciona las filas que quieres cargar.');
    const preview = this.preview(file), selected = new Set(selectedRows);
    const rows = preview.filter(row => selected.has(row.rowIndex));
    if (rows.length !== selected.size || rows.some(row => row.errors.length)) throw new BadRequestException('Selecciona únicamente registros válidos del Excel.');
    const id = randomUUID();
    await this.db.transaction(async manager => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [companyId]);
      const [pending] = await manager.query(`SELECT id FROM purchase_download_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')`, [companyId]);
      if (pending) throw new BadRequestException('Ya hay una carga en curso para esta empresa. Espera a que termine.');
      await manager.query(`INSERT INTO purchase_download_jobs(id,company_id,rows) VALUES($1,$2,$3::jsonb)`, [id, companyId, JSON.stringify(rows)]);
    });
    this.wakeWorker();
    return { id };
  }
  async jobs(companyId: string) {
    await this.account(companyId);
    const jobs = await this.db.query(`SELECT id,status,rows,created_at FROM purchase_download_jobs WHERE company_id=$1 ORDER BY created_at DESC LIMIT 5`, [companyId]);
    if (jobs.some(job => job.status === 'PENDING' || job.status === 'RUNNING')) this.wakeWorker();
    return jobs;
  }
  async list(companyId: string, query: { search?: string; from?: string; to?: string; page?: string }) {
    await this.account(companyId);
    const search = String(query.search ?? '').trim().slice(0, 200).replace(/[\\%_]/g, '\\$&');
    for (const date of [query.from, query.to]) if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) throw new BadRequestException('Revisa las fechas del filtro.');
    const filter = `company_id=$1 AND ($2='' OR invoice_number ILIKE '%'||$2||'%' OR supplier_name ILIKE '%'||$2||'%' OR supplier_nit ILIKE '%'||$2||'%') AND ($3::date IS NULL OR issue_date >= $3::date) AND ($4::date IS NULL OR issue_date <= $4::date)`;
    const args = [companyId, search, query.from || null, query.to || null];
    const [count] = await this.db.query(`SELECT count(*)::int total FROM purchase_download_documents WHERE ${filter}`, args);
    const page = Math.min(Math.max(1, Number.parseInt(query.page ?? '1') || 1), Math.max(1, Math.ceil(count.total / 20)));
    const items = await this.db.query(`SELECT id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,detail->>'currency' AS currency FROM purchase_download_documents WHERE ${filter} ORDER BY issue_date DESC NULLS LAST,id LIMIT 20 OFFSET $5`, [...args, (page - 1) * 20]);
    return { items, total: count.total, page, limit: 20 };
  }
  async document(companyId: string, id: string, includeXml = true) {
    await this.account(companyId);
    const [row] = await this.db.query(`SELECT id,detail,${includeXml ? 'xml' : 'NULL::text AS xml'} FROM purchase_download_documents WHERE company_id=$1 AND id=$2`, [companyId, id]);
    if (!row) throw new NotFoundException('No se encontró la compra en esta empresa.');
    return row;
  }
  async configure(companyId: string, body: { planId: string; expiresAt?: string | null; active?: boolean }) {
    if (!/^[a-f\d-]{36}$/i.test(body.planId ?? '')) throw new BadRequestException('Selecciona el plan Mis compras.');
    if (body.expiresAt && (!/^\d{4}-\d{2}-\d{2}$/.test(body.expiresAt) || Number.isNaN(Date.parse(body.expiresAt)))) throw new BadRequestException('La fecha de vencimiento no es válida.');
    await this.db.transaction(async manager => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [companyId]);
      const [plan] = await manager.query(`SELECT id FROM plans WHERE id=$1 AND provider='PURCHASES' AND active=true`, [body.planId]);
      if (!plan) throw new BadRequestException('El plan seleccionado no corresponde a Mis compras.');
      const [company] = await manager.query('SELECT id FROM companies WHERE id=$1', [companyId]);
      if (!company) throw new NotFoundException('No se encontró la empresa.');
      await manager.query(`INSERT INTO purchase_download_accounts(company_id,plan_id,active,expires_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(company_id) DO UPDATE SET plan_id=$2,active=$3,expires_at=$4,updated_at=now()`, [companyId, body.planId, body.active !== false, body.expiresAt ? body.expiresAt + 'T23:59:59.999-05:00' : null]);
      await manager.query(`INSERT INTO integrations(company_id,provider,plan_id,active,subscription_status,subscription_started_at,included_document_types)
        VALUES($1,'PURCHASES',$2,$3,'ACTIVE',now(),'["PURCHASE_INVOICE"]')
        ON CONFLICT(company_id,provider) DO UPDATE SET plan_id=$2,active=$3,subscription_status='ACTIVE'`, [companyId, body.planId, body.active !== false]);
    });
    return { saved: true };
  }
  async adminAccount(companyId: string) {
    const [row] = await this.db.query('SELECT plan_id,active,expires_at FROM purchase_download_accounts WHERE company_id=$1', [companyId]);
    return row ?? null;
  }
  async tick() {
    if (this.busy) return false;
    this.busy = true;
    const lease = randomUUID();
    try {
      const [job] = await this.db.query(`WITH candidate AS (SELECT id FROM purchase_download_jobs WHERE status='PENDING' OR (status='RUNNING' AND updated_at < now()-interval '2 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED), changed AS
        (UPDATE purchase_download_jobs SET status='RUNNING',lease_id=$1,updated_at=now() WHERE id IN(SELECT id FROM candidate) RETURNING *) SELECT * FROM changed`, [lease]);
      if (!job) return false;
      for (const row of job.rows as JobRow[]) {
        if (this.stopped) return false;
        if (row.status) continue;
        try {
          const account = await this.account(job.company_id, true);
          const [existing] = await this.db.query('SELECT id FROM purchase_download_documents WHERE company_id=$1 AND cufe=$2', [job.company_id, row.cufe]);
          if (existing) { row.documentId = existing.id; row.status = 'REUSED'; }
          else {
            if (account.document_limit != null && account.used >= account.document_limit) throw new ForbiddenException('Se agotó el cupo del plan Mis compras.');
            const xml = await this.nextpyme.getInvoiceXmlByCufe(row.cufe, account.next_pyme_token);
            if (/<!DOCTYPE|<!ENTITY/i.test(xml) || Buffer.byteLength(xml) > 10 * 1024 * 1024) throw new BadRequestException('El XML recibido no es válido.');
            const id = randomUUID(), detail = mapInvoiceXmlToPurchaseInvoiceDownload(xml, id, row.cufe);
            validatePurchaseOwnership(detail, account.nit, row.cufe);
            await this.db.transaction(async manager => {
              await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [job.company_id]);
              const [saved] = await manager.query('SELECT id FROM purchase_download_documents WHERE company_id=$1 AND cufe=$2', [job.company_id, row.cufe]);
              if (saved) { row.documentId = saved.id; row.status = 'REUSED'; return; }
              const fresh = await this.account(job.company_id, true);
              if (fresh.document_limit !== null && fresh.used >= fresh.document_limit) throw new ForbiddenException('Se agotó el cupo del plan Mis compras.');
              await manager.query(`INSERT INTO purchase_download_documents(id,company_id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,xml,detail)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`, [id, job.company_id, row.cufe, detail.invoiceNumber, detail.issuer.name, detail.issuer.documentNumber, detail.issueDate, detail.total, xml, JSON.stringify(detail)]);
              row.documentId = id; row.status = 'IMPORTED';
            });
          }
        } catch (error) {
          row.status = 'ERROR';
          row.error = error instanceof ForbiddenException || error instanceof BadRequestException ? error.message : 'No se pudo consultar el XML. Puedes volver a cargar esta factura.';
        }
        const result = await this.db.query(`WITH changed AS (UPDATE purchase_download_jobs SET rows=$3::jsonb,updated_at=now() WHERE id=$1 AND lease_id=$2 RETURNING id) SELECT id FROM changed`, [job.id, lease, JSON.stringify(job.rows)]);
        if (!result.length) return true;
      }
      await this.db.query(`UPDATE purchase_download_jobs SET status='DONE',updated_at=now() WHERE id=$1 AND lease_id=$2`, [job.id, lease]);
      return true;
    } finally { this.busy = false; }
  }
}
