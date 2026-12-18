import { BadRequestException } from '@nestjs/common';
export function planCommissionValues(tier: unknown, percentage: unknown) {
  if (tier !== null && !['BASIC', 'PLUS', 'PRO', 'CUSTOM'].includes(tier as string)) throw new BadRequestException('Selecciona una comisión válida.');
  if (tier !== 'CUSTOM') {
    if (percentage != null) throw new BadRequestException('El porcentaje solo aplica a una comisión personalizada.');
    return { commissionClass: tier as 'BASIC' | 'PLUS' | 'PRO' | null, commissionPercentage: null };
  }
  if (typeof percentage !== 'number' || !Number.isFinite(percentage) || percentage < 0 || percentage > 100 || Math.abs(percentage * 100 - Math.round(percentage * 100)) > 0.000001)
    throw new BadRequestException('Indica una comisión entre 0 y 100 %, con máximo dos decimales.');
  return { commissionClass: 'CUSTOM' as const, commissionPercentage: percentage.toFixed(2) };
}
