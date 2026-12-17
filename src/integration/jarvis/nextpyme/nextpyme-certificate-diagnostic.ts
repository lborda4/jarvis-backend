
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function type(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

function safeDate(value: unknown) {
  if (typeof value !== 'string') return { type: type(value) };
  const text = value.trim();
  // Only date-shaped values can leave the response. Unrecognized content is never logged.
  if (text.length <= 64 && /^\d{4}[-/]\d{2}[-/]\d{2}(?:[T ][0-9:. Z+/-]+)?$/.test(text)) return { type: 'string', value: text };
  return { type: 'string', length: text.length, format: 'unrecognized' };
}

function describeCertificate(value: unknown) {
  const item = record(value);
  if (!item) return { type: type(value) };
  const dates: Record<string, unknown> = {};
  for (const key of ['expiration_date', 'expirationDate', 'expires_at', 'valid_to', 'validTo', 'issue_date', 'start_date', 'end_date']) {
    if (Object.prototype.hasOwnProperty.call(item, key)) dates[key] = safeDate(item[key]);
  }
  return { type: 'object', dates };
}

function describeEnvelope(value: unknown) {
  const root = record(value);
  if (!root) return { type: type(value) };
  const success = root.success;
  const certificates = root.certificates;
  const result = {
    type: 'object',
    successType: type(success),
    success: typeof success === 'boolean' || success === 'true' || success === 'false' || success === 0 || success === 1 ? success : undefined,
    certificatesType: type(certificates),
    count: Array.isArray(certificates) ? certificates.length : undefined,
    sample: Array.isArray(certificates) ? certificates.slice(0, 3).map(describeCertificate) : record(certificates) ? describeCertificate(certificates) : undefined,
    directDates: describeCertificate(root),
  };
  return result;
}

/** Diagnostic allowlist. Never serialize raw responses: these can contain P12 passwords and binary files. */
export function certificateResponseDiagnostic(value: unknown) {
  const root = record(value);
  return { root: describeEnvelope(value),
    ...(root && Object.prototype.hasOwnProperty.call(root, 'data') ? { data: describeEnvelope(root.data) } : {}),
    ...(root && Object.prototype.hasOwnProperty.call(root, 'certificate') ? { certificate: describeCertificate(root.certificate) } : {}),
  };
}
