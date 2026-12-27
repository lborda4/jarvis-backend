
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

/** Classify only known rejection phrases; never return the provider's text. */
export function certificateRejectionReason(value: unknown): string {
  const root = record(value);
  if (root?.success !== false) return 'UNSPECIFIED';
  const text = [root.message, root.error].filter((item): item is string => typeof item === 'string').join(' ').slice(0, 2000);
  if (/unauthori[sz]ed|unauthenticated|no autorizado|sin autorizaci[oó]n/i.test(text) || /token/i.test(text) && /inv[aá]lid|expir|vencid|permiso|no v[aá]lid/i.test(text)) return 'AUTHORIZATION';
  if (/too many requests|rate limit|demasiadas solicitudes/i.test(text)) return 'RATE_LIMIT';
  const missing = /not found|does not exist|missing|no existe|no hay|no tiene|no se (?:ha |han )?encontr|no se encuentr/i.test(text);
  if (missing && /certificad|certificate/i.test(text)) return 'CERTIFICATE_NOT_FOUND';
  if (missing && /empresa|company|compa[nñ][ií]a/i.test(text)) return 'COMPANY_NOT_FOUND';
  return 'PROVIDER_REJECTED';
}

function describeEnvelope(value: unknown) {
  const root = record(value);
  if (!root) return { type: type(value) };
  const success = root.success;
  const certificates = root.certificates;
  const result = {
    type: 'object',
    successType: type(success),
    ...(success === false ? { rejectionReason: certificateRejectionReason(value) } : {}),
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
