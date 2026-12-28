import { BadRequestException } from '@nestjs/common';
interface Concept { code: string; kind: string; active?: boolean }
const additionalAccruedConcepts = [
  ...[
  {
    "code": "salary_viatics",
    "name": "Viáticos salariales",
    "category": "Otros ingresos",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "non_salary_viatics",
    "name": "Viáticos no salariales",
    "category": "Otros ingresos",
    "kind": "accrued",
    "active": true,
    "salaried": false,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "vacation",
    "name": "Vacaciones disfrutadas",
    "category": "Vacaciones",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "vacation_paid",
    "name": "Vacaciones compensadas",
    "category": "Vacaciones",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "service_bonus",
    "name": "Prima de servicios",
    "category": "Liquidación",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "severance",
    "name": "Cesantías",
    "category": "Liquidación",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "severance_interest",
    "name": "Intereses sobre cesantías",
    "category": "Liquidación",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "parental_leave",
    "name": "Licencia de maternidad o paternidad",
    "category": "Licencias",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "paid_leave",
    "name": "Licencia remunerada",
    "category": "Licencias",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "unpaid_leave",
    "name": "Licencia no remunerada",
    "category": "Licencias",
    "kind": "accrued",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  }
],
  ...[
  {
    "code": "ordinary_compensation",
    "name": "Compensación ordinaria",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "extraordinary_compensation",
    "name": "Compensación extraordinaria",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "epctv_bonuses",
    "name": "Bonificación EPCTV",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "commissions",
    "name": "Comisiones",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "third_party_payments",
    "name": "Pagos a terceros",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "advances",
    "name": "Anticipos devengados",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "endowment",
    "name": "Dotación",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "sustenance_support",
    "name": "Apoyo de sostenimiento",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "telecommuting",
    "name": "Teletrabajo",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "retirement_bonus",
    "name": "Bonificación por retiro",
    "kind": "accrued",
    "category": "Liquidación",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "compensation",
    "name": "Indemnización",
    "kind": "accrued",
    "category": "Liquidación",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  },
  {
    "code": "refund",
    "name": "Reintegro",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "salaried": true,
    "factor": "",
    "percentage": "",
    "base": "manual"
  }
],
  {
    "code": "salary_assistance",
    "name": "Auxilio salarial",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "factor": "",
    "percentage": "",
    "base": "manual",
    "salaried": true
  },
  {
    "code": "non_salary_assistance",
    "name": "Auxilio no salarial",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "factor": "",
    "percentage": "",
    "base": "manual",
    "salaried": false
  },
  {
    "code": "legal_strike",
    "name": "Huelga legal",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "factor": "",
    "percentage": "",
    "base": "manual",
    "salaried": false
  },
  {
    "code": "other_concepts",
    "name": "Otros conceptos devengados",
    "kind": "accrued",
    "category": "Otros ingresos",
    "active": true,
    "factor": "",
    "percentage": "",
    "base": "manual",
    "salaried": true
  }
];
const additionalDeductions = [
  ...[{"code":"third_party_payment_deduction","name":"Pagos a terceros deducidos","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"advance","name":"Anticipo","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"other_deduction","name":"Otras deducciones","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"voluntary","name":"Pensión voluntaria","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"withholding","name":"Retención en la fuente","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"afc","name":"Ahorro para el Fomento de la Construcción (AFC)","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"cooperative","name":"Cooperativa","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"garnishment","name":"Embargo fiscal","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"supplementary_plan","name":"Plan complementario de salud","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"education","name":"Deducción por educación","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"refund_deduction","name":"Reintegro deducido","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true},{"code":"debt","name":"Deuda","category":"Deducciones","kind":"deduction","factor":"","percentage":"","base":"manual","salaried":false,"active":true}],
  { code: 'labor_union', name: 'Aporte sindical', category: 'Deducciones', kind: 'deduction', factor: '', percentage: '', base: 'manual', salaried: false, active: true },
  { code: 'sanctions', name: 'Sanciones disciplinarias', category: 'Deducciones', kind: 'deduction', factor: '', percentage: '', base: 'manual', salaried: false, active: true },
];
export function withPayrollAdditionalDeductions<T extends { concepts?: Concept[] }>(parameters: T) {
  const concepts = parameters.concepts ?? [];
  return { ...parameters, concepts: [...concepts, ...[...additionalDeductions, ...additionalAccruedConcepts].filter(item => !concepts.some(current => current.code === item.code)).map(item => ({ ...item }))] };
}
export function extendPayrollNoveltyConcepts<T extends { concepts: Concept[] }>(snapshot: T, configured: { concepts?: Concept[] } | undefined, lines: { concept: string; kind: string }[]): T {
  const concepts = [...(snapshot.concepts ?? [])];
  for (const line of lines) {
    if (concepts.some(concept => concept.code === line.concept && concept.kind === line.kind)) continue;
    const added = withPayrollAdditionalDeductions(configured ?? {}).concepts.find(concept => concept.code === line.concept && concept.kind === line.kind && concept.active !== false);
    if (!added) throw new BadRequestException('El concepto no pertenece a la configuración activa de nómina.');
    concepts.push({ ...added });
  }
  return { ...snapshot, concepts };
}
