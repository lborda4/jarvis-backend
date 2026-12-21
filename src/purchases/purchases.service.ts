import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, OnModuleDestroy, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { mapInvoiceXmlToPurchaseInvoiceDownload } from '../electronic-document/mappers/invoice-xml-to-purchase-invoice-download.mapper';
import { mapNextPymeJsonToPurchaseDownload } from '../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper';
import { parsePurchaseDownloadExcel } from './purchase-download-excel';
import type { PurchaseDownloadGroup } from './purchase-download-group';
import { PurchaseNextpymeLimiter } from './purchase-nextpyme-limiter';
import { NotSalesInvoiceError, isNotSalesInvoiceMessage, NOT_SALES_INVOICE_MESSAGE } from '../integration/jarvis/nextpyme/not-sales-invoice.error';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';


export const purchaseNit = (value: string) => String(value ?? '').split('-')[0].replace(/\D/g, '');
export function validatePurchaseOwnership(detail: { cufe: string; buyer: { documentNumber: string | null }; issuer?: { documentNumber: string | null } }, nit: string, cufe: string) {
  const ownNit = purchaseNit(nit);
  const isBuyer = purchaseNit(detail.buyer.documentNumber ?? '') === ownNit;
  const isIssuer = purchaseNit(detail.issuer?.documentNumber ?? '') === ownNit;
  if (detail.cufe.toLowerCase() !== cufe.toLowerCase() || !ownNit || (!isBuyer && !isIssuer))
    throw new ForbiddenException('La factura no corresponde a un documento de esta empresa.');
}

type JobRow = { rowIndex: number; cufe: string; issuerName: string; errors: string[]; group?: PurchaseDownloadGroup; status?: string; error?: string; documentId?: string; attempts?: number; nextAttemptAt?: string; retryable?: boolean };
const MAX_PURCHASE_RETRIES = 3;
const MAX_PURCHASE_ATTEMPTS = 1 + MAX_PURCHASE_RETRIES;
const MAX_PURCHASE_RETRY_DELAY_MS = 5 * 60 * 1000;
@Injectable()
export class PurchasesService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private worker?: Promise<void>;
  private wakeRequested = false;
  private stopped = false;
  private busy = false;
  private logger = new Logger(PurchasesService.name);
  private readonly requestLimiter: PurchaseNextpymeLimiter;
  constructor(private db: DataSource, private nextpyme: NextPymeApiClient) {
    this.requestLimiter = new PurchaseNextpymeLimiter(db);
  }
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
      // Both provider waits and expired worker leases survive a restart.
      const [running] = await this.db.query(`SELECT
        ceil(extract(epoch FROM (min(ready_at)-now())) * 1000)::float AS "retryAfterMs"
        FROM (SELECT next_run_at AS ready_at FROM purchase_download_jobs WHERE status='PENDING'
          UNION ALL SELECT updated_at+interval '2 minutes' FROM purchase_download_jobs WHERE status='RUNNING') wake`);
      if (running?.retryAfterMs != null) this.scheduleWake(Math.max(25, Number(running.retryAfterMs) + 25));
    }).catch(() => {
      this.logger.error('No se pudo procesar la cola de Tu token.');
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
    const [row] = await this.db.query(`SELECT a.*,p.name,p.document_limit,p.sale_price_cop,i.subscription_status,
      c.next_pyme_token,c.nit,c.is_demo,(SELECT count(*)::int FROM purchase_download_documents d WHERE d.company_id=a.company_id AND d.created_at>=a.period_start) used
      FROM purchase_download_accounts a JOIN plans p ON p.id=a.plan_id JOIN companies c ON c.id=a.company_id
      JOIN integrations i ON i.company_id=a.company_id AND i.provider='SIIGO' AND i.plan_id=a.plan_id AND i.active=true
      WHERE a.company_id=$1 AND a.active=true AND p.active=true AND p.provider='SIIGO' AND (p.code='PURCHASE_DOWNLOADS' OR strpos(p.code,'PURCHASE_DOWNLOADS_')=1)`, [companyId]);
    if (!row) throw new ForbiddenException('La empresa no tiene habilitado el plan Tu token.');
    if (write && row.is_demo) throw new ForbiddenException('La consulta real de compras no está disponible en la empresa de prueba.');
    row.expired = Boolean((row.expires_at && new Date(row.expires_at) <= new Date()) || ['SUSPENDED', 'CANCELLED'].includes(row.subscription_status));
    if (write && row.expired) throw new ForbiddenException('El plan Tu token está vencido. Puedes consultar y descargar tus documentos; renueva para cargar nuevas compras.');
    return row;
  }
  async status(companyId: string) {
    const row = await this.account(companyId);
    return { name: row.name, documentLimit: row.document_limit, documentsUsed: row.used,
      remaining: row.document_limit == null ? null : Math.max(0, row.document_limit - row.used),
      expiresAt: row.expires_at, expired: row.expired, configured: Boolean(row.next_pyme_token),
      priceCop: row.sale_price_cop == null ? null : Number(row.sale_price_cop) };
  }
  async remove(companyId: string, selectedIds: unknown) {
    await this.account(companyId, true);
    if (!Array.isArray(selectedIds) || !selectedIds.length || selectedIds.length > 10000 || selectedIds.some(id =>
      typeof id !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id))) {
      throw new BadRequestException('Selecciona entre 1 y 10000 registros válidos para eliminar.');
    }
    const ids = [...new Set((selectedIds as string[]).map(id => id.toLowerCase()))];
    return this.db.transaction(async manager => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [companyId]);
      const [pending] = await manager.query(`SELECT id FROM purchase_download_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')`, [companyId]);
      if (pending) throw new BadRequestException('Espera a que termine la carga antes de eliminar registros.');
      const owned = await manager.query('SELECT id FROM purchase_download_documents WHERE company_id=$1 AND id=ANY($2::uuid[]) FOR UPDATE', [companyId, ids]);
      if (owned.length !== ids.length) throw new NotFoundException('Uno o más registros no se encontraron en esta empresa. Actualiza el listado.');
      // Keep the original rows for quota accounting and reuse without another external query.
      const removed = await manager.query(`WITH removed AS (
        UPDATE purchase_download_documents SET deleted_at=now()
        WHERE company_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL RETURNING id
      ) SELECT id FROM removed`, [companyId, ids]);
      return { deleted: removed.length };
    });
  }
  preview(file?: Express.Multer.File): JobRow[] {
    if (!file || !/\.xlsx?$/i.test(file.originalname)) throw new BadRequestException('Adjunta un Excel de la DIAN o con CUFEs en la primera columna (.xls o .xlsx).');
    return parsePurchaseDownloadExcel(file.buffer);
  }
  async start(companyId: string, file: Express.Multer.File | undefined, selectedRows: unknown) {
    const account = await this.account(companyId, true);
    if (!account.next_pyme_token) throw new BadRequestException('Administración debe configurar el token de NextPyme de la empresa antes de cargar compras.');
    if (!Array.isArray(selectedRows) || !selectedRows.length || selectedRows.some(n => !Number.isInteger(n))) throw new BadRequestException('Selecciona las filas que quieres cargar.');
    const preview = this.preview(file), selected = new Set(selectedRows);
    const fileName = String(file?.originalname ?? '').split(/[\\/]/).pop()?.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 255) || null;
    const rows = preview.filter(row => selected.has(row.rowIndex));
    if (rows.length !== selected.size || rows.some(row => row.errors.length)) throw new BadRequestException('Selecciona únicamente registros válidos del Excel.');
    const id = randomUUID();
    await this.db.transaction(async manager => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [companyId]);
      const [pending] = await manager.query(`SELECT id FROM purchase_download_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')`, [companyId]);
      if (pending) throw new BadRequestException('Ya hay una carga en curso para esta empresa. Espera a que termine.');
      await manager.query(`INSERT INTO purchase_download_jobs(id,company_id,rows,file_name) VALUES($1,$2,$3::jsonb,$4)`, [id, companyId, JSON.stringify(rows), fileName]);
    });
    this.wakeWorker();
    return { id };
  }
  async jobs(companyId: string) {
    await this.account(companyId);
    const jobs = await this.db.query(`SELECT id,status,rows,created_at FROM purchase_download_jobs WHERE company_id=$1 ORDER BY updated_at DESC,created_at DESC LIMIT 5`, [companyId]);
    if (jobs.some(job => job.status === 'PENDING' || job.status === 'RUNNING')) this.wakeWorker();
    return jobs;
  }
  async imports(companyId: string, pageValue?: string) {
    await this.account(companyId);
    const [count] = await this.db.query('SELECT count(*)::int total FROM purchase_download_jobs WHERE company_id=$1', [companyId]);
    const page = Math.min(Math.max(1, Number.parseInt(pageValue ?? '1') || 1), Math.max(1, Math.ceil(count.total / 20)));
    const items = await this.db.query(`SELECT job.id, job.file_name AS "fileName", job.created_at AS "createdAt", job.status,
      jsonb_array_length(job.rows) AS "totalRows",
      (SELECT count(*)::int FROM jsonb_array_elements(job.rows) entry WHERE entry->>'status'='IMPORTED') AS "importedRows",
      (SELECT count(*)::int FROM jsonb_array_elements(job.rows) entry WHERE entry->>'status'='REUSED') AS "reusedRows",
      (SELECT count(*)::int FROM jsonb_array_elements(job.rows) entry WHERE entry->>'status'='ERROR') AS "errorRows"
      FROM purchase_download_jobs job WHERE job.company_id=$1 ORDER BY job.created_at DESC,job.id DESC LIMIT 20 OFFSET $2`, [companyId, (page - 1) * 20]);
    return { items, total: count.total, page, limit: 20 };
  }
  async importDetails(companyId: string, id: string) {
    await this.account(companyId);
    const [job] = await this.db.query(`SELECT id, file_name AS "fileName", created_at AS "createdAt", status, rows
      FROM purchase_download_jobs WHERE company_id=$1 AND id=$2`, [companyId, id]);
    if (!job) throw new NotFoundException('No se encontró esta importación en la empresa.');
    const rows = job.rows as JobRow[];
    return { ...job, totalRows: rows.length, importedRows: rows.filter(row => row.status === 'IMPORTED').length,
      reusedRows: rows.filter(row => row.status === 'REUSED').length, errorRows: rows.filter(row => row.status === 'ERROR').length };
  }
  async retryImport(companyId: string, id: string) {
    const account = await this.account(companyId, true);
    if (!account.next_pyme_token) throw new BadRequestException('Administración debe configurar el token de NextPyme de la empresa.');
    await this.db.transaction(async manager => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [companyId]);
      const [pending] = await manager.query(`SELECT id FROM purchase_download_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')`, [companyId]);
      if (pending) throw new BadRequestException('Ya hay una carga en curso para esta empresa. Espera a que termine.');
      const [job] = await manager.query('SELECT id,status,rows FROM purchase_download_jobs WHERE company_id=$1 AND id=$2 FOR UPDATE', [companyId, id]);
      if (!job) throw new NotFoundException('No se encontró esta importación en la empresa.');
      if (job.status !== 'DONE') throw new BadRequestException('Esta importación todavía no ha terminado.');
      const rows = job.rows as JobRow[];
      if (!rows.some(row => row.status === 'ERROR' && row.retryable !== false && !isNotSalesInvoiceMessage(row.error))) throw new BadRequestException('Esta importación no tiene registros pendientes de reintentar.');
      for (const row of rows) if (row.status === 'ERROR' && row.retryable !== false && !isNotSalesInvoiceMessage(row.error)) {
        delete row.status; delete row.error; delete row.nextAttemptAt; row.attempts = 0;
      }
      await manager.query(`UPDATE purchase_download_jobs SET status='PENDING',rows=$3::jsonb,next_run_at=now(),lease_id=NULL,updated_at=now()
        WHERE company_id=$1 AND id=$2`, [companyId, id, JSON.stringify(rows)]);
    });
    this.wakeWorker();
    return { id };
  }
  private purchaseFilters(companyId: string, query: { search?: string; from?: string; to?: string; group?: string; importId?: string }) {
    const search = String(query.search ?? '').trim().slice(0, 200).replace(/[\\%_]/g, '\\$&');
    for (const date of [query.from, query.to]) if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) throw new BadRequestException('Revisa las fechas del filtro.');
    const importId = query.importId || null;
    if (importId && !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(importId)) throw new BadRequestException('Selecciona una importación válida.');
    const group = query.group || 'ALL';
    if (!['ALL', 'EMITIDO', 'RECIBIDO'].includes(group)) throw new BadRequestException('Selecciona emitidos, recibidos o ambos.');
    const filter = `company_id=$1 AND deleted_at IS NULL AND ($2='' OR invoice_number ILIKE '%'||$2||'%' OR supplier_name ILIKE '%'||$2||'%' OR supplier_nit ILIKE '%'||$2||'%' OR cufe ILIKE '%'||$2||'%') AND ($3::date IS NULL OR issue_date >= $3::date) AND ($4::date IS NULL OR issue_date <= $4::date) AND ($5='ALL' OR COALESCE(detail->>'downloadGroup','') NOT IN ('EMITIDO','RECIBIDO') OR detail->>'downloadGroup'=$5) AND ($6::uuid IS NULL OR EXISTS (
      SELECT 1 FROM purchase_download_jobs batch CROSS JOIN LATERAL jsonb_array_elements(batch.rows) AS entry(value)
      WHERE batch.id=$6::uuid AND batch.company_id=purchase_download_documents.company_id
      AND (entry.value->>'documentId'=purchase_download_documents.id::text OR entry.value->>'cufe'=purchase_download_documents.cufe)))`;
    const args = [companyId, search, query.from || null, query.to || null, group, importId];
    return { filter, args };
  }
  async ids(companyId: string, query: { search?: string; from?: string; to?: string; group?: string; importId?: string }) {
    await this.account(companyId);
    const { filter, args } = this.purchaseFilters(companyId, query);
    const rows = await this.db.query(`SELECT id FROM purchase_download_documents WHERE ${filter} ORDER BY issue_date DESC NULLS LAST,id`, args);
    return { ids: rows.map((row: { id: string }) => row.id) };
  }
  async list(companyId: string, query: { search?: string; from?: string; to?: string; group?: string; importId?: string; page?: string }) {
    await this.account(companyId);
    const { filter, args } = this.purchaseFilters(companyId, query);
    const [count] = await this.db.query(`SELECT count(*)::int total FROM purchase_download_documents WHERE ${filter}`, args);
    const page = Math.min(Math.max(1, Number.parseInt(query.page ?? '1') || 1), Math.max(1, Math.ceil(count.total / 20)));
    const items = await this.db.query(`SELECT id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,detail->>'currency' AS currency FROM purchase_download_documents WHERE ${filter} ORDER BY issue_date DESC NULLS LAST,id LIMIT 20 OFFSET $7`, [...args, (page - 1) * 20]);
    return { items, total: count.total, page, limit: 20 };
  }
  async document(companyId: string, id: string, includeXml = true) {
    const account = await this.account(companyId);
    const [row] = await this.db.query(`SELECT id,detail,xml FROM purchase_download_documents WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL`, [companyId, id]);
    if (!row) throw new NotFoundException('No se encontró la compra en esta empresa.');
    // Excel/PDF use saved JSON. Fetch the original XML only on explicit download.
    if (includeXml && !row.xml) {
      const deadline = Date.now() + 60000;
      let permit = await this.requestLimiter.take();
      while (!permit.allowed && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.min(1000, permit.retryAfterMs, Math.max(1, deadline - Date.now()))));
        permit = await this.requestLimiter.take();
      }
      if (!permit.allowed) throw new ServiceUnavailableException('Hay consultas en curso. Intenta descargar el XML nuevamente en un momento.');
      try {
        const xml = await this.nextpyme.getInvoiceXmlByCufe(row.detail.cufe, account.next_pyme_token);
        const parsed = mapInvoiceXmlToPurchaseInvoiceDownload(xml, row.id, row.detail.cufe);
        validatePurchaseOwnership(parsed, account.nit, row.detail.cufe);
        await this.db.query('UPDATE purchase_download_documents SET xml=$3 WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL', [companyId, id, xml]);
        row.xml = xml;
      } catch (error) {
        if (error instanceof NextPymeXmlDownloadError && error.upstreamStatus === 429) await this.requestLimiter.coolDown(Math.max(60000, error.retryAfterMs));
        throw error;
      } finally {
        await this.requestLimiter.release(permit.leaseId!);
      }
    }
    // Keep tax enrichment for legacy XML imports without replacing JSON source data.
    const parsed = row.xml && row.detail.source !== 'nextpyme-json' ? mapInvoiceXmlToPurchaseInvoiceDownload(row.xml, row.id, row.detail.cufe) : null;
    return { ...row, detail: parsed ? { ...row.detail, items: parsed.items, taxes: parsed.taxes } : row.detail, xml: includeXml ? row.xml : null };
  }
  async tick() {
    if (this.busy) return false;
    this.busy = true;
    const lease = randomUUID();
    try {
      const [job] = await this.db.query(`WITH candidate AS (SELECT id FROM purchase_download_jobs WHERE (status='PENDING' AND next_run_at<=now()) OR (status='RUNNING' AND updated_at < now()-interval '2 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED), changed AS
        (UPDATE purchase_download_jobs SET status='RUNNING',lease_id=$1,updated_at=now() WHERE id IN(SELECT id FROM candidate) RETURNING *) SELECT * FROM changed`, [lease]);
      if (!job) return false;
      const allRows = job.rows as JobRow[];
      // Apply the limit to durable retries left by older workers as well.
      for (const row of allRows) {
        if (isNotSalesInvoiceMessage(row.error)) { row.status = 'ERROR'; row.retryable = false; row.error = NOT_SALES_INVOICE_MESSAGE; delete row.nextAttemptAt; }
        if (row.status === 'RETRY' && (row.attempts ?? 0) >= MAX_PURCHASE_ATTEMPTS) {
          row.status = 'ERROR';
          row.error = `Se agotaron los ${MAX_PURCHASE_RETRIES} reintentos automáticos. Puedes reintentar los pendientes manualmente.`;
          delete row.nextAttemptAt;
        }
      }
      const firstPass = allRows.filter(row => !row.status);
      const pendingRows = firstPass.length ? firstPass : allRows.filter(row => row.status === 'RETRY' && (!row.nextAttemptAt || Date.parse(row.nextAttemptAt) <= Date.now()));
      let deferForMs = 0;
      for (const row of pendingRows) {
        if (this.stopped) return false;
        row.attempts = (row.attempts ?? 0) + 1;
        try {
          const account = await this.account(job.company_id, true);
          const [existing] = await this.db.query('SELECT id,deleted_at FROM purchase_download_documents WHERE company_id=$1 AND cufe=$2', [job.company_id, row.cufe]);
          let restoreDocument = Boolean(existing?.deleted_at);
          if (existing) { row.documentId = existing.id; row.status = 'REUSED'; }
          else {
            if (account.document_limit != null && account.used >= account.document_limit) throw new ForbiddenException('Se agotó el cupo del plan Tu token.');
            const permit = await this.requestLimiter.take();
            if (!permit.allowed) {
              row.attempts -= 1;
              deferForMs = permit.retryAfterMs;
              break;
            }
            let data: Awaited<ReturnType<NextPymeApiClient['getPurchaseInvoiceDataByCufe']>>;
            try {
              data = await this.nextpyme.getPurchaseInvoiceDataByCufe(row.cufe, account.next_pyme_token);
            } catch (error) {
              // Publish provider cooldown before releasing the shared request slot.
              if (error instanceof NextPymeXmlDownloadError && error.upstreamStatus === 429) {
                await this.requestLimiter.coolDown(Math.max(60000, error.retryAfterMs));
              }
              throw error;
            } finally {
              await this.requestLimiter.release(permit.leaseId!);
            }
            const id = randomUUID(), detail = { ...mapNextPymeJsonToPurchaseDownload(data, id, row.cufe), source: 'nextpyme-json', downloadGroup: row.group ?? null };
            validatePurchaseOwnership(detail, account.nit, row.cufe);
            await this.db.transaction(async manager => {
              await manager.query(`SELECT pg_advisory_xact_lock(hashtext('purchase-downloads:' || $1))`, [job.company_id]);
              const [saved] = await manager.query('SELECT id,deleted_at FROM purchase_download_documents WHERE company_id=$1 AND cufe=$2', [job.company_id, row.cufe]);
              if (saved) { restoreDocument = Boolean(saved.deleted_at); row.documentId = saved.id; row.status = 'REUSED'; return; }
              const fresh = await this.account(job.company_id, true);
              if (fresh.document_limit !== null && fresh.used >= fresh.document_limit) throw new ForbiddenException('Se agotó el cupo del plan Tu token.');
              await manager.query(`INSERT INTO purchase_download_documents(id,company_id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,xml,detail)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`, [id, job.company_id, row.cufe, detail.invoiceNumber, detail.issuer.name, detail.issuer.documentNumber, detail.issueDate, detail.total, null, JSON.stringify(detail)]);
              row.documentId = id; row.status = 'IMPORTED';
            });
          }
          if (restoreDocument && row.documentId) {
            await this.db.query('UPDATE purchase_download_documents SET deleted_at=NULL WHERE company_id=$1 AND id=$2', [job.company_id, row.documentId]);
          }
          if (row.group && row.documentId && row.status === 'REUSED') {
            await this.db.query(`UPDATE purchase_download_documents SET detail=jsonb_set(detail, '{downloadGroup}', to_jsonb($3::text), true) WHERE company_id=$1 AND id=$2`, [job.company_id, row.documentId, row.group]);
          }
          delete row.error;
          delete row.nextAttemptAt;
        } catch (error) {
          const providerError = error instanceof NextPymeXmlDownloadError ? error : null;
          const retryable = providerError ? providerError.retryable : !(error instanceof ForbiddenException || error instanceof BadRequestException || error instanceof ServiceUnavailableException);
          const retryDelayMs = Math.max(Math.min(MAX_PURCHASE_RETRY_DELAY_MS, 5000 * 3 ** Math.min(4, row.attempts - 1)), providerError?.retryAfterMs ?? 0, providerError?.upstreamStatus === 429 ? 60000 : 0);
          row.status = retryable && row.attempts < MAX_PURCHASE_ATTEMPTS ? 'RETRY' : 'ERROR';
          if (error instanceof NotSalesInvoiceError) row.retryable = false;
          else delete row.retryable;
          row.error = error instanceof NotSalesInvoiceError ? NOT_SALES_INVOICE_MESSAGE : error instanceof ForbiddenException || error instanceof BadRequestException ? error.message
            : providerError?.upstreamStatus === 401 || providerError?.upstreamStatus === 403 ? 'NextPyme rechazó el token de la empresa. Solicita a administración que revise la configuración.'
            : row.status === 'RETRY' ? 'Consulta pendiente. Se reintentará automáticamente al terminar el recorrido del archivo.'
            : `No se pudieron obtener los datos de la factura después de ${row.attempts} intento(s)${providerError?.upstreamStatus ? ` (NextPyme HTTP ${providerError.upstreamStatus})` : ''}. Puedes reintentar los pendientes.`;
          if (row.status === 'RETRY') row.nextAttemptAt = new Date(Date.now() + retryDelayMs).toISOString();
          else delete row.nextAttemptAt;
        }
        const result = await this.db.query(`WITH changed AS (UPDATE purchase_download_jobs SET rows=$3::jsonb,updated_at=now() WHERE id=$1 AND lease_id=$2 RETURNING id) SELECT id FROM changed`, [job.id, lease, JSON.stringify(job.rows)]);
        if (!result.length) return true;
      }
      const retries = allRows.filter(row => row.status === 'RETRY');
      if (deferForMs || retries.length) {
        const earliestRetry = retries.reduce((earliest, row) => Math.min(earliest, Date.parse(row.nextAttemptAt ?? '') || Date.now()), Infinity);
        const delayMs = deferForMs || Math.max(0, earliestRetry - Date.now());
        await this.db.query(`UPDATE purchase_download_jobs SET status='PENDING',rows=$3::jsonb,
          next_run_at=now()+($4::int * interval '1 millisecond'),updated_at=now()
          WHERE id=$1 AND lease_id=$2`, [job.id, lease, JSON.stringify(allRows), Math.min(2147483647, Math.max(1, Math.ceil(delayMs)))]);
      } else {
        await this.db.query(`UPDATE purchase_download_jobs SET status='DONE',rows=$3::jsonb,updated_at=now() WHERE id=$1 AND lease_id=$2`, [job.id, lease, JSON.stringify(allRows)]);
      }
      return true;
    } finally { this.busy = false; }
  }
}
