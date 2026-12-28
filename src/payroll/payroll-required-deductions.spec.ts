import { payrollDefaultLawDeductions, payrollRequiredDeductionErrors } from './payroll-required-deductions'
import type { PayrollInput, PayrollLine } from './payroll-domain'

const lines: PayrollLine[] = [
  { id: 'eps', concept: 'eps', kind: 'deduction', quantity: '1', amount: '0', typeLawDeductionsId: 31 },
  { id: 'pension', concept: 'pension', kind: 'deduction', quantity: '1', amount: '100', typeLawDeductionsId: 51 },
]
describe('EPS y pensión obligatorias para el envío', () => {
  it('exige ambos conceptos sin inventar deducciones', () => {
    const state = { lines: [] }
    expect(payrollRequiredDeductionErrors(state)).toHaveLength(2)
    expect(state.lines).toEqual([])
  })
  it('acepta un valor cero explícito con un código seleccionado', () => {
    expect(payrollRequiredDeductionErrors({ lines })).toEqual([])
  })
  it('exige el ID y un valor válido, sin confundir vacío con cero', () => {
    const errors = payrollRequiredDeductionErrors({ lines: lines.map(line => ({ ...line, amount: '', typeLawDeductionsId: undefined })) })
    expect(errors).toHaveLength(4)
  })
  it('admite los códigos históricos explícitos y conceptos con homologación', () => {
    expect(payrollRequiredDeductionErrors({ lines: lines.map(line => ({ ...line, concept: `internal_${line.concept}`, mapping: line.concept, typeLawDeductionsId: undefined })), epsTypeLawDeductionsId: 31, pensionTypeLawDeductionsId: 51 })).toEqual([])
  })
})

it('preserva los IDs configurados y ambos fondos sin cambiar valores', () => {
  const state = { lines: [...lines, { ...lines[0], id: 'fund', concept: 'solidarity', typeLawDeductionsId: 11 }, { ...lines[0], id: 'sub', concept: 'internal_sub', mapping: 'subsistence', typeLawDeductionsId: 12 }], epsTypeLawDeductionsId: 31, pensionTypeLawDeductionsId: 51 } as PayrollInput;
  const result = payrollDefaultLawDeductions(state);
  expect(result.lines.map(line => line.typeLawDeductionsId)).toEqual([31, 51, 11, 12]);
  expect(result.lines.map(line => line.amount)).toEqual(state.lines.map(line => line.amount));
  expect(state.lines[0].typeLawDeductionsId).toBe(31);
  expect(result).toMatchObject({ epsTypeLawDeductionsId: 31, pensionTypeLawDeductionsId: 51 });
  expect(payrollDefaultLawDeductions({ ...state, lines: [] }).lines).toEqual([]);
});

it('resuelve faltantes con el catálogo y mantiene subsistencia independiente', () => {
  const catalog = [{ id: 101, code: '4', name: 'Salud' }, { id: 202, code: '6', name: 'Pensión' }, { id: 303, code: '9', name: 'Solidaridad' }, { id: 404, code: '10', name: 'Subsistencia' }];
  const input = { lines: [...lines, { ...lines[0], id: 'f', concept: 'solidarity' }, { ...lines[0], id: 's', concept: 'subsistence' }].map(line => ({ ...line, typeLawDeductionsId: undefined })) } as PayrollInput;
  expect(payrollDefaultLawDeductions(input, catalog).lines.map(line => line.typeLawDeductionsId)).toEqual([101, 202, 303, 404]);
  expect(() => payrollDefaultLawDeductions(input, [])).toThrow('catálogo');
});
