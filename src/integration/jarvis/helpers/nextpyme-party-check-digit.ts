import { normalizeJarvisDocumentType } from './jarvis-document-number.helper';

/** Only Colombian NITs use the DIAN dv field, including a valid zero. */
export function nextPymePartyCheckDigit(documentType: string, checkDigit?: string | null, defaultIfMissing?: 0): { dv?: number } {
  const digit = String(checkDigit ?? '').trim();
  // Support documents may supply an explicit fallback without changing the stored third party.
  if (!digit && defaultIfMissing === 0) return { dv: 0 };
  return normalizeJarvisDocumentType(documentType) === 'NIT' && /^[0-9]$/.test(digit)
    ? { dv: Number(digit) }
    : {};
}
