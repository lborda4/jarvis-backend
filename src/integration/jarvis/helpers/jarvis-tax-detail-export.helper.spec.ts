import { Workbook } from 'exceljs';
import { addTaxDetailSheet } from './jarvis-tax-detail-export.helper';
import type { ReportColumn, ReportFilters } from '../jarvis-reports.types';
const columns: ReportColumn[] = [
  { key: 'date', label: 'Fecha', format: 'text' },
  { key: 'number', label: 'Comprobante', format: 'text' },
  { key: 'customerId', label: 'Identificación', format: 'text' },
  { key: 'customerName', label: 'Cliente', format: 'text' },
  { key: 'currency', label: 'Moneda', format: 'text' },
  { key: 'iva', label: 'IVA', format: 'money' },
];
const filters: ReportFilters = {
  report: 'taxes',
  view: 'detail',
  from: '2026-11-01',
  to: '2026-11-30',
  customer: '',
  seller: '',
  product: '',
  tax: '',
  kind: '',
  currency: '',
  page: 1,
  pageSize: 10,
};
it('keeps filterable document rows separate from totals while preserving dates, signs, unknowns and identifiers', async () => {
  const book = new Workbook();
  addTaxDetailSheet(
    book,
    { name: 'Empresa', nit: '900123456' },
    filters,
    columns,
    [
      {
        date: '2026-11-01',
        number: 'FV-001',
        customerId: '00123',
        customerName: '=Empresa',
        currency: 'COP',
        iva: 19,
      },
      {
        date: '2026-11-02',
        number: 'NC-001',
        customerId: '00123',
        customerName: 'Empresa',
        currency: 'USD',
        iva: -3.5,
      },
      {
        date: '2026-11-03',
        number: 'FV-002',
        customerId: '00123',
        customerName: 'Histórico',
        currency: 'COP',
        iva: null,
      },
    ],
    [
      { currency: 'COP', iva: null },
      { currency: 'USD', iva: -3.5 },
    ],
    ['Desglose no disponible en el documento histórico.'],
  );
  const copy = new Workbook();
  await copy.xlsx.load((await book.xlsx.writeBuffer()) as never);
  const sheet = copy.worksheets[0];
  expect(sheet.autoFilter).toEqual('A8:F11');
  expect(sheet.getCell('A9').value).toEqual(new Date('2026-11-01T00:00:00Z'));
  expect(sheet.getCell('A9').numFmt).toBe('dd/mm/yyyy');
  expect(sheet.getCell('C9').value).toBe('00123');
  expect(sheet.getCell('D9').value).toBe('=Empresa');
  expect(sheet.getCell('F10').value).toBe(-3.5);
  expect(sheet.getCell('F11').value).toBeNull();
  expect(sheet.getCell('A13').value).toBe('Total · COP');
  expect(sheet.getCell('F13').value).toBeNull();
  expect(sheet.getCell('A14').value).toBe('Total · USD');
  expect(sheet.getCell('F14').value).toBe(-3.5);
  expect(sheet.views[0]).toMatchObject({
    state: 'frozen',
    xSplit: 3,
    ySplit: 8,
    showGridLines: false,
  });
  expect(sheet.pageSetup.printTitlesRow).toBe('1:8');
  expect(sheet.getCell('A17').value).toContain('Desglose no disponible');
});
it('omits filters on an empty report and keeps zero amounts numeric', () => {
  const book = new Workbook();
  addTaxDetailSheet(
    book,
    { name: 'Empresa', nit: '1' },
    filters,
    columns,
    [],
    [{ currency: 'COP', iva: 0 }],
    [],
  );
  const sheet = book.worksheets[0];
  expect(sheet.autoFilter).toBeFalsy();
  expect(sheet.getCell('A9').value).toContain('No hay comprobantes');
  expect(sheet.getCell('F11').value).toBe(0);
});
