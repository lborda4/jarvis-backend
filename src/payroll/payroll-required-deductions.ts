import { resolvePayrollLawDeductionId, type PayrollLawDeductionOption } from './payroll-law-deduction-options';
import { cents, type PayrollInput, type PayrollLine } from './payroll-domain'

export function payrollRequiredDeductionErrors(state: {
  lines: PayrollLine[]; epsTypeLawDeductionsId?: number; pensionTypeLawDeductionsId?: number;
}) {
  return (['eps', 'pension'] as const).flatMap(code => {
    const label = code === 'eps' ? 'EPS' : 'pensión'
    const lines = state.lines.filter(line => line.kind === 'deduction' && (line.mapping ?? line.concept) === code)
    if (!lines.length) return [`Completa el tipo de deducción de ley y el valor de ${label} en las novedades.`]
    const errors: string[] = []
    for (const line of lines) {
      const id = line.typeLawDeductionsId ?? (code === 'eps' ? state.epsTypeLawDeductionsId : state.pensionTypeLawDeductionsId)
      if (!Number.isSafeInteger(id) || id! < 1) errors.push(`Selecciona el tipo de deducción de ley de ${label}.`)
      try { cents(line.amount) } catch { errors.push(`Ingresa el valor de ${label}; puede ser cero si corresponde.`) }
    }
    return [...new Set(errors)]
  })
}

export function payrollDefaultLawDeductions(state: PayrollInput, rows: PayrollLawDeductionOption[] = []): PayrollInput {
  const valid = (id: number | undefined): id is number => Number.isSafeInteger(id) && id! > 0;
  const lines = state.lines.map(line => {
    const code = line.mapping ?? line.concept;
    if (line.kind !== 'deduction' || !['eps', 'pension', 'solidarity', 'subsistence'].includes(code)) return line;
    const legacy = code === 'eps' ? state.epsTypeLawDeductionsId : code === 'pension' ? state.pensionTypeLawDeductionsId : undefined;
    const id = valid(line.typeLawDeductionsId) ? line.typeLawDeductionsId : valid(legacy) ? legacy : resolvePayrollLawDeductionId(rows, code);
    if (!id) throw new Error('No se pudo identificar el tipo de deducción en el catálogo de NextPyme. Revisa la configuración de integración.');
    return { ...line, typeLawDeductionsId: id };
  });
  return { ...state, lines,
    epsTypeLawDeductionsId: lines.find(line => line.kind === 'deduction' && (line.mapping ?? line.concept) === 'eps')?.typeLawDeductionsId ?? state.epsTypeLawDeductionsId,
    pensionTypeLawDeductionsId: lines.find(line => line.kind === 'deduction' && (line.mapping ?? line.concept) === 'pension')?.typeLawDeductionsId ?? state.pensionTypeLawDeductionsId,
  };
}
