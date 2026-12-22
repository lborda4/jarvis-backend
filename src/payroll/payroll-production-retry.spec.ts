import { PayrollService } from './payroll.service';
import { payrollHasOnlyTestSubmissions, payrollTransmissionEnvironment } from './payroll-transmission-environment';

const xml = (environment: number) => Buffer.from(`<NominaIndividual><InformacionGeneral Ambiente="${environment}"/></NominaIndividual>`).toString('base64');
const testAttempt = { request: { type_document_id: 9, prefix: 'NI', consecutive: 2 }, response: { payrollxml: xml(2) } };

describe('ambiente comprobado de los intentos de nómina', () => {
  it('lee el ambiente del XML generado, no el ambiente de facturación ni una URL de QR', () => {
    expect(payrollTransmissionEnvironment(testAttempt)).toBe(2);
    expect(payrollTransmissionEnvironment({ response: { QRStr: 'https://catalogo-vpfe-hab.dian.gov.co/', environment: 2 } })).toBeNull();
    expect(payrollTransmissionEnvironment({ response: { payrollxml: 'invalid' } })).toBeNull();
    expect(payrollTransmissionEnvironment({ request: { jarvisPayrollEnvironment: 1 }, response: { payrollxml: xml(2) } })).toBeNull();
  });
  it('exige que cada intento de envío sea de pruebas y conserva las consultas de estado', () => {
    expect(payrollHasOnlyTestSubmissions([testAttempt, { request: { operation: 'STATUS' }, response: {} }])).toBe(true);
    expect(payrollHasOnlyTestSubmissions([])).toBe(false);
    expect(payrollHasOnlyTestSubmissions([testAttempt, { request: { type_document_id: 9 }, response: {} }])).toBe(false);
    expect(payrollHasOnlyTestSubmissions([testAttempt, { request: { type_document_id: 9, jarvisPayrollEnvironment: 1 } }])).toBe(false);
    expect(payrollHasOnlyTestSubmissions([{ request: { operation: 'STATUS' } }])).toBe(false);
  });
});

function fixture({ status = 'UNCERTAIN', environment = 1 as number | undefined, transmissions = [testAttempt] as unknown[], originalId = null as string | null, adjustment = false } = {}) {
  const document = { id: 'document', status, original_id: originalId, number: 2, prefix: 'NI', cune: 'test-cune', state: { period: '2026-10' } };
  const query = jest.fn(async (sql: string) => {
    if (sql.startsWith('SELECT nit')) return [{ nit: '900123456' }];
    if (sql.startsWith('SELECT * FROM jarvis_payroll_documents')) return [document];
    if (sql.startsWith('SELECT request,response')) return transmissions;
    if (sql.startsWith('SELECT id FROM jarvis_payroll_documents')) return adjustment ? [{ id: 'adjustment' }] : [];
    if (sql.startsWith('SELECT id,request,response')) return [];
    return [];
  });
  const api = { getPayrollIssuerConfiguration: jest.fn(async () => ({ identificationNumber: '900123456', payrollEnvironment: environment })), payrollRequest: jest.fn() };
  const service = new PayrollService({ query, transaction: async (fn: any) => fn({ query }) } as any,
    { requireCompanyToken: async () => 'company-token' } as any, api as any, {} as any);
  return { service, query, api };
}

describe('preparar una nómina de pruebas para producción', () => {
  it('archiva los intentos y conserva los importes, sin transmitir ni reducir los consecutivos', async () => {
    const { service, query, api } = fixture();
    await service.prepareProduction('company', 'actor', 'document');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['payroll:company']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('supersededByProduction'), ['company', 'document', expect.any(String)]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("status='DRAFT',number=NULL,prefix=NULL,cune=NULL,sent_at=NULL"), ['company', 'document']);
    const event = query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO jarvis_payroll_transmissions')) as unknown as [string, unknown[]];
    expect(JSON.parse(event[1][3] as string)).toMatchObject({ operation: 'PREPARE_PRODUCTION', previousNumber: 2, previousCune: 'test-cune' });
    expect(api.payrollRequest).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => /DELETE|UPDATE jarvis_payroll_settings/.test(sql))).toBe(false);
  });
  it.each(['ACCEPTED', 'PROCESSING', 'DRAFT'])('no desbloquea un documento %s', async status => {
    const { service, query } = fixture({ status });
    await expect(service.prepareProduction('company', 'actor', 'document')).rejects.toThrow('Solo se puede');
    expect(query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false);
  });
  it.each([2, undefined])('no confunde producción de facturación con producción de nómina (%s)', async environment => {
    const { service, query } = fixture({ environment });
    if (environment === undefined) (service as any).api.getPayrollIssuerConfiguration.mockResolvedValue({ identificationNumber: '900123456' });
    await expect(service.prepareProduction('company', 'actor', 'document')).rejects.toThrow('no confirma producción');
    expect(query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false);
  });
  it.each([[], [{ request: { type_document_id: 9 }, response: { payrollxml: xml(1) } }], [testAttempt, { request: { type_document_id: 9 } }]])('mantiene el bloqueo con historial incompleto o de producción', async (...args) => {
    const { service, query } = fixture({ transmissions: args });
    await expect(service.prepareProduction('company', 'actor', 'document')).rejects.toThrow('No se pudo comprobar');
    expect(query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false);
  });
  it('permite continuar con historial no verificable solo con override explícito y lo audita', async () => {
    const { service, query, api } = fixture({ transmissions: [testAttempt, { request: { type_document_id: 9 }, response: {} }] });
    await service.prepareProduction('company', 'actor', 'document', true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("status='DRAFT',number=NULL,prefix=NULL,cune=NULL,sent_at=NULL"), ['company', 'document']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO jarvis_payroll_audit'), [
      expect.any(String), 'company', 'actor', 'PAYROLL_PREPARED_PRODUCTION_OVERRIDE', 'document',
    ]);
    expect(api.payrollRequest).not.toHaveBeenCalled();
  });
  it('no permite usar el override para preparar nóminas aceptadas o en procesamiento', async () => {
    for (const status of ['ACCEPTED', 'PROCESSING']) {
      const { service, query } = fixture({ status });
      await expect(service.prepareProduction('company', 'actor', 'document', true)).rejects.toThrow('Solo se puede');
      expect(query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false);
    }
  });
  it('conserva el bloqueo si hay notas de ajuste relacionadas', async () => {
    const { service } = fixture({ adjustment: true });
    await expect(service.prepareProduction('company', 'actor', 'document')).rejects.toThrow('notas de ajuste');
  });
  it('conserva el bloqueo por notas de ajuste incluso con override', async () => {
    const { service } = fixture({ adjustment: true, transmissions: [testAttempt, { request: { type_document_id: 9 }, response: {} }] });
    await expect(service.prepareProduction('company', 'actor', 'document', true)).rejects.toThrow('notas de ajuste');
  });
});
