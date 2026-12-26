import type {
  PurchaseInvoiceDownloadItemDto,
  PurchaseInvoiceDownloadTaxDto,
} from '../electronic-document/dto/purchase-invoice-download.dto';
import type {
  MekanoAccount,
  MekanoOperation,
  MekanoReview,
  MekanoRow,
  MekanoRule,
  MekanoSettings,
  MekanoSource,
} from './mekano.types';
import { mekanoNit } from './mekano.validation';

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const finite = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n);
const close = (a: number, b: number) => Math.abs(a - b) <= 0.05;
export const validMekanoDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;

export function mekanoLineTaxes(
  item: PurchaseInvoiceDownloadItemDto,
): PurchaseInvoiceDownloadTaxDto[] {
  if (item.taxes?.length) return item.taxes;
  const taxes: PurchaseInvoiceDownloadTaxDto[] = [];
  if (item.ivaAmount != null || item.ivaPercentage != null)
    taxes.push({
      dianTaxCode: '01',
      type: 'IVA',
      amount: item.ivaAmount ?? 0,
      percentage: item.ivaPercentage,
    });
  if (item.incAmount != null || item.incPercentage != null)
    taxes.push({
      dianTaxCode: '04',
      type: 'INC',
      amount: item.incAmount ?? 0,
      percentage: item.incPercentage,
    });
  return taxes;
}
export function mekanoTaxSignature(
  item: PurchaseInvoiceDownloadItemDto,
): string {
  const rows = mekanoLineTaxes(item);
  if (!rows.length) return 'NONE';
  if (
    rows.some(
      (t) =>
        !/^\d{2}$/.test(t.dianTaxCode ?? '') ||
        !finite(t.percentage) ||
        t.percentage! < 0 ||
        !finite(t.amount) ||
        t.amount < 0,
    )
  )
    return 'UNKNOWN';
  return [
    ...new Set(rows.map((t) => `${t.dianTaxCode}:${Number(t.percentage)}`)),
  ]
    .sort()
    .join('|');
}

export function reviewMekanoDocument(
  source: MekanoSource,
  companyNit: string,
  settings: MekanoSettings,
  rules: Map<string, MekanoRule>,
  accounts: Map<string, MekanoAccount>,
  override?: MekanoRule,
): MekanoReview {
  const d = source.detail;
  const own = mekanoNit(companyNit);
  const buyer = mekanoNit(d.buyer?.documentNumber),
    issuer = mekanoNit(d.issuer?.documentNumber);
  const direction =
    own && buyer === own && issuer !== own
      ? 'RECEIVED'
      : own && issuer === own && buyer !== own
        ? 'ISSUED'
        : null;
  const party = direction === 'ISSUED' ? d.buyer : d.issuer;
  const partyNit = mekanoNit(party?.documentNumber);
  const rule = override ?? rules.get(partyNit);
  const kind = override?.document_kind ?? d.documentKind ?? null;
  const issues: string[] = [];
  let operation: MekanoOperation | null = null;
  if (kind === 'INVOICE')
    operation =
      direction === 'ISSUED'
        ? 'sale'
        : rule?.classification === 'EXPENSE'
          ? 'expense'
          : 'purchase';
  else if (kind === 'CREDIT_NOTE')
    operation = direction === 'ISSUED' ? 'saleCredit' : 'purchaseCredit';
  else if (kind === 'DEBIT_NOTE')
    operation = direction === 'ISSUED' ? 'saleDebit' : 'purchaseDebit';
  else if (kind === 'SUPPORT_DOCUMENT') operation = 'support';
  else
    issues.push(
      'Confirma el tipo del documento en la corrección individual; no viene identificado en la descarga.',
    );
  if (!direction)
    issues.push(
      'El emisor y receptor no permiten identificar la operación de esta empresa.',
    );
  if (!partyNit || partyNit.length > 15)
    issues.push('El tercero no tiene una identificación válida para Mekano.');
  if (!rule) issues.push('Clasifica este tercero como mercancía o gasto.');
  if (!settings.configured)
    issues.push('Confirma y guarda los parámetros de Mekano.');
  const account = rule?.account_code
    ? accounts.get(rule.account_code)
    : undefined;
  if (rule?.classification === 'EXPENSE' && (!account || !account.active))
    issues.push('Selecciona una cuenta activa para este gasto.');
  const documentType = operation ? settings.documentTypes[operation] : '';
  if (operation && !documentType)
    issues.push(`Configura el tipo de Mekano para ${operation}.`);
  if (!validMekanoDate(d.issueDate))
    issues.push('El documento no tiene una fecha de emisión válida.');
  if (d.dueDate && !validMekanoDate(d.dueDate))
    issues.push('La fecha de vencimiento no es válida.');
  if (d.currency !== 'COP')
    issues.push(
      'Convierte y revisa este documento en moneda extranjera antes de exportarlo.',
    );
  if (!d.invoiceNumber) issues.push('Falta el número original de la factura.');
  if (d.invoiceNumber && d.invoiceNumber.length > 80)
    issues.push(
      'El número original supera los 80 caracteres admitidos en la nota de Mekano.',
    );
  if (
    direction === 'ISSUED' &&
    kind !== 'SUPPORT_DOCUMENT' &&
    rule?.classification === 'EXPENSE'
  )
    issues.push(
      'Un documento de venta requiere una referencia de venta; revisa su clasificación.',
    );
  if (!Array.isArray(d.items) || !d.items.length)
    issues.push('El documento no contiene líneas para exportar.');
  const lines = Array.isArray(d.items) ? d.items : [];
  const signatures = [...new Set(lines.map(mekanoTaxSignature))];
  const taxTotal = (d.taxes ?? []).reduce(
    (sum, t) => sum + (finite(t.amount) ? t.amount : NaN),
    0,
  );
  const lineTax = lines.reduce(
    (sum, item) =>
      sum + mekanoLineTaxes(item).reduce((n, t) => n + t.amount, 0),
    0,
  );
  const lineBase = lines.reduce((sum, item) => sum + item.total, 0);
  const discount = d.discount ?? 0,
    surcharge = d.surcharge ?? 0;
  const retention = (d.withholdings ?? []).reduce(
    (sum, t) => sum + (t.amount ?? 0),
    0,
  );
  if (
    ![
      d.subtotal,
      d.total,
      taxTotal,
      lineTax,
      lineBase,
      discount,
      surcharge,
      retention,
    ].every(finite) ||
    [d.subtotal, d.total, discount, surcharge, retention].some((n) => n < 0)
  )
    issues.push('Revisa los valores del documento.');
  if (!close(lineBase, d.subtotal))
    issues.push('La suma de las líneas no coincide con el subtotal.');
  if (!close(lineTax, taxTotal))
    issues.push(
      'Los impuestos por línea no coinciden con los impuestos del documento.',
    );
  const expectedGross = money(lineBase - discount + surcharge + taxTotal);
  const prepaid = d.prepaidAmount ?? 0;
  if (
    !finite(prepaid) ||
    prepaid < 0 ||
    (!close(expectedGross, d.total + prepaid) &&
      !close(expectedGross, d.total + prepaid + retention))
  )
    issues.push(
      'El total no concilia con líneas, impuestos, descuentos, recargos y anticipos.',
    );
  if (retention > 0 && !settings.withholdingsInMekano)
    issues.push(
      'Confirma en parámetros que las retenciones serán calculadas y revisadas en Mekano.',
    );
  if (signatures.includes('UNKNOWN'))
    issues.push(
      'Hay impuestos sin código o tarifa; completa la información antes de exportar.',
    );
  const groups = new Map<string, MekanoRow>();
  const reverse = kind === 'CREDIT_NOTE';
  const inbound =
    kind === 'SUPPORT_DOCUMENT'
      ? true
      : direction === 'RECEIVED'
        ? !reverse
        : reverse;
  for (const item of lines) {
    if (
      !finite(item.quantity) ||
      item.quantity <= 0 ||
      !finite(item.total) ||
      item.total < 0
    ) {
      issues.push('Una línea tiene cantidad o valor inválidos.');
      continue;
    }
    const signature = mekanoTaxSignature(item);
    const taxReferences =
      direction === 'ISSUED' && kind !== 'SUPPORT_DOCUMENT'
        ? settings.salesTaxReferences
        : settings.taxReferences;
    const reference =
      rule?.classification === 'EXPENSE'
        ? account?.reference
        : taxReferences[signature];
    if (!reference) {
      if (rule?.classification === 'MERCHANDISE')
        issues.push(`Configura la referencia para ${signature}.`);
      continue;
    }
    const key = `${reference}:${signature}`;
    const row = groups.get(key) ?? {
      documentId: source.id,
      reference,
      taxSignature: signature,
      quantityIn: inbound ? 1 : 0,
      quantityOut: inbound ? 0 : 1,
      base: 0,
      tax: 0,
      value: 0,
    };
    row.base += item.total;
    row.tax += mekanoLineTaxes(item).reduce((sum, t) => sum + t.amount, 0);
    groups.set(key, row);
  }
  const rows = [...groups.values()];
  let allocated = 0;
  rows.forEach((row, i) => {
    const adjustment =
      i === rows.length - 1
        ? money(surcharge - discount - allocated)
        : lineBase > 0
          ? money(((surcharge - discount) * row.base) / lineBase)
          : 0;
    allocated = money(allocated + adjustment);
    row.base = money(row.base + adjustment);
    row.tax = money(row.tax);
    row.value = money(row.base + (settings.valuesIncludeTax ? row.tax : 0));
    if (!finite(row.value) || row.value < 0)
      issues.push(
        'El descuento o recargo deja una referencia con valor inválido.',
      );
  });
  if (
    !issues.length &&
    !close(
      rows.reduce((sum, row) => sum + row.base + row.tax, 0),
      expectedGross,
    )
  )
    issues.push('Las referencias agrupadas no concilian con el documento.');
  return {
    id: source.id,
    invoiceNumber: d.invoiceNumber,
    cufe: d.cufe,
    issueDate: d.issueDate,
    dueDate: d.dueDate ?? d.issueDate,
    total: d.total,
    partyNit,
    partyName: party?.name ?? '',
    direction,
    classification: rule?.classification ?? null,
    accountCode: rule?.account_code ?? null,
    overridden: Boolean(override),
    operation,
    documentKind: kind,
    documentType,
    taxSignatures: signatures,
    issues: [...new Set(issues)],
    rows,
  };
}
