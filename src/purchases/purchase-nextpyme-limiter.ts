import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';

// Start at most 200 requests per rolling minute, and never overlap requests.
export const PURCHASE_REQUEST_INTERVAL_MS = 300;

export class PurchaseNextpymeLimiter {
  constructor(private readonly db: DataSource) {}

  async take(): Promise<{ allowed: boolean; retryAfterMs: number; leaseId: string | null }> {
    const [slot] = await this.db.query(`WITH acquired AS (
      UPDATE purchase_download_request_limits
      SET next_request_at=clock_timestamp()+($1::int * interval '1 millisecond'),
        lease_id=$2::uuid,lease_expires_at=clock_timestamp()+interval '60 seconds'
      WHERE id='nextpyme-cufe' AND next_request_at<=clock_timestamp()
        AND (lease_id IS NULL OR lease_expires_at<=clock_timestamp()) RETURNING lease_id
    ) SELECT EXISTS(SELECT 1 FROM acquired) AS allowed,
      (SELECT lease_id FROM acquired) AS "leaseId",
      GREATEST(1, ceil(extract(epoch FROM (next_request_at-clock_timestamp()))*1000),
        CASE WHEN lease_id IS NOT NULL AND lease_expires_at>clock_timestamp()
          THEN LEAST(1000,ceil(extract(epoch FROM (lease_expires_at-clock_timestamp()))*1000)) ELSE 0 END)::int AS "retryAfterMs"
      FROM purchase_download_request_limits WHERE id='nextpyme-cufe'`, [PURCHASE_REQUEST_INTERVAL_MS, randomUUID()]);
    if (!slot || (slot.allowed && !slot.leaseId)) throw new ServiceUnavailableException('No está disponible el control de consultas de Tu token.');
    return slot;
  }

  async release(leaseId: string): Promise<void> {
    await this.db.query(`UPDATE purchase_download_request_limits SET lease_id=NULL,lease_expires_at=NULL
      WHERE id='nextpyme-cufe' AND lease_id=$1::uuid`, [leaseId]);
  }

  async coolDown(delayMs: number): Promise<void> {
    await this.db.query(`UPDATE purchase_download_request_limits
      SET next_request_at=GREATEST(next_request_at,clock_timestamp()+($1::int * interval '1 millisecond'))
      WHERE id='nextpyme-cufe'`, [Math.min(2147483647, Math.max(60000, Math.ceil(delayMs)))]);
  }
}
