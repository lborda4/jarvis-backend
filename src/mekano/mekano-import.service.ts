import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { NextPymeXmlDownloadError } from '../integration/jarvis/nextpyme/nextpyme-xml-download.error';
import { mapNextPymeJsonToPurchaseDownload } from '../electronic-document/mappers/nextpyme-json-to-purchase-download.mapper';
import { parsePurchaseDownloadExcel } from '../purchases/purchase-download-excel';
import { PurchaseNextpymeLimiter } from '../purchases/purchase-nextpyme-limiter';
import { MekanoService } from './mekano.service';

type ImportRow = { cufe: string; rowIndex: number; status?: 'IMPORTED' | 'REUSED' | 'ERROR'; error?: string; documentId?: string; attempts?: number; nextAttemptAt?: string };
const nit = (value: unknown) => String(value ?? '').split('-')[0].replace(/\D/g, '');

/** Independent Mekano queue and documents. Only parser, provider transport and pacing are shared. */
@Injectable()
export class MekanoImportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MekanoImportService.name);
  private workerFailures = 0;
  private readonly maxWorkerRetries = 3;
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private worker?: Promise<void>;
  private wakeAgain = false;
  private readonly limiter: PurchaseNextpymeLimiter;
  constructor(private readonly db: DataSource, private readonly api: NextPymeApiClient, private readonly mekano: MekanoService) {
    this.limiter = new PurchaseNextpymeLimiter(db);
  }
  onModuleInit() { this.wake(); }
  onModuleDestroy() { this.stopped = true; if (this.timer) { clearTimeout(this.timer); this.timer = undefined; } }
  private wake(resetRetries = false) {
    if (this.stopped) return;
    if (resetRetries) this.workerFailures = 0;
    // Polling the history must not restart an exhausted worker or bypass backoff.
    if (this.workerFailures > this.maxWorkerRetries || (this.timer && !resetRetries)) return;
    this.wakeAgain = true;
    if (this.worker) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    this.worker = Promise.resolve().then(async () => {
      do { this.wakeAgain = false; while (!this.stopped && await this.tick()) { /* durable queue */ } } while (this.wakeAgain && !this.stopped);
      const [pending] = await this.db.query(`SELECT min(CASE WHEN status='RUNNING' THEN updated_at+interval '2 minutes' ELSE next_run_at END) AS ready FROM mekano_import_jobs WHERE status IN ('PENDING','RUNNING')`);
      if (pending?.ready) this.schedule(Math.max(100, new Date(pending.ready).getTime() - Date.now()));
      this.workerFailures = 0;
    }).catch((error: unknown) => {
      this.wakeAgain = false;
      this.workerFailures += 1;
      const rawCode = (error as { code?: unknown; driverError?: { code?: unknown } } | null)?.driverError?.code
        ?? (error as { code?: unknown } | null)?.code;
      const code = typeof rawCode === 'string' && /^[A-Z0-9_]{1,40}$/.test(rawCode) ? rawCode : 'UNKNOWN';
      const exhausted = this.workerFailures > this.maxWorkerRetries;
      this.logger.error(`[mekano-import] worker attempt=${this.workerFailures}/4 code=${code}. ${exhausted ? 'Reintentos agotados; se detiene el proceso automático.' : 'Se reintentará en 30 segundos.'}`);
      if (!exhausted) this.schedule(30000);
    }).finally(() => { this.worker = undefined; if (this.wakeAgain) this.wake(); });
  }
  private schedule(delay: number) {
    if (this.stopped) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    this.timer = setTimeout(() => { this.timer = undefined; this.wake(); }, Math.min(2147483647, Math.max(100, delay)));
    this.timer.unref();
  }
  private async account(company: string) {
    const access = await this.mekano.status(company);
    if (!access.enabled) throw new ForbiddenException('El plan Plantilla Mekano está inactivo o vencido.');
    const [row] = await this.db.query('SELECT nit,next_pyme_token FROM companies WHERE id=$1', [company]);
    if (!row?.next_pyme_token?.trim()) throw new BadRequestException('Administración debe configurar el token de NextPyme de esta empresa para consultar los CUFEs.');
    return row as { nit: string; next_pyme_token: string };
  }
  async start(company: string, file?: Express.Multer.File) {
    await this.account(company);
    if (!file?.buffer?.length || file.buffer.length > 5 * 1024 * 1024 || !/\.xlsx?$/i.test(file.originalname)) throw new BadRequestException('Sube el Excel de la DIAN en formato .xls o .xlsx (máximo 5 MB).');
    const rows = parsePurchaseDownloadExcel(file.buffer).map(({ cufe, rowIndex }) => ({ cufe, rowIndex }));
    if (rows.length > 10000) throw new BadRequestException('Carga un máximo de 10.000 CUFEs por archivo.');
    const id = randomUUID();
    await this.db.transaction(async manager => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('mekano:' || $1))", [company]);
      const [pending] = await manager.query("SELECT id FROM mekano_import_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')", [company]);
      if (pending) throw new BadRequestException('Ya hay un archivo de Mekano en proceso. Espera a que termine.');
      await manager.query('INSERT INTO mekano_import_jobs(id,company_id,file_name,rows) VALUES($1,$2,$3,$4::jsonb)', [id, company, file.originalname.slice(0, 255), JSON.stringify(rows)]);
    });
    this.wake(true);
    return { id };
  }
  async jobs(company: string) {
    const access = await this.mekano.status(company);
    if (!access.canRead) throw new ForbiddenException('Esta empresa no tiene Plantilla Mekano.');
    const jobs = await this.db.query('SELECT id,file_name AS "fileName",status,rows,created_at FROM mekano_import_jobs WHERE company_id=$1 ORDER BY created_at DESC LIMIT 5', [company]);
    if (jobs.some(job => job.status !== 'DONE')) this.wake();
    return jobs;
  }
  async retry(company: string, id: string) {
    await this.account(company);
    await this.db.transaction(async manager => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('mekano:' || $1))", [company]);
      const [pending] = await manager.query("SELECT id FROM mekano_import_jobs WHERE company_id=$1 AND status IN ('PENDING','RUNNING')", [company]);
      if (pending) throw new BadRequestException('Espera a que termine la carga actual.');
      const [job] = await manager.query('SELECT rows FROM mekano_import_jobs WHERE company_id=$1 AND id=$2 FOR UPDATE', [company, id]);
      if (!job) throw new BadRequestException('No se encontró la carga de esta empresa.');
      const rows: ImportRow[] = job.rows.map((row: ImportRow) => row.status === 'ERROR' ? { cufe: row.cufe, rowIndex: row.rowIndex } : row);
      await manager.query("UPDATE mekano_import_jobs SET rows=$3::jsonb,status='PENDING',next_run_at=now(),updated_at=now() WHERE company_id=$1 AND id=$2", [company, id, JSON.stringify(rows)]);
    });
    this.wake(true);
    return { id };
  }
  /** One row per lease, safe to resume after restarts and across server replicas. */
  async tick(): Promise<boolean> {
    const lease = randomUUID();
    const [job] = await this.db.query(`WITH candidate AS (SELECT id FROM mekano_import_jobs
      WHERE (status='PENDING' AND next_run_at<=now()) OR (status='RUNNING' AND updated_at<now()-interval '2 minutes')
      ORDER BY next_run_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      UPDATE mekano_import_jobs j SET status='RUNNING',lease_id=$1,updated_at=now() FROM candidate c WHERE j.id=c.id RETURNING j.*`, [lease]);
    if (!job) return false;
    const rows: ImportRow[] = job.rows;
    const row = rows.find(item => !item.status && (!item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now()));
    let delay = 0;
    if (row) {
      row.attempts = (row.attempts ?? 0) + 1;
      try {
        const account = await this.account(job.company_id);
        const [existing] = await this.db.query('SELECT id FROM mekano_documents WHERE company_id=$1 AND cufe=$2', [job.company_id, row.cufe]);
        if (existing) {
          await this.db.query('UPDATE mekano_documents SET deleted_at=NULL WHERE company_id=$1 AND id=$2 AND deleted_at IS NOT NULL', [job.company_id, existing.id]);
          row.documentId = existing.id; row.status = 'REUSED';
        }
        else {
          const permit = await this.limiter.take();
          if (!permit.allowed) { delay = permit.retryAfterMs; row.attempts -= 1; }
          else {
            let data: Awaited<ReturnType<NextPymeApiClient['getPurchaseInvoiceDataByCufe']>>;
            try { data = await this.api.getPurchaseInvoiceDataByCufe(row.cufe, account.next_pyme_token); }
            catch (error) {
              if (error instanceof NextPymeXmlDownloadError && error.upstreamStatus === 429) await this.limiter.coolDown(Math.max(60000, error.retryAfterMs));
              throw error;
            } finally { await this.limiter.release(permit.leaseId!); }
            const id = randomUUID(), detail = mapNextPymeJsonToPurchaseDownload(data, id, row.cufe);
            if (detail.cufe.toLowerCase() !== row.cufe || !nit(account.nit) || ![detail.buyer.documentNumber, detail.issuer.documentNumber].some(value => nit(value) === nit(account.nit))) throw new ForbiddenException('La factura consultada no pertenece a esta empresa.');
            await this.db.transaction(async manager => {
              await manager.query("SELECT pg_advisory_xact_lock(hashtext('mekano:' || $1))", [job.company_id]);
              // Recheck access after the external request; no other product's quota or tables are touched.
              await this.account(job.company_id);
              const [saved] = await manager.query(`INSERT INTO mekano_documents(id,company_id,cufe,invoice_number,supplier_name,supplier_nit,issue_date,total,detail)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT(company_id,cufe) DO UPDATE SET deleted_at=NULL RETURNING id`,
                [id, job.company_id, row.cufe, detail.invoiceNumber, detail.issuer.name, detail.issuer.documentNumber, detail.issueDate, detail.total, JSON.stringify(detail)]);
              row.documentId = saved.id; row.status = saved.id === id ? 'IMPORTED' : 'REUSED';
            });
          }
        }
        if (row.status) { delete row.error; delete row.nextAttemptAt; }
      } catch (error) {
        const provider = error instanceof NextPymeXmlDownloadError ? error : null;
        const retryable = provider?.retryable ?? !(error instanceof BadRequestException || error instanceof ForbiddenException);
        if (retryable && (row.attempts ?? 0) < 4) {
          row.attempts = Math.max(1, row.attempts ?? 0);
          row.nextAttemptAt = new Date(Date.now() + Math.max(5000 * 3 ** (row.attempts - 1), provider?.retryAfterMs ?? 0)).toISOString();
          row.error = 'Consulta pendiente de reintento automático.';
        } else {
          row.status = 'ERROR';
          row.error = error instanceof ForbiddenException || error instanceof BadRequestException ? error.message : 'No se pudo consultar este CUFE. Revisa el documento y reintenta la carga.';
        }
      }
    }
    const pending = rows.filter(item => !item.status);
    if (!delay && pending.length && !pending.some(item => !item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now())) delay = Math.max(100, Math.min(...pending.map(item => Date.parse(item.nextAttemptAt!))) - Date.now());
    await this.db.query(`UPDATE mekano_import_jobs SET rows=$3::jsonb,status=$4,next_run_at=now()+($5::int * interval '1 millisecond'),updated_at=now()
      WHERE id=$1 AND lease_id=$2`, [job.id, lease, JSON.stringify(rows), pending.length ? 'PENDING' : 'DONE', Math.min(2147483647, Math.ceil(delay))]);
    return true;
  }
}
