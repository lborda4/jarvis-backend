import { payrollIssuerErrors, type PayrollIssuerConfiguration } from './payroll-issuer';
const issuer: PayrollIssuerConfiguration = { identificationNumber: '900123456' };
it('acepta el NIT base sin requerir configuración adicional de nómina en NextPyme', () => {
  expect(payrollIssuerErrors('900.123.456-7', issuer)).toEqual([]);
});
it('rechaza un NIT remoto con DV o el token de otra empresa', () => {
  expect(payrollIssuerErrors('900123456', { ...issuer, identificationNumber: '900123456-7' }).join()).toContain('NIE033');
  expect(payrollIssuerErrors('900123456', { ...issuer, identificationNumber: '999999999' }).join()).toContain('NIT diferente');
});
it('sigue validando que la empresa tenga un NIT válido', () => {
  expect(payrollIssuerErrors('no-nit', issuer)).toContain(
    'Completa el NIT de la empresa antes de enviar la nómina.',
  );
});
