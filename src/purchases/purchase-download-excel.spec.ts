import * as XLSX from 'xlsx';
import { parsePurchaseDownloadExcel } from './purchase-download-excel';
import { EXCEL_COLUMNS as C } from '../common/constants/excel.constants';

const a = 'a'.repeat(96), b = 'b'.repeat(96), c = 'c'.repeat(96);
function excel(rows: unknown[][], bookType: 'xls' | 'xlsx' = 'xlsx'): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Compras');
  return XLSX.write(book, { type: 'buffer', bookType });
}
it.each(['xls', 'xlsx'] as const)('reads column A of %s without a header and preserves the first CUFE', type => {
  expect(parsePurchaseDownloadExcel(excel([[a], [b]], type))).toEqual([
    { rowIndex: 1, cufe: a, issuerName: '', errors: [] },
    { rowIndex: 2, cufe: b, issuerName: '', errors: [] },
  ]);
});
it('skips arbitrary titles, empty cells, malformed CUFEs and other columns, retaining physical Excel row numbers', () => {
  const rows = [['Mis facturas'], ['Título adicional'], ['no es un CUFE'], [null, c], [1234], [a.slice(1)], ['g'.repeat(96)], [' ' + a.toUpperCase() + ' '], ['CUFE'], [b]];
  expect(parsePurchaseDownloadExcel(excel(rows))).toEqual([
    { rowIndex: 8, cufe: a, issuerName: '', errors: [] },
    { rowIndex: 10, cufe: b, issuerName: '', errors: [] },
  ]);
});
it('deduplicates CUFEs regardless of case and whitespace without reporting an invalid row', () => {
  expect(parsePurchaseDownloadExcel(excel([[a], [' ' + a.toUpperCase() + ' '], [b]]))).toHaveLength(2);
});
it('does not silently discard valid CUFEs after the first 200 entries', () => {
  const cufes = Array.from({ length: 249 }, (_, index) => index.toString(16).padStart(96, '0'));
  expect(parsePurchaseDownloadExcel(excel([['CUFEs'], ...cufes.map(cufe => [cufe])])).map(row => row.cufe)).toEqual(cufes);
});
it('reports clearly when no valid CUFEs exist instead of consulting invalid cells', () => {
  expect(() => parsePurchaseDownloadExcel(excel([['CUFE'], ['invalid']]))).toThrow('No se encontraron CUFEs válidos');
  expect(() => parsePurchaseDownloadExcel(excel([[null, a]]))).toThrow('primera columna');
});
it('includes issued, received and every document type in a DIAN report', () => {
  const header = [C.DOCUMENT_TYPE, C.CUFE, C.GROUP, C.ISSUER_NIT, C.ISSUER_NAME, C.TOTAL];
  const rows = parsePurchaseDownloadExcel(excel([header,
    ['Factura electrónica', a, 'Recibido', '900123456', 'Proveedor SAS', 1000],
    ['Factura electrónica', b, 'Emitido', '900123456', 'Proveedor SAS', 2000],
    ['Nota crédito', c, 'Recibido', '900123456', 'Proveedor SAS', 3000],
    ['Nota débito', 'd'.repeat(96), 'Emitido', '', '', ''],
    ['Documento soporte', 'e'.repeat(96), '', '', '', ''],
    ['Otro tipo', 'f'.repeat(96), 'Otro grupo', '', '', ''],
  ]));
  expect(rows.map(row => row.cufe)).toEqual([a, b, c, 'd'.repeat(96), 'e'.repeat(96), 'f'.repeat(96)]);
  expect(rows.map(row => row.rowIndex)).toEqual([2, 3, 4, 5, 6, 7]);
  expect(rows.every(row => !row.errors.length)).toBe(true);
  expect(rows[0].issuerName).toBe('Proveedor SAS');
});
it('uses the DIAN CUFE column without requiring supplier, amount, type or group data', () => {
  const rows = parsePurchaseDownloadExcel(excel([[C.CUFE, C.DOCUMENT_TYPE, C.GROUP], [a, '', 'Emitido']]));
  expect(rows).toEqual([{ rowIndex: 2, cufe: a, issuerName: '', errors: [], group: 'EMITIDO' }]);
});
it('includes more than 200 documents from the DIAN report and skips malformed CUFEs', () => {
  const cufes = Array.from({ length: 249 }, (_, index) => index.toString(16).padStart(96, '0'));
  const rows = parsePurchaseDownloadExcel(excel([[C.DOCUMENT_TYPE, C.CUFE, C.GROUP],
    ...cufes.map(cufe => ['Nota crédito', cufe, 'Emitido']), ['Factura electrónica', 'invalid', 'Recibido']]));
  expect(rows.map(row => row.cufe)).toEqual(cufes);
});
it('rejects an unreadable Excel', () => {
  expect(() => parsePurchaseDownloadExcel(Buffer.from([0, 1, 2, 3]))).toThrow();
});

it('retains normalized DIAN direction and leaves CUFE-only or unrecognized groups unclassified', () => {
  const rows = parsePurchaseDownloadExcel(excel([[C.CUFE, C.GROUP], [a, '  emitido '], [b, 'RECIBIDO'], [c, 'Otro']]));
  expect(rows.map(row => row.group)).toEqual(['EMITIDO', 'RECIBIDO', undefined]);
  expect(parsePurchaseDownloadExcel(excel([[a], [b]])).every(row => row.group === undefined)).toBe(true);
});
