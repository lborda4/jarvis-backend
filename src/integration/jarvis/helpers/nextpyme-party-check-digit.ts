import { normalizeJarvisDocumentType } from './jarvis-document-number.helper';

/** Only Colombian NITs use the DIAN dv field, including a valid zero. */
export function nextPymePartyCheckDigit(documentType: string, checkDigit?: string | null): { dv?: number } {
  const digit = String(checkDigit ?? '').trim();
  return normalizeJarvisDocumentType(documentType) === 'NIT' && /^[0-9]$/.test(digit)
    ? { dv: Number(digit) }
    : {};
}
