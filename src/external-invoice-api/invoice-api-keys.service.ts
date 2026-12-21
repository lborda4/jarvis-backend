import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { InvoiceApiError } from './invoice-api.error';
import { parseCreateInvoiceApiKey } from './invoice-api.dto';

export type InvoiceApiPrincipal = {
  keyId: string;
  companyId: string;
  nit: string;
  credential: string | null;
};
const metadata = `id,name,key_prefix AS "keyPrefix",scope,requests_per_minute AS "requestsPerMinute",
  daily_limit AS "dailyLimit",expires_at AS "expiresAt",revoked_at AS "revokedAt",last_used_at AS "lastUsedAt",created_at AS "createdAt"`;

@Injectable()
export class InvoiceApiKeysService {
  constructor(private readonly db: DataSource) {}

  async create(companyId: string, userId: string, rawInput: unknown) {
    const input = parseCreateInvoiceApiKey(rawInput);
    const expires = input.expiresAt
      ? new Date(input.expiresAt)
      : new Date(Date.now() + 90 * 86400000);
    if (
      !Number.isFinite(expires.getTime()) ||
      expires.getTime() <= Date.now() ||
      expires.getTime() > Date.now() + 365 * 86400000
    ) {
      throw new BadRequestException(
        'El vencimiento debe estar en el futuro y dentro de un año.',
      );
    }
    const [company] = await this.db.query(
      "SELECT id FROM companies WHERE id=$1 AND is_demo=false AND NULLIF(trim(next_pyme_token),'') IS NOT NULL",
      [companyId],
    );
    if (!company)
      throw new BadRequestException(
        'La empresa debe ser real y tener configurado el servicio de consulta de facturas.',
      );
    const apiKey = 'jrv_live_' + randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(apiKey).digest('hex');
    const [key] = await this.db.query(
      `INSERT INTO external_invoice_api_keys
      (id,company_id,name,key_hash,key_prefix,requests_per_minute,daily_limit,expires_at,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${metadata}`,
      [
        randomUUID(),
        companyId,
        input.name.trim(),
        hash,
        apiKey.slice(0, 18),
        input.requestsPerMinute ?? 30,
        input.dailyLimit ?? 1000,
        expires,
        userId,
      ],
    );
    return { ...key, apiKey };
  }

  list(companyId: string) {
    return this.db.query(
      `SELECT ${metadata} FROM external_invoice_api_keys WHERE company_id=$1 ORDER BY created_at DESC`,
      [companyId],
    );
  }

  async revoke(companyId: string, keyId: string) {
    const [key] = await this.db.query(
      `UPDATE external_invoice_api_keys SET revoked_at=COALESCE(revoked_at,now()) WHERE company_id=$1 AND id=$2 RETURNING id`,
      [companyId, keyId],
    );
    if (!key)
      throw new NotFoundException('No se encontró la clave de esta empresa.');
    return { id: key.id, revoked: true };
  }

  async authenticate(apiKey: unknown): Promise<InvoiceApiPrincipal> {
    const denied = () =>
      new InvoiceApiError(
        401,
        'INVALID_API_KEY',
        'La API key es inválida, está vencida o fue revocada.',
      );
    if (
      typeof apiKey !== 'string' ||
      !/^jrv_live_[A-Za-z0-9_-]{43}$/.test(apiKey)
    )
      throw denied();
    const hash = createHash('sha256').update(apiKey).digest('hex');
    // One atomic update enforces pacing and daily usage across all server instances.
    const [key] = await this.db.query(
      `UPDATE external_invoice_api_keys k SET
      next_request_at=now()+(60000.0/k.requests_per_minute)*interval '1 millisecond',
      daily_requests=CASE WHEN k.daily_reset_at<=now() THEN 1 ELSE k.daily_requests+1 END,
      daily_reset_at=CASE WHEN k.daily_reset_at<=now() THEN (date_trunc('day',now() AT TIME ZONE 'UTC')+interval '1 day') AT TIME ZONE 'UTC' ELSE k.daily_reset_at END,
      last_used_at=now()
      FROM companies c WHERE k.key_hash=$1 AND k.company_id=c.id AND c.is_demo=false
        AND k.scope='invoices:read' AND k.revoked_at IS NULL AND k.expires_at>now()
        AND k.next_request_at<=now() AND (k.daily_reset_at<=now() OR k.daily_requests<k.daily_limit)
      RETURNING k.id AS "keyId",c.id AS "companyId",c.nit,c.next_pyme_token AS credential`,
      [hash],
    );
    if (key) return key;
    const [limited] = await this.db.query(
      `SELECT GREATEST(1,ceil(extract(epoch FROM (
      GREATEST(k.next_request_at, CASE WHEN k.daily_requests>=k.daily_limit AND k.daily_reset_at>now() THEN k.daily_reset_at ELSE now() END)-now()))))::int AS "retryAfter"
      FROM external_invoice_api_keys k JOIN companies c ON c.id=k.company_id
      WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND k.expires_at>now() AND k.scope='invoices:read' AND c.is_demo=false`,
      [hash],
    );
    if (limited)
      throw new InvoiceApiError(
        429,
        'RATE_LIMITED',
        'Se alcanzó el límite de consultas de esta clave.',
        limited.retryAfter,
      );
    throw denied();
  }
}
