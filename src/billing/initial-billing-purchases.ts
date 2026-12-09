import type { AdvisorSale } from '../advisor/advisor-sale.entity';

/** Read the saved sale, never today's plan/catalog prices or commission fields. */
export function initialBillingPurchases(sales: AdvisorSale[]) {
  const groups = new Map<string, AdvisorSale[]>();
  for (const sale of sales) {
    if (sale.operationKey !== `initial-${sale.provider}`) continue;
    const rows = groups.get(sale.operationKey) ?? [];
    rows.push(sale);
    groups.set(sale.operationKey, rows);
  }
  return [...groups].map(([id, rows]) => {
    const paid = rows.filter(row => row.paidAt);
    return {
      id,
      provider: rows[0].provider,
      createdAt: new Date(Math.min(...rows.map(row => row.createdAt.getTime()))).toISOString(),
      paymentStatus: paid.length === rows.length ? 'PAID' as const : paid.length ? 'PARTIALLY_PAID' as const : 'UNPAID' as const,
      amountCents: rows.reduce((sum, row) => sum + Math.round(Number(row.priceCop) * 100), 0),
      items: rows.map(row => ({ id: row.id, kind: row.kind, code: row.productCode, name: row.productName, amountCents: Math.round(Number(row.priceCop) * 100) })),
    };
  });
}
