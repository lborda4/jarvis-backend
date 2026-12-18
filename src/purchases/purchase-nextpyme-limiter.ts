import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';

// 610 ms leaves a small margin: at most 99 starts in any rolling minute.
export const PURCHASE_REQUEST_INTERVAL_MS = 610;

export class PurchaseNextpymeLimiter {
  constructor(private readonly db: DataSource) {}

  async take(): Promise<{ allowed: boolean; retryAfterMs: number }> {
    const [slot] = await this.db.query(`WITH acquired AS (
      UPDATE purchase_download_request_limits
      SET next_request_at=clock_timestamp()+($1::int * interval '1 millisecond')
      WHERE id='nextpyme-cufe' AND next_request_at<=clock_timestamp() RETURNING id
    ) SELECT EXISTS(SELECT 1 FROM acquired) AS allowed,
      GREATEST(1, ceil(extract(epoch FROM (next_request_at-clock_timestamp()))*1000))::int AS "retryAfterMs"
      FROM purchase_download_request_limits WHERE id='nextpyme-cufe'`, [PURCHASE_REQUEST_INTERVAL_MS]);
    if (!slot) throw new ServiceUnavailableException('No está disponible el control de consultas de Tu token.');
    return slot;
  }

  async coolDown(delayMs: number): Promise<void> {
    await this.db.query(`UPDATE purchase_download_request_limits
      SET next_request_at=GREATEST(next_request_at,clock_timestamp()+($1::int * interval '1 millisecond'))
      WHERE id='nextpyme-cufe'`, [Math.min(2147483647, Math.max(60000, Math.ceil(delayMs)))]);
  }
}
