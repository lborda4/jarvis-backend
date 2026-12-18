export type PurchaseDownloadGroup = 'EMITIDO' | 'RECIBIDO';
export function readPurchaseDownloadGroup(value: unknown): PurchaseDownloadGroup | null {
  const group = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  return group === 'EMITIDO' || group === 'RECIBIDO' ? group : null;
}
