import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { withPostgresAdvisoryLock } from '../../common/helpers/postgres-advisory-lock.helper';
import { IntegrationProvider } from '../enums/integration-provider.enum';
import { IntegrationsRepository } from '../repositories/integrations.repository';
import { SiigoCreditNoteNumberingService } from '../siigo/siigo-credit-note-numbering.service';
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
import { JarvisInvoiceHistoryService } from './jarvis-invoice-history.service';
import { JarvisSetupService } from './jarvis-setup.service';

export interface JarvisDraftNumbering {
  prefix: string;
  number: number;
  formNumber: string | null;
  toNumber?: number;
  status: 'RESERVED' | 'SENDING' | 'SENT' | 'UNCERTAIN';
}

@Injectable()
export class JarvisDraftNumberingService {
  constructor(private readonly source: DataSource, private readonly setup: JarvisSetupService,
    private readonly history: JarvisInvoiceHistoryService, private readonly integrations: IntegrationsRepository,
    private readonly siigo: SiigoCreditNoteNumberingService) {}

  private map(row: any): JarvisDraftNumbering {
    return { prefix: row.prefix, number: Number(row.number), formNumber: row.form_number,
      ...(row.to_number != null ? { toNumber: Number(row.to_number) } : {}), status: row.status };
  }

  async lastReserved(companyId: string, kind: JarvisResolutionKind, prefix: string): Promise<number> {
    const [row] = await this.source.query(`SELECT COALESCE(MAX(number),0)::text AS number
      FROM jarvis_document_number_reservations WHERE company_id=$1 AND document_kind=$2 AND prefix=$3`, [companyId, kind, prefix]);
    return Number(row?.number ?? 0);
  }

  /** Reading a draft must never allocate a number or advance a resolution. */
  async find(companyId: string, kind: JarvisResolutionKind, draftId: string): Promise<JarvisDraftNumbering | undefined> {
    const [existing] = await this.source.query(`SELECT * FROM jarvis_document_number_reservations
      WHERE draft_id=$1 AND company_id=$2 AND document_kind=$3`, [draftId, companyId, kind]);
    return existing ? this.map(existing) : undefined;
  }

  async reserve(companyId: string, kind: JarvisResolutionKind, draftId: string): Promise<JarvisDraftNumbering> {
    return withPostgresAdvisoryLock(this.source, `jarvis-resolution:${companyId}:${kind}`, async () => {
      const [existing] = await this.source.query('SELECT * FROM jarvis_document_number_reservations WHERE draft_id=$1', [draftId]);
      if (existing) {
        if (existing.company_id !== companyId || existing.document_kind !== kind) throw new NotFoundException('Borrador no encontrado.');
        return this.map(existing);
      }
      const [draft] = await this.source.query('SELECT id FROM jarvis_invoice_drafts WHERE id=$1 AND company_id=$2 AND document_kind=$3', [draftId, companyId, kind]);
      if (!draft) throw new NotFoundException('Borrador no encontrado.');
      const jarvis = await this.integrations.findByCompanyAndProvider(companyId, IntegrationProvider.JARVIS);
      const useSiigo = !jarvis && kind === JarvisResolutionKind.CREDIT_NOTE;
      const allocated = useSiigo ? await this.siigo.allocateNumber(companyId) : await this.setup.allocateResolutionNumber(companyId, kind);
      const last = Math.max(await this.history.lastIssuedNumber(companyId, kind, allocated.prefix), await this.lastReserved(companyId, kind, allocated.prefix));
      const number = Math.max(allocated.number, last + 1);
      if (!Number.isSafeInteger(number) || !Number.isSafeInteger(number + 1) || number < 1 ||
        ('toNumber' in allocated && number > allocated.toNumber)) throw new BadRequestException('Se agotó el rango de numeración de la resolución configurada.');
      const [saved] = await this.source.query(`INSERT INTO jarvis_document_number_reservations
        (draft_id,company_id,document_kind,prefix,number,form_number,to_number) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [draftId, companyId, kind, allocated.prefix, number, allocated.formNumber, 'toNumber' in allocated ? allocated.toNumber : null]);
      // Keep the reservation even if advancing the counter fails. Its unique number remains unavailable.
      if (useSiigo) await this.siigo.commitNumber(companyId, number);
      else await this.setup.commitResolutionNumber(companyId, kind, number, allocated.prefix);
      return this.map(saved);
    });
  }

  /** Called under the same resolution lock as ordinary issuance. Older reserved numbers stay valid. */
  async claim(companyId: string, kind: JarvisResolutionKind, draftId: string): Promise<JarvisDraftNumbering> {
    const [reserved] = await this.source.query(`SELECT reserved.* FROM jarvis_document_number_reservations reserved
      JOIN jarvis_invoice_drafts draft ON draft.id=reserved.draft_id AND draft.company_id=reserved.company_id AND draft.document_kind=reserved.document_kind
      WHERE reserved.draft_id=$1 AND reserved.company_id=$2 AND reserved.document_kind=$3`, [draftId, companyId, kind]);
    if (!reserved) throw new BadRequestException('Guarda el borrador para reservar su consecutivo antes de enviarlo.');
    const [used] = await this.source.query(`SELECT id FROM jarvis_sales_invoices
      WHERE company_id=$1 AND document_kind=$2 AND prefix=$3 AND (number=$4 OR number=CONCAT($3,$4)) LIMIT 1`,
      [companyId, kind, reserved.prefix, String(reserved.number)]);
    if (used || reserved.status !== 'RESERVED') throw new ConflictException('Este consecutivo ya fue enviado o tiene un envío por confirmar. Revisa el historial antes de continuar.');
    // TypeORM returns [rows, affectedCount] for PostgreSQL UPDATE queries.
    const [claimedRows] = await this.source.query(`UPDATE jarvis_document_number_reservations SET status='SENDING'
      WHERE draft_id=$1 AND company_id=$2 AND document_kind=$3 AND status='RESERVED' RETURNING *`, [draftId, companyId, kind]);
    const [claimed] = claimedRows;
    if (!claimed) throw new ConflictException('El borrador ya tiene un envío en curso.');
    return this.map(claimed);
  }

  async complete(companyId: string, kind: JarvisResolutionKind, draftId: string, historyId?: string): Promise<void> {
    await this.source.query(`UPDATE jarvis_document_number_reservations SET status='SENT', history_id=COALESCE($4::uuid,history_id)
      WHERE draft_id=$1 AND company_id=$2 AND document_kind=$3 AND status IN ('SENDING','SENT')`, [draftId, companyId, kind, historyId ?? null]);
  }

  async fail(companyId: string, kind: JarvisResolutionKind, draftId: string, attempted: boolean): Promise<void> {
    await this.source.query(`UPDATE jarvis_document_number_reservations SET status=$4
      WHERE draft_id=$1 AND company_id=$2 AND document_kind=$3 AND status='SENDING'`, [draftId, companyId, kind, attempted ? 'UNCERTAIN' : 'RESERVED']);
  }
}
