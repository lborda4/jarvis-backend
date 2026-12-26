import { BadGatewayException } from '@nestjs/common';
import type {
  NextPymeInvoiceQueryResult,
  NextPymeInvoiceQueryParty,
  NextPymeInvoiceQueryLineTax,
} from '../../integration/jarvis/nextpyme/nextpyme-api.client';
import type {
  PurchaseInvoiceDownloadDto,
  PurchaseInvoiceDownloadPartyDto,
} from '../dto/purchase-invoice-download.dto';
import {
  buildDianCatalogQrUrl,
  buildDianInvoiceQrText,
} from '../helpers/dian-invoice-qr.helper';
import { resolveDianPaymentMethodName } from '../helpers/dian-payment-method.helper';

const text = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim() || null
    : null;
function amount(value: unknown, required = false): number | null {
  if (value === undefined || value === null || value === '') {
    if (!required) return null;
    throw new BadGatewayException(
      'La respuesta de NextPyme no contiene todos los importes requeridos.',
    );
  }
  if (
    !['string', 'number'].includes(typeof value) ||
    !Number.isFinite(Number(value))
  )
    throw new BadGatewayException('NextPyme devolvió un importe inválido.');
  return Number(value);
}
function party(
  value?: NextPymeInvoiceQueryParty,
): PurchaseInvoiceDownloadPartyDto {
  return {
    name: text(value?.name),
    tradeName: null,
    documentType:
      String(value?.type_identification) === '31'
        ? 'NIT'
        : text(value?.type_identification),
    documentNumber: text(value?.identification_number),
    checkDigit: null,
    address: text(value?.address),
    phone: text(value?.phone),
    email: text(value?.email),
    countryName: null,
    departmentName:
      text(value?.department) ?? text(value?.municipality?.department?.name),
    cityName: text(value?.city) ?? text(value?.municipality?.name),
  };
}
const taxes = (rows: NextPymeInvoiceQueryLineTax[] = []) =>
  rows.map((row) => ({
    dianTaxCode: text(row.tax_code) ?? '',
    type:
      row.tax_code === '01'
        ? 'IVA'
        : row.tax_code === '04'
          ? 'INC'
          : row.tax_code === '22'
            ? 'Bolsas'
            : (text(row.tax_name) ?? text(row.tax_code) ?? ''),
    percentage: amount(row.percent),
    amount: amount(row.tax_amount, true)!,
  }));

/** Preserve provider amounts and taxes; unavailable XML-only fields remain empty. */
export function mapNextPymeJsonToPurchaseDownload(
  data: NextPymeInvoiceQueryResult,
  id: string,
  expectedCufe: string,
): PurchaseInvoiceDownloadDto {
  const identifiers = data as NextPymeInvoiceQueryResult & {
    uuid?: string;
    cufe?: string;
    qr_cufe?: string;
    currency?: string;
  };
  const cufe = expectedCufe.trim();
  if (
    [identifiers.uuid, identifiers.cufe, identifiers.qr_cufe].some(
      (value) =>
        value && String(value).trim().toLowerCase() !== cufe.toLowerCase(),
    )
  )
    throw new BadGatewayException(
      'El CUFE de NextPyme no corresponde al documento solicitado.',
    );
  const number = text(data.number),
    prefix = text(data.prefix);
  if (
    !number ||
    !data.date ||
    !Array.isArray(data.invoice_lines) ||
    !data.invoice_lines.length
  )
    throw new BadGatewayException(
      'El documento de NextPyme está incompleto: faltan número, fecha o productos.',
    );
  const invoiceNumber =
    prefix && !number.startsWith(prefix) ? prefix + number : number;
  const monetary = data.legal_monetary_totals;
  const subtotal = amount(monetary?.line_extension_amount, true)!;
  const total = amount(monetary?.payable_amount, true)!;
  const documentTaxes = taxes(data.tax_totals);
  const iva = documentTaxes
    .filter((row) => row.dianTaxCode === '01')
    .reduce((sum, row) => sum + row.amount, 0);
  const issuer = party(data.seller),
    buyer = party(data.customer);
  const payment = data.payment_form;
  const paymentId = text(payment?.payment_form_id);
  return {
    id,
    documentKind: ({ 1: 'INVOICE', 2: 'INVOICE', 4: 'CREDIT_NOTE', 5: 'DEBIT_NOTE', 11: 'SUPPORT_DOCUMENT', 13: 'ADJUSTMENT_NOTE' } as Record<number, string>)[Number(data.type_document_id)] ?? null,
    cufe,
    invoiceNumber,
    prefix,
    issueDate: data.date,
    issueTime: text(data.time),
    dueDate: text(payment?.payment_due_date),
    isCreditPayment:
      paymentId === '2' ? true : paymentId === '1' ? false : null,
    paymentMethodName: resolveDianPaymentMethodName(
      text(payment?.payment_method_id),
    ),
    currency: text(identifiers.currency) ?? 'COP',
    observations: text(data.notes),
    issuer,
    buyer,
    authorization: {
      number: text(data.resolution),
      from: null,
      to: null,
      startDate: null,
      endDate: null,
    },
    taxExclusiveAmount: amount(monetary.tax_exclusive_amount),
    taxInclusiveAmount: amount(monetary.tax_inclusive_amount),
    items: data.invoice_lines.map((line) => {
      const lineTaxes = taxes(line.tax_totals);
      const vat = lineTaxes.filter((row) => row.dianTaxCode === '01');
      const inc = lineTaxes.filter((row) => row.dianTaxCode === '04');
      const adjustments = (charge: boolean) => {
        const entries = (line.allowance_charges ?? []).filter((row) =>
          charge
            ? row.charge_indicator === true || row.charge_indicator === 'true'
            : row.charge_indicator === false ||
              row.charge_indicator === 'false',
        );
        return entries.length
          ? entries.reduce((sum, row) => sum + amount(row.amount, true)!, 0)
          : null;
      };
      return {
        description: text(line.description) ?? '',
        code: text(line.code),
        quantity: amount(line.invoiced_quantity, true)!,
        unitValue: amount(line.price_amount, true)!,
        total: amount(line.line_extension_amount, true)!,
        discount: adjustments(false),
        surcharge: adjustments(true),
        ivaAmount: vat.length
          ? vat.reduce((sum, row) => sum + row.amount, 0)
          : null,
        ivaPercentage: vat.length === 1 ? vat[0].percentage : null,
        incAmount: inc.length
          ? inc.reduce((sum, row) => sum + row.amount, 0)
          : null,
        incPercentage: inc.length === 1 ? inc[0].percentage : null,
        taxes: lineTaxes,
      };
    }),
    taxes: documentTaxes,
    subtotal,
    iva,
    total,
    discount: amount(monetary.allowance_total_amount),
    surcharge: amount(monetary.charge_total_amount),
    withholdings: (data.with_holding_tax_totals ?? []).map((row) => ({
      dianTaxCode: text(row.tax_code) ?? '',
      name: text(row.tax_name) ?? '',
      percentage: amount(row.percent) ?? 0,
      amount: amount(row.tax_amount, true),
    })),
    dianQrUrl: buildDianCatalogQrUrl(cufe),
    dianQrText: buildDianInvoiceQrText({
      cufe,
      invoiceNumber,
      issueDate: data.date,
      issueTime: text(data.time),
      issuerNit: issuer.documentNumber ?? '',
      buyerNit: buyer.documentNumber ?? '',
      subtotal,
      iva,
      total,
    }),
  };
}
