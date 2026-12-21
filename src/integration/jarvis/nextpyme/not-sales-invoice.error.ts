import { NextPymeXmlDownloadError } from './nextpyme-xml-download.error';
export const NOT_SALES_INVOICE_MESSAGE = 'Este CUFE no es una factura electrónica de venta.';
export function isNotSalesInvoiceMessage(message: unknown): boolean {
  if (typeof message !== 'string') return false;
  const text = message.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase();
  return /no corresponde(?: a)+ una factura electronica de venta|cufe no es una factura electronica de venta/.test(text);
}
export class NotSalesInvoiceError extends NextPymeXmlDownloadError {
  constructor() { super(NOT_SALES_INVOICE_MESSAGE, 422); }
}
