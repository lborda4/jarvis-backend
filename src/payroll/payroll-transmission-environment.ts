import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { collectRecords } from '../integration/jarvis/nextpyme/nextpyme-record-scan.helper';

export interface PayrollTransmission {
  request?: Record<string, unknown> | null;
  response?: unknown;
}

/** Establish the actual payroll environment; billing settings and QR URLs alone are insufficient. */
export function payrollTransmissionEnvironment(transmission: PayrollTransmission): 1 | 2 | null {
  const saved = transmission.request?.jarvisPayrollEnvironment;
  const environments = new Set<number>();
  if (saved === 1 || saved === 2) environments.add(saved);
  for (const record of collectRecords(transmission.response, { parseJsonStrings: true })) {
    const encoded = record.payrollxml;
    if (typeof encoded !== 'string' || !encoded || encoded.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/=\r\n]+$/.test(encoded)) continue;
    try {
      const xml = Buffer.from(encoded, 'base64').toString('utf8');
      if (XMLValidator.validate(xml) !== true) continue;
      const parsed = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, processEntities: false }).parse(xml);
      const payroll = parsed.NominaIndividual ?? parsed.NominaIndividualDeAjuste;
      const environment = Number(payroll?.InformacionGeneral?.['@_Ambiente']);
      if (environment === 1 || environment === 2) environments.add(environment);
    } catch { /* Unverifiable history must never unlock a production transmission. */ }
  }
  return environments.size === 1 ? [...environments][0] as 1 | 2 : null;
}

export function payrollHasOnlyTestSubmissions(transmissions: PayrollTransmission[]): boolean {
  let submissions = 0;
  for (const transmission of transmissions) {
    if (payrollTransmissionEnvironment(transmission) === 1) return false;
    const operation = transmission.request?.operation;
    if (operation === 'PREPARE' || operation === 'STATUS' || operation === 'PREPARE_PRODUCTION') continue;
    if (![9, 10].includes(Number(transmission.request?.type_document_id)) || payrollTransmissionEnvironment(transmission) !== 2) return false;
    submissions++;
  }
  return submissions > 0;
}
