import { BadRequestException } from '@nestjs/common';
import { Workbook, type CellValue, type Fill, type Row } from 'exceljs';
import {
  REPORT_TAX_FILTERS,
  type ReportColumn,
  type ReportFilters,
  type ReportRow,
} from '../jarvis-reports.types';

// Excel cannot render CSS tokens; these literals mirror the Jarvis theme.
const palette = {
  navy: 'FF0B1F33',
  primary: 'FF0D9488',
  text: 'FF1E293B',
  muted: 'FF5E6C7C',
  border: 'FFD7DEE7',
  alternate: 'FFF7F9FB',
  soft: 'FFE4F7F5',
  white: 'FFFFFFFF',
};
const fill = (argb: string): Fill => ({
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb },
});
const moneyFormat = '#,##0.00;[Red](#,##0.00);"—"';
const widths: Record<string, number> = {
  date: 15,
  kind: 23,
  number: 23,
  customerType: 14,
  customerId: 23,
  customerName: 38,
  seller: 28,
  currency: 11,
  discount: 20,
  payable: 22,
};
function displayDate(value: string): string {
  return value.split('-').reverse().join('/');
}
function excelValue(
  value: ReportRow[string] | undefined,
  column: ReportColumn,
): CellValue {
  if (value == null) return null;
  if (
    column.key === 'date' &&
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    const date = new Date(value + 'T00:00:00Z');
    if (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    )
      return date;
  }
  return value;
}
function styleRow(
  row: Row,
  columns: ReportColumn[],
  background: string,
  total = false,
) {
  row.font = {
    name: 'Calibri',
    size: 11,
    bold: total,
    color: { argb: total ? palette.navy : palette.text },
  };
  row.height = 25;
  columns.forEach((column, index) => {
    const cell = row.getCell(index + 1);
    cell.fill = fill(background);
    cell.alignment = {
      vertical: 'middle',
      horizontal: column.format === 'text' ? 'left' : 'right',
      wrapText: column.key === 'customerName' || column.key === 'seller',
    };
    cell.border = {
      bottom: { style: 'hair', color: { argb: palette.border } },
      ...(total
        ? { top: { style: 'thin' as const, color: { argb: palette.primary } } }
        : {}),
    };
    cell.numFmt =
      column.key === 'date' && !total
        ? 'dd/mm/yyyy'
        : column.format === 'money'
          ? moneyFormat
          : column.format === 'percent'
            ? '0.00"%"'
            : column.format === 'number'
              ? '#,##0.######'
              : '@';
  });
}

export function addTaxDetailSheet(
  book: Workbook,
  company: { name: string; nit: string },
  filters: ReportFilters,
  columns: ReportColumn[],
  rows: ReportRow[],
  totals: ReportRow[],
  warnings: string[],
): void {
  const headerRow = 8;
  const requiredRows =
    headerRow +
    rows.length +
    (totals.length ? totals.length + 1 : 0) +
    (warnings.length ? warnings.length + 2 : 0) +
    (!rows.length ? 1 : 0);
  if (requiredRows > 1048576)
    throw new BadRequestException(
      'El reporte supera el límite de filas de una hoja de Excel. Reduce el rango o los filtros.',
    );
  const sheet = book.addWorksheet('Impuestos detallados');
  columns.forEach((column, index) => {
    sheet.getColumn(index + 1).width =
      widths[column.key] ?? (column.format === 'text' ? 24 : 19);
  });
  const mergedLine = (
    number: number,
    text: string,
    background: string,
    size: number,
    bold: boolean,
    color: string,
  ) => {
    sheet.mergeCells(number, 1, number, columns.length);
    const row = sheet.getRow(number);
    row.getCell(1).value = text;
    row.height = size + 12;
    row.font = { name: 'Calibri', size, bold, color: { argb: color } };
    row.fill = fill(background);
    row.alignment = { vertical: 'middle', indent: 1, wrapText: true };
    return row;
  };
  sheet.getRow(1).height = 8;
  mergedLine(
    2,
    'Informe impuestos detallados',
    palette.navy,
    19,
    true,
    palette.white,
  );
  mergedLine(3, company.name, palette.navy, 13, true, palette.white);
  mergedLine(4, 'NIT ' + company.nit, palette.navy, 11, false, palette.white);
  mergedLine(
    5,
    'Período: ' + displayDate(filters.from) + ' al ' + displayDate(filters.to),
    palette.soft,
    11,
    true,
    palette.navy,
  );
  const tax =
    REPORT_TAX_FILTERS.find((option) => option.value === filters.tax)?.label ??
    'Todos';
  mergedLine(
    6,
    'Impuesto: ' +
      tax +
      ' · Moneda: ' +
      (filters.currency || 'Todas') +
      ' · ' +
      rows.length.toLocaleString('es-CO') +
      ' comprobantes',
    palette.alternate,
    10,
    false,
    palette.muted,
  );
  sheet.getRow(7).height = 9;
  const header = sheet.getRow(headerRow);
  header.values = columns.map((column) => column.label);
  header.height = 42;
  header.eachCell((cell) => {
    cell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: palette.white },
    };
    cell.fill = fill(palette.primary);
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = {
      bottom: { style: 'thin', color: { argb: palette.primary } },
    };
  });
  rows.forEach((item, index) => {
    const row = sheet.addRow(
      columns.map((column) => excelValue(item[column.key], column)),
    );
    styleRow(row, columns, index % 2 ? palette.alternate : palette.white);
    const lines = Math.max(
      1,
      ...columns.map((column) => {
        const value = item[column.key];
        return ['customerName', 'seller'].includes(column.key) &&
          typeof value === 'string'
          ? Math.ceil(value.length / (widths[column.key] - 3))
          : 1;
      }),
    );
    row.height = Math.min(80, Math.max(25, lines * 14 + 8));
  });
  const lastDetailRow = headerRow + rows.length;
  if (rows.length)
    sheet.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: lastDetailRow, column: columns.length },
    };
  else
    mergedLine(
      headerRow + 1,
      'No hay comprobantes para los filtros seleccionados.',
      palette.alternate,
      11,
      false,
      palette.muted,
    );
  if (totals.length) {
    sheet.addRow([]).height = 9;
    totals.forEach((total) => {
      const row = sheet.addRow(
        columns.map((column, index) =>
          index === 0
            ? 'Total · ' + String(total.currency ?? '')
            : column.key === 'currency'
              ? (total.currency ?? null)
              : column.format !== 'text'
                ? (total[column.key] ?? null)
                : null,
        ),
      );
      styleRow(row, columns, palette.soft, true);
      row.height = 29;
    });
  }
  if (warnings.length) {
    sheet.addRow([]).height = 9;
    mergedLine(
      sheet.rowCount + 1,
      'Observaciones del reporte',
      palette.alternate,
      11,
      true,
      palette.navy,
    );
    warnings.forEach((value) => {
      const row = mergedLine(
        sheet.rowCount + 1,
        value,
        palette.white,
        10,
        false,
        palette.muted,
      );
      row.height = 34;
    });
  }
  sheet.views = [
    {
      state: 'frozen',
      xSplit: Math.min(3, Math.max(0, columns.length - 1)),
      ySplit: headerRow,
      showGridLines: false,
      zoomScale: 85,
    },
  ];
  sheet.pageSetup = {
    orientation: 'landscape',
    paperSize: 5,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:8',
    horizontalCentered: true,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.35,
      bottom: 0.35,
      header: 0.15,
      footer: 0.15,
    },
  };
  sheet.pageSetup.printArea =
    'A1:' + sheet.getColumn(columns.length).letter + sheet.rowCount;
  sheet.headerFooter.oddFooter = '&LJARVIS · Impuestos&RPágina &P de &N';
}
