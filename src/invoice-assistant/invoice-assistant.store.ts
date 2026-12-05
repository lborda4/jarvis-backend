import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import type { AssistantData, AssistantSession, AssistantStatus } from './assistant.types';
import { emptyIntent } from './assistant.types';

const fields = 'id,user_id AS "userId",company_id AS "companyId",revision,status,data,expires_at AS "expiresAt"';
@Injectable()
export class InvoiceAssistantStore {
  constructor(private readonly db: DataSource) {}
  async create(userId: string, companyId: string): Promise<AssistantSession> {
    const data: AssistantData = { intent: emptyIntent(), messages: [{ role: 'assistant', text: 'Hola. Dime a quién quieres facturar, los productos y las cantidades. Prepararé un resumen; no se emitirá hasta que confirmes con el botón.' }], questions: [], snapshot: null };
    const [row] = await this.db.query(`INSERT INTO invoice_assistant_sessions(id,user_id,company_id,data)
      VALUES($1,$2,$3,$4::jsonb) RETURNING ${fields}`, [randomUUID(), userId, companyId, JSON.stringify(data)]);
    return row;
  }
  async get(id: string, userId: string): Promise<AssistantSession> {
    // Only AI work can expire back to an editable state. Financial sends never unlock automatically.
    await this.db.query(`UPDATE invoice_assistant_sessions SET status=CASE WHEN data->'snapshot'='null'::jsonb THEN 'COLLECTING' ELSE 'READY' END,
      revision=revision+1,updated_at=now() WHERE id=$1 AND user_id=$2 AND status='THINKING' AND updated_at<now()-interval '2 minutes'`, [id, userId]);
    const [row] = await this.db.query(`SELECT ${fields} FROM invoice_assistant_sessions WHERE id=$1 AND user_id=$2 AND expires_at>now()`, [id, userId]);
    if (!row) throw new NotFoundException('La conversación no existe o expiró. Inicia una nueva.');
    return row;
  }
  async claim(session: AssistantSession, target: 'THINKING' | 'ISSUING'): Promise<AssistantSession | null> {
    const permitted = target === 'THINKING' ? ['COLLECTING', 'READY'] : ['READY'];
    const [row] = await this.db.query(`WITH changed AS (UPDATE invoice_assistant_sessions SET status=$4,revision=revision+1,updated_at=now()
      WHERE id=$1 AND user_id=$2 AND revision=$3 AND status=ANY($5::text[]) AND expires_at>now()
      RETURNING ${fields}) SELECT * FROM changed`, [session.id, session.userId, session.revision, target, permitted]);
    return row ?? null;
  }
  async save(session: AssistantSession, status: AssistantStatus, data: AssistantData): Promise<AssistantSession | null> {
    const [row] = await this.db.query(`WITH changed AS (UPDATE invoice_assistant_sessions SET status=$4,data=$5::jsonb,revision=revision+1,updated_at=now()
      WHERE id=$1 AND user_id=$2 AND revision=$3 AND status=$6 RETURNING ${fields}) SELECT * FROM changed`,
      [session.id, session.userId, session.revision, status, JSON.stringify(data), session.status]);
    return row ?? null;
  }
}
