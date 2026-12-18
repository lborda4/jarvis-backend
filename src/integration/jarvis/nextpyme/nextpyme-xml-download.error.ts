import { BadGatewayException } from '@nestjs/common';

export class NextPymeXmlDownloadError extends BadGatewayException {
  constructor(message: string, public readonly upstreamStatus?: number, public readonly retryAfterMs = 0) {
    super(message);
  }

  get retryable(): boolean {
    return this.upstreamStatus === undefined || this.upstreamStatus === 402 || this.upstreamStatus === 404 ||
      this.upstreamStatus === 408 || this.upstreamStatus === 429 || this.upstreamStatus >= 500;
  }
}

export function nextpymeRetryAfterMs(value: unknown, now = Date.now()): number {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(2147483647, Math.ceil(seconds * 1000));
  const date = Date.parse(String(value));
  return Number.isFinite(date) ? Math.min(2147483647, Math.max(0, date - now)) : 0;
}
