export interface PayrollIssuerConfiguration {
  identificationNumber: string | null;
  payrollEnvironment?: 1 | 2;
}

export function payrollIssuerErrors(localNit: string | null | undefined, issuer: PayrollIssuerConfiguration): string[] {
  const errors: string[] = [];
  const nit = localNit?.replace(/[.\s]/g, '').replace(/-\d$/, '');
  if (!nit || !/^\d+$/.test(nit)) errors.push('Completa el NIT de la empresa antes de enviar la nómina.');
  if (!issuer.identificationNumber || !/^\d+$/.test(issuer.identificationNumber))
    errors.push('Revisa el NIT del empleador en NextPyme: debe contener solo números, sin guiones ni dígito de verificación (NIE033).');
  else if (nit && nit !== issuer.identificationNumber)
    errors.push('El token de NextPyme corresponde a un NIT diferente al de esta empresa. Corrige la configuración del emisor antes de enviar la nómina (NIE033).');
  return errors;
}
