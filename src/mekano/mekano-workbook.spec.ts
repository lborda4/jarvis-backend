import { Workbook } from 'exceljs';
import { buildMekanoWorkbook } from './mekano-workbook';
import { DEFAULT_MEKANO_SETTINGS, type MekanoReview } from './mekano.types';

it('genera el formato de la plantilla y preserva fechas, notas, números y trazabilidad', async () => {
  const review = {
    id: 'doc',
    invoiceNumber: "FV'0001",
    cufe: 'a'.repeat(96),
    issueDate: '2026-12-25',
    dueDate: '2027-01-25',
    partyNit: '890.903.939-5',
    rows: [
      {
        documentId: 'doc',
        reference: 'PROD_19',
        taxSignature: '01:19',
        quantityIn: 0,
        quantityOut: 7,
        base: 100,
        tax: 19,
        value: 119,
      },
    ],
  } as MekanoReview;
  const bytes = await buildMekanoWorkbook(
    [review],
    { ...DEFAULT_MEKANO_SETTINGS, seller: 'OLD', costCenter: 'C9', userCode: 'OLD' },
    new Map([['doc', { document_type: 'FC1', prefix: '_', number: 123 }]]),
  );
  const book = new Workbook();
  await book.xlsx.load(bytes as never);
  const sheet = book.getWorksheet('PLANTILLA')!;
  expect(sheet.getCell('A7').value).toBe('TIPO');
  expect(sheet.getCell('R7').value).toBe('REFERENCIA');
  expect(sheet.getCell('A11').value).toBe('FC1');
  expect(sheet.getCell('C11').value).toBe(123);
  expect(
    ['E11', 'F11', 'G11', 'H11', 'I11', 'J11'].map(
      (a) => sheet.getCell(a).value,
    ),
  ).toEqual([25, 12, 2026, 24, 1, 2027]);
  expect(sheet.getCell('N11').value).toBe('890903939');
  expect(sheet.getCell('V11').value).toBe(119);
  expect(sheet.getCell('W11').value).toBe(0);
  expect(sheet.getCell('X11').value).toBe(0);
  expect(sheet.getCell('Y11').value).toBe("FV'0001");
  expect(sheet.columnCount).toBe(30);
  expect(sheet.getRow(7).values).not.toEqual(expect.arrayContaining([expect.stringMatching(/^SQL/)]));
  expect(['K11','L11','O11','Q11','S11','T11','U11','Z11','AC11'].map(a=>sheet.getCell(a).value)).toEqual([0,0,'NA','C1',1,0,0,'SUPERVISOR','C1']);
  expect(book.getWorksheet('CONTROL')!.getCell('B2').value).toBe(
    'a'.repeat(96),
  );
});
