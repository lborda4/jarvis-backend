import { Workbook } from 'exceljs';
import type {
  MekanoNumber,
  MekanoReview,
  MekanoSettings,
} from './mekano.types';

const HEADERS = [
  'TIPO',
  'PREFIJO',
  'NUMERO',
  'SECUENCIA',
  'FECHA',
  '',
  '',
  'FECHA VENCIMIENTO',
  '',
  '',
  '% CONDICIONADO',
  'VALOR CONDICIONADO',
  'CODIGO BANCO',
  'TERCERO',
  'VENDEDOR',
  'BODEGA',
  'CENTRO',
  'REFERENCIA',
  'CANTIDAD ENTRADA',
  'CANTIDAD SALIDA',
  'BRUTO',
  'UNITARIO',
  '% DESCUENTO PIE DE FACTURA',
  'VALOR DESCUENTO PIE DE FACTURA',
  'NOTA',
  'USUARIO',
  'ESCENARIO',
  'BLOQUEADO',
  'NOMBRE CENTRO DE COSTOS',
  'NOMBRE BODEGA',
  'SQL COMPROBANTES',
  'SQL MOVIMIENTO',
  'SQL CENTROS',
  'SQL BODEGAS',
];
const sqlString = (v: string | number) => `'${String(v).replace(/'/g, "''")}'`;
const dateParts = (s: string) => {
  const [year, month, day] = s.split('-').map(Number);
  return [day, month, year];
};

/** Generate a file only. No SQL is executed against Mekano or any external service. */
export async function buildMekanoWorkbook(
  reviews: MekanoReview[],
  settings: MekanoSettings,
  numbers: Map<string, MekanoNumber>,
): Promise<Buffer> {
  const book = new Workbook();
  book.creator = 'Jarvis';
  book.created = new Date();
  const sheet = book.addWorksheet('PLANTILLA', {
    views: [{ state: 'frozen', ySplit: 10 }],
  });
  sheet.getCell('A1').value = 'PLANTILLA MOVIMIENTO PARA MIGRAR';
  sheet.mergeCells('A1:B5');
  sheet.getCell('C1').value =
    'Generado por Plantilla Mekano · Jarvis. Parámetros confirmados por la empresa.';
  sheet.getCell('C2').value =
    'Valores agrupados por referencia e impuestos; cantidad 1 por grupo.';
  sheet.getCell('C3').value =
    'Los descuentos y recargos generales se distribuyen en el valor; no volver a aplicarlos.';
  sheet.getCell('C4').value =
    'Verifica la carga con tu contador. Las columnas SQL contienen texto y no se ejecutan desde Jarvis.';
  sheet.getCell('C5').value =
    'Una reexportación conserva el número interno. No vuelvas a cargar movimientos ya importados en Mekano.';
  sheet.getRow(7).values = HEADERS;
  sheet.mergeCells('E7:G7');
  sheet.mergeCells('H7:J7');
  for (const c of ['E', 'H']) {
    const i = sheet.getColumn(c).number;
    ['DD', 'MM', 'AAAA'].forEach((s, j) => {
      sheet.getCell(10, i + j).value = s;
    });
  }
  const audit = book.addWorksheet('CONTROL');
  audit.addRow([
    'Documento original',
    'CUFE/CUDE',
    'Tercero',
    'Tipo Mekano',
    'Prefijo',
    'Número interno',
    'Referencia',
    'Impuestos',
    'Base neta',
    'Impuestos valor',
    'Valor exportado',
  ]);
  for (const doc of reviews) {
    const number = numbers.get(doc.id)!;
    const note = `${doc.invoiceNumber ?? ''}`;
    for (const item of doc.rows) {
      const values = [
        number.document_type,
        number.prefix,
        number.number,
        null,
        ...dateParts(doc.issueDate!),
        ...dateParts(doc.dueDate!),
        0,
        0,
        settings.bankCode,
        doc.partyNit,
        settings.seller,
        settings.warehouse,
        settings.costCenter,
        item.reference,
        item.quantityIn,
        item.quantityOut,
        0,
        item.value,
        0,
        0,
        note,
        settings.userCode,
        settings.scenario,
        settings.blocked ? 'S' : 'N',
        settings.costCenter,
        settings.warehouse,
      ];
      const s = sqlString;
      const headerSql = `UPDATE OR INSERT INTO COMPROBANTES (TIPO,PREFIJO,NUMERO,FECHA,VENCE,PORCENTAJE_CONDICIONADO,CONDICIONADO,CODLISTA,CODBANCO,CODTERCERO,CODVENDEDOR,NOTA,CODUSUARIO,CODESCENARIO,BLOQUEADO) VALUES (${[
        s(number.document_type),
        s(number.prefix),
        s(number.number),
        s(doc.issueDate!),
        s(doc.dueDate!),
        0,
        0,
        s('NA'),
        s(settings.bankCode),
        s(doc.partyNit),
        s(settings.seller),
        s(note),
        s(settings.userCode),
        s(settings.scenario),
        s(settings.blocked ? 'S' : 'N'),
      ].join(',')});`;
      const lineSql = `UPDATE OR INSERT INTO TR_INVENTARIO (TIPO,PREFIJO,NUMERO,RENGLON,CODBODEGA,CODCENTRO,CODREFERENCIA,ENTRADA,SALIDA,BRUTO,UNITARIO,PORCENTAJE_DESCUENTO,DESCUENTO,NOTA,CODUSUARIO) VALUES (${[
        s(number.document_type),
        s(number.prefix),
        s(number.number),
        '(SELECT GEN_ID(Gen_COMOVI,1) FROM Rdb$Database)',
        s(settings.warehouse),
        s(settings.costCenter),
        s(item.reference),
        item.quantityIn,
        item.quantityOut,
        0,
        item.value,
        0,
        0,
        s(note),
        s(settings.userCode),
      ].join(',')});`;
      // Existing catalogues are maintained in Mekano; never generate changes to centres or warehouses.
      values.push(headerSql, lineSql, '', '');
      sheet.addRow(values);
      audit.addRow([
        doc.invoiceNumber,
        doc.cufe,
        doc.partyNit,
        number.document_type,
        number.prefix,
        number.number,
        item.reference,
        item.taxSignature,
        item.base,
        item.tax,
        item.value,
      ]);
    }
  }
  for (const page of [sheet, audit]) {
    page.eachRow((row) =>
      row.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10 };
      }),
    );
    page.getRow(page === sheet ? 7 : 1).eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFB6D7A8' },
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    page.columns.forEach((col) => {
      col.width = 18;
    });
  }
  sheet.getRow(7).height = 45;
  for (let i = 31; i <= 34; i++) {
    sheet.getColumn(i).width = 24;
    sheet.getColumn(i).hidden = true;
  }
  for (let i = 11; i <= sheet.rowCount; i++) {
    for (const c of [3, 5, 6, 7, 8, 9, 10, 19, 20, 21, 22, 23, 24])
      sheet.getCell(i, c).numFmt = c === 22 ? '#,##0.00' : '0.########';
  }
  audit.getColumn(2).width = 45;
  audit.views = [{ state: 'frozen', ySplit: 1 }];
  audit.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: audit.rowCount, column: 11 },
  };
  return Buffer.from(await book.xlsx.writeBuffer());
}
