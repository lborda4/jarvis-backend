import {
  DEFAULT_MEKANO_SETTINGS,
  type MekanoAccount,
  type MekanoRule,
  type MekanoSource,
} from './mekano.types';
import { reviewMekanoDocument, mekanoTaxSignature } from './mekano-review';
import { validateMekanoSettings } from './mekano.validation';
import type { PurchaseInvoiceDownloadDto } from '../electronic-document/dto/purchase-invoice-download.dto';

const own = '900123456',
  supplier = '890903939';
function fixture(): MekanoSource {
  return {
    id: 'doc',
    detail: {
      documentKind: 'INVOICE',
      invoiceNumber: 'FV001',
      cufe: 'a'.repeat(96),
      issueDate: '2026-12-25',
      dueDate: null,
      currency: 'COP',
      issuer: { documentNumber: supplier, name: 'Proveedor' },
      buyer: { documentNumber: own, name: 'Empresa' },
      subtotal: 200,
      total: 224,
      items: [
        {
          description: 'A',
          quantity: 2,
          unitValue: 50,
          total: 100,
          ivaAmount: 19,
          ivaPercentage: 19,
          taxes: [
            { dianTaxCode: '01', type: 'IVA', percentage: 19, amount: 19 },
          ],
        },
        {
          description: 'B',
          quantity: 1,
          unitValue: 100,
          total: 100,
          ivaAmount: 5,
          ivaPercentage: 5,
          taxes: [{ dianTaxCode: '01', type: 'IVA', percentage: 5, amount: 5 }],
        },
      ],
      taxes: [{ dianTaxCode: '01', type: 'IVA', amount: 24 }],
      discount: 0,
      surcharge: 0,
      withholdings: [],
    } as unknown as PurchaseInvoiceDownloadDto,
  };
}
const settings = () => ({
  ...structuredClone(DEFAULT_MEKANO_SETTINGS),
  configured: true,
  taxReferences: { '01:19': 'PROD_19', '01:5': 'PROD_5' },
  salesTaxReferences: { '01:19': 'VENTA19', '01:5': 'VENTA5' },
});
const rules = () =>
  new Map<string, MekanoRule>([
    [supplier, { classification: 'MERCHANDISE', account_code: null }],
  ]);
const accounts = () =>
  new Map<string, MekanoAccount>([
    [
      '5195',
      { code: '5195', name: 'Gasto', reference: 'G_5195', active: true },
    ],
  ]);

describe('Plantilla Mekano: clasificación y valores', () => {
  it('clasifica mercancía por los impuestos de cada línea y concilia sus valores', () => {
    const result = reviewMekanoDocument(
      fixture(),
      own,
      settings(),
      rules(),
      accounts(),
    );
    expect(result.issues).toEqual([]);
    expect(result.rows).toEqual([
      expect.objectContaining({
        reference: 'PROD_19',
        quantityIn: 1,
        quantityOut: 0,
        value: 119,
      }),
      expect.objectContaining({ reference: 'PROD_5', value: 105 }),
    ]);
  });
  it('marca el tercero nuevo como pendiente en lugar de adivinar su clasificación', () => {
    expect(
      reviewMekanoDocument(fixture(), own, settings(), new Map(), accounts())
        .issues,
    ).toContain('Clasifica este tercero como mercancía o gasto.');
  });
  it('aplica la cuenta de gasto sin perder las bases por impuesto', () => {
    const rule = new Map<string, MekanoRule>([
      [supplier, { classification: 'EXPENSE', account_code: '5195' }],
    ]);
    const result = reviewMekanoDocument(
      fixture(),
      own,
      settings(),
      rule,
      accounts(),
    );
    expect(result.documentType).toBe('GF1');
    expect(result.issues).toEqual([]);
    expect(result.rows.every((row) => row.reference === 'G_5195')).toBe(true);
    expect(result.rows.reduce((n, r) => n + r.value, 0)).toBe(224);
  });
  it('permite corregir un documento sin modificar la regla del tercero', () => {
    const original = rules();
    const result = reviewMekanoDocument(
      fixture(),
      own,
      settings(),
      original,
      accounts(),
      { classification: 'EXPENSE', account_code: '5195' },
    );
    expect(result.classification).toBe('EXPENSE');
    expect(result.overridden).toBe(true);
    expect(original.get(supplier)?.classification).toBe('MERCHANDISE');
  });
  it('una cuenta inactiva bloquea el documento', () => {
    const account = accounts();
    account.get('5195')!.active = false;
    const result = reviewMekanoDocument(
      fixture(),
      own,
      settings(),
      rules(),
      account,
      { classification: 'EXPENSE', account_code: '5195' },
    );
    expect(result.issues).toContain(
      'Selecciona una cuenta activa para este gasto.',
    );
  });
  it('rechaza documentos ajenos a la empresa', () => {
    expect(
      reviewMekanoDocument(
        fixture(),
        '999999999',
        settings(),
        rules(),
        accounts(),
      ).issues,
    ).toContain(
      'El emisor y receptor no permiten identificar la operación de esta empresa.',
    );
  });
  it('bloquea una referencia tributaria no configurada', () => {
    const cfg = settings();
    delete (cfg.taxReferences as Record<string, string>)['01:5'];
    expect(
      reviewMekanoDocument(fixture(), own, cfg, rules(), accounts()).issues,
    ).toContain('Configura la referencia para 01:5.');
  });
  it('no confunde ventas con compras ni sus referencias', () => {
    const src = fixture();
    [src.detail.issuer, src.detail.buyer] = [
      src.detail.buyer,
      src.detail.issuer,
    ];
    const result = reviewMekanoDocument(
      src,
      own,
      settings(),
      rules(),
      accounts(),
    );
    expect(result.issues).toEqual([]);
    expect(result.documentType).toBe('FVEC');
    expect(result.rows[0]).toMatchObject({
      reference: 'VENTA19',
      quantityIn: 1,
      quantityOut: 0,
    });
  });
  it('una nota crédito recibida conserva cantidades fijas y requiere un tipo configurado', () => {
    const src = fixture();
    src.detail.documentKind = 'CREDIT_NOTE';
    const cfg = settings();
    cfg.documentTypes.purchaseCredit = 'NCC';
    const result = reviewMekanoDocument(src, own, cfg, rules(), accounts());
    expect(result.issues).toEqual([]);
    expect(result.rows[0]).toMatchObject({ quantityIn: 1, quantityOut: 0 });
  });
  it('un documento soporte emitido representa una entrada y no una venta', () => {
    const src = fixture();
    src.detail.documentKind = 'SUPPORT_DOCUMENT';
    [src.detail.issuer, src.detail.buyer] = [
      src.detail.buyer,
      src.detail.issuer,
    ];
    const result = reviewMekanoDocument(
      src,
      own,
      settings(),
      rules(),
      accounts(),
    );
    expect(result.documentType).toBe('DSE1');
    expect(result.rows[0]).toMatchObject({
      reference: 'PROD_19',
      quantityIn: 1,
      quantityOut: 0,
    });
  });
  it('los documentos antiguos sin tipo requieren confirmación individual', () => {
    const src = fixture();
    src.detail.documentKind = null;
    expect(
      reviewMekanoDocument(
        src,
        own,
        settings(),
        rules(),
        accounts(),
      ).issues.join(' '),
    ).toContain('Confirma el tipo');
    const result = reviewMekanoDocument(
      src,
      own,
      settings(),
      rules(),
      accounts(),
      {
        classification: 'MERCHANDISE',
        account_code: null,
        document_kind: 'INVOICE',
      },
    );
    expect(result.issues).toEqual([]);
  });
  it('distribuye descuentos y recargos generales una sola vez', () => {
    const src = fixture();
    src.detail.discount = 20;
    src.detail.surcharge = 4;
    src.detail.total = 208;
    const result = reviewMekanoDocument(
      src,
      own,
      settings(),
      rules(),
      accounts(),
    );
    expect(result.issues).toEqual([]);
    expect(result.rows.map((r) => r.value)).toEqual([111, 97]);
  });
  it('con valores sin impuesto conserva la base y deja el cálculo a Mekano', () => {
    const cfg = settings();
    cfg.valuesIncludeTax = false;
    const result = reviewMekanoDocument(
      fixture(),
      own,
      cfg,
      rules(),
      accounts(),
    );
    expect(result.issues).toEqual([]);
    expect(result.rows.map((r) => r.value)).toEqual([100, 100]);
  });
  it('bloquea la exportación si faltan impuestos por línea', () => {
    const src = fixture();
    src.detail.items[0].taxes = [];
    src.detail.items[0].ivaAmount = null;
    src.detail.items[0].ivaPercentage = null;
    expect(
      reviewMekanoDocument(src, own, settings(), rules(), accounts()).issues,
    ).toContain(
      'Los impuestos por línea no coinciden con los impuestos del documento.',
    );
  });
  it('no inventa la tarifa de un impuesto sin porcentaje', () => {
    const item = fixture().detail.items[0];
    item.taxes![0].percentage = null;
    expect(mekanoTaxSignature(item)).toBe('UNKNOWN');
  });
  it('rechaza fechas imposibles y monedas extranjeras', () => {
    const src = fixture();
    src.detail.issueDate = '2026-02-30';
    src.detail.currency = 'USD';
    const result = reviewMekanoDocument(
      src,
      own,
      settings(),
      rules(),
      accounts(),
    );
    expect(result.issues).toContain(
      'El documento no tiene una fecha de emisión válida.',
    );
    expect(result.issues.join(' ')).toContain('moneda extranjera');
  });
  it('las retenciones exigen confirmar el cálculo en Mekano', () => {
    const src = fixture();
    src.detail.withholdings = [
      { dianTaxCode: '06', name: 'Retención', percentage: 2.5, amount: 5 },
    ];
    expect(
      reviewMekanoDocument(
        src,
        own,
        settings(),
        rules(),
        accounts(),
      ).issues.join(' '),
    ).toContain('retenciones');
    const cfg = settings();
    cfg.withholdingsInMekano = true;
    expect(
      reviewMekanoDocument(src, own, cfg, rules(), accounts()).issues,
    ).toEqual([]);
  });
  it('no acepta parámetros mal tipados ni referencias con SQL', () => {
    expect(() =>
      validateMekanoSettings({ ...settings(), blocked: 'false' }),
    ).toThrow('selecciona sí o no');
    expect(() =>
      validateMekanoSettings({
        ...settings(),
        taxReferences: { '01:19': "X');DELETE" },
      }),
    ).toThrow('usa letras');
    expect(() => validateMekanoSettings(settings())).not.toThrow();
  });
});

it.each([null, '2026-12-25', '2028-01-01', 'invalid'])('uses invoice date plus 30 days regardless of the original due date: %s', dueDate => {
  const src=fixture();src.detail.dueDate=dueDate;
  const result=reviewMekanoDocument(src,own,settings(),rules(),accounts());
  expect(result.dueDate).toBe('2027-01-24');expect(result.issueDate).toBe('2026-12-25');expect(result.issues).toEqual([]);
});
it('forces the confirmed fixed settings even if older values were submitted',()=>{
  expect(validateMekanoSettings({...settings(),seller:'OLD',costCenter:'C9',userCode:'OLD'})).toMatchObject({seller:'NA',costCenter:'C1',userCode:'SUPERVISOR'});
});
