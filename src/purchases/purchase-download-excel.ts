import { BadRequestException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { readPurchaseDownloadGroup, type PurchaseDownloadGroup } from './purchase-download-group';
import { EXCEL_COLUMNS } from '../common/constants/excel.constants';

export interface PurchaseDownloadExcelRow { rowIndex: number; cufe: string; issuerName: string; errors: string[]; group?: PurchaseDownloadGroup }

export function parsePurchaseDownloadExcel(buffer: Buffer): PurchaseDownloadExcelRow[] {
  let workbook: XLSX.WorkBook;
  try { workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false }); }
  catch { throw new BadRequestException('No se pudo leer el Excel. Adjunta un archivo .xls o .xlsx válido.'); }
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new BadRequestException('El archivo Excel está vacío.');
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false });
  const headers = (matrix[0] ?? []).map(value => String(value ?? '').replace(/\s+/g, ' ').trim());
  const dianColumn = headers.indexOf(EXCEL_COLUMNS.CUFE);
  const issuerColumn = headers.indexOf(EXCEL_COLUMNS.ISSUER_NAME);
  const groupColumn = headers.indexOf(EXCEL_COLUMNS.GROUP);
  // Tu token is a download tool: DIAN type/group/accounting fields never exclude a document.
  // The accounting importer keeps its own existing parser and validations.
  const cufeColumn = dianColumn >= 0 ? range.s.c + dianColumn : 0;
  const startRow = range.s.r + (dianColumn >= 0 ? 1 : 0);
  const result: PurchaseDownloadExcelRow[] = [];
  const seen = new Set<string>();
  for (let row = startRow; row <= range.e.r; row++) {
    const value: unknown = sheet[XLSX.utils.encode_cell({ r: row, c: cufeColumn })]?.v;
    if (typeof value !== 'string' || !/^[a-f\d]{96}$/i.test(value.trim())) continue;
    const cufe = value.trim().toLowerCase();
    if (seen.has(cufe)) continue;
    seen.add(cufe);
    const issuerName = dianColumn >= 0 && issuerColumn >= 0
      ? String(sheet[XLSX.utils.encode_cell({ r: row, c: range.s.c + issuerColumn })]?.v ?? '').trim() : '';
    const group = dianColumn >= 0 && groupColumn >= 0
      ? readPurchaseDownloadGroup(sheet[XLSX.utils.encode_cell({ r: row, c: range.s.c + groupColumn })]?.v) : null;
    result.push({ rowIndex: row + 1, cufe, issuerName, errors: [], ...(group ? { group } : {}) });
  }
  if (!result.length) throw new BadRequestException('No se encontraron CUFEs válidos. Usa la primera columna o la columna CUFE/CUDE del Excel de la DIAN.');
  return result;
}
