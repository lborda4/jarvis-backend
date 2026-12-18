import { BadRequestException } from '@nestjs/common';
import type { Plan } from './entities/plan.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import type { CommissionClass } from '../advisor/advisor-sale.entity';
import { TOP_UP_CLASSES } from '../advisor/commission-catalog';
import { JARVIS_DOCUMENT_PRICES, JARVIS_PAYROLL_PRICES } from './jarvis-portfolio-prices';

export interface JarvisTopUp {
  commissionClass?: Exclude<CommissionClass, 'CUSTOM'>;
  code: string;
  name: string;
  kind: 'DOCUMENTS' | 'PAYROLL_EMPLOYEES';
  units: number;
  priceCop: number;
}

/** PORTAFOLIO INICIAL.xlsx, Recargas. Preserve the existing sales offerings and commission classes. */
const CATALOG: readonly JarvisTopUp[] = [
  ...JARVIS_DOCUMENT_PRICES.filter(([units]) => [10, 25, 50, 100, 250, 500].includes(units))
    .map(([units, priceCop]) => ({ code: `documents_${units}`, name: `Recarga ${units} documentos`, kind: 'DOCUMENTS' as const, units, priceCop })),
  ...JARVIS_PAYROLL_PRICES
    .map(([units, priceCop]) => ({ code: `payroll_${units}`, name: `Recarga ${units} ${units === 1 ? 'empleado' : 'empleados'}`, kind: 'PAYROLL_EMPLOYEES' as const, units, priceCop })),
];

export const listJarvisTopUps = (): JarvisTopUp[] => CATALOG.map(item => ({ ...item, ...(TOP_UP_CLASSES[item.code] ? { commissionClass: TOP_UP_CLASSES[item.code] } : {}) }));

export function isTopUpCompatible(plan: Plan, item: JarvisTopUp): boolean {
  if (plan.provider !== IntegrationProvider.JARVIS) return false;
  const terms = plan.commercialTerms;
  // Legacy Jarvis document plans have a quota but predate commercialTerms.
  // Do not infer payroll capacity or sell documents to unlimited plans.
  if (!terms) return item.kind === 'DOCUMENTS' && typeof plan.documentLimit === 'number' && plan.documentLimit > 0;
  return item.kind === 'DOCUMENTS'
    ? terms.modules.includes('BILLING') && plan.documentLimit !== null
    : terms.modules.includes('PAYROLL') && terms.employeeLimit !== null;
}

export function resolveJarvisTopUps(plan: Plan | null, codes: unknown): JarvisTopUp[] {
  if (codes === undefined) return [];
  if (!Array.isArray(codes) || codes.length > CATALOG.length || codes.some(code => typeof code !== 'string')) throw new BadRequestException('Selecciona recargas disponibles en el catálogo.');
  const selectedCodes = new Set<string>();
  return codes.map(code => {
    const item = CATALOG.find(item => item.code === code);
    if (!item || !plan || !isTopUpCompatible(plan, item)) throw new BadRequestException('La recarga seleccionada no corresponde al plan de esta empresa.');
    if (selectedCodes.has(item.code)) throw new BadRequestException('La misma recarga no puede repetirse en una operación.');
    selectedCodes.add(item.code);
    return { ...item, ...(TOP_UP_CLASSES[item.code] ? { commissionClass: TOP_UP_CLASSES[item.code] } : {}) };
  });
}
