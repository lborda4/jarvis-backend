import type { CreateJarvisInvoiceRequestDto } from '../dto/create-jarvis-invoice.dto';
import { JarvisResolutionKind } from '../enums/jarvis-resolution-kind.enum';
import { calculateJarvisRetention } from './jarvis-tax-calculation.helper';

type MonetaryRequest = Pick<CreateJarvisInvoiceRequestDto, 'items' | 'retentions' | 'discountAmount'>;
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Reproduce las bases y el redondeo usados al emitir; no consulta catálogos actuales. */
export function jarvisIssuedRetentions(request: MonetaryRequest | null | undefined, kind?: string) {
  const items = Array.isArray(request?.items) ? request.items : [];
  const lineBase = (item: MonetaryRequest['items'][number]) => round(Number(item.quantity) * Number(item.unitValue) - Math.max(0, Number(item.discount ?? 0)));
  const lineIva = (item: MonetaryRequest['items'][number]) => Math.max(0, Number(item.taxAmount ?? 0));
  const base = round(items.reduce((sum, item) => sum + lineBase(item), 0) - (kind === JarvisResolutionKind.DEBIT_NOTE ? 0 : Math.max(0, Number(request?.discountAmount ?? 0))));
  const iva = round(items.reduce((sum, item) => sum + lineIva(item), 0));
  const entries = [
    ...(request?.retentions ?? []).map(retention => ({ retention, base, iva })),
    ...items.filter(item => item.retention).map(item => ({ retention: item.retention!, base: lineBase(item), iva: lineIva(item) })),
  ];
  return entries.flatMap(({ retention, base, iva }) => {
    const rate = Number(retention.percentage ?? 0);
    if (!retention.id || !Number.isFinite(retention.id) || !Number.isFinite(rate) || rate < 0 || !Number.isFinite(base) || !Number.isFinite(iva)) return [];
    return [{ type: retention.type ?? '', amount: calculateJarvisRetention(retention.type ?? '', rate, base, iva).amount }];
  });
}

export function jarvisIssuedNetPayable(total: string | number, request: MonetaryRequest | null | undefined, kind?: string): string {
  return round(Number(total) - jarvisIssuedRetentions(request, kind).reduce((sum, retention) => sum + retention.amount, 0)).toFixed(2);
}
