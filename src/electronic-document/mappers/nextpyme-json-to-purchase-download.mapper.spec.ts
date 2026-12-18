import { DOWNLOAD_JSON } from './nextpyme-json-download.fixture';
import { mapNextPymeJsonToPurchaseDownload as map } from './nextpyme-json-to-purchase-download.mapper';

it('maps the supplied JSON structure without losing products, rates or liquor taxes', () => {
  const result = map(structuredClone(DOWNLOAD_JSON), 'saved', 'a'.repeat(96));
  expect(result).toMatchObject({
    id: 'saved',
    invoiceNumber: 'TEST123',
    issueDate: '2024-12-31',
    total: 126000,
    subtotal: 99268.92,
    taxExclusiveAmount: 96268.92,
    isCreditPayment: false,
  });
  expect(result.issuer).toMatchObject({
    documentNumber: '900555111',
    cityName: 'Ciudad',
    departmentName: 'Departamento',
  });
  expect(result.buyer.documentNumber).toBe('900123456');
  expect(result.items).toHaveLength(7);
  expect(result.iva).toBeCloseTo(17183.08, 2);
  expect(
    result.taxes
      .filter((row) => row.dianTaxCode === '01')
      .map((row) => row.percentage),
  ).toEqual([19, 5]);
  expect(result.taxes.filter((row) => row.type === 'ICLicores')).toHaveLength(
    4,
  );
  expect(result.items[1]).toMatchObject({
    quantity: 6,
    unitValue: 4932.636,
    total: 29595.82,
    ivaAmount: 5623.2,
    ivaPercentage: 19,
  });
  expect(result.items[1].taxes).toContainEqual(
    expect.objectContaining({
      dianTaxCode: 'ZZ',
      type: 'ICLicores',
      amount: 4781,
    }),
  );
  expect(result.dianQrText).toContain('HorFac: 15:51:03-05:00');
});

it('keeps discounts, surcharges and withholdings separate from taxes', () => {
  const data = structuredClone(DOWNLOAD_JSON);
  data.invoice_lines[0].allowance_charges = [
    { charge_indicator: false, amount: '10' },
    { charge_indicator: true, amount: '5' },
  ];
  data.with_holding_tax_totals = [
    {
      tax_code: '06',
      tax_name: 'ReteFuente',
      tax_amount: '150',
      percent: '2.5',
      amount: '6000',
    },
  ];
  const result = map(data, 'saved', 'cufe');
  expect(result.items[0]).toMatchObject({ discount: 10, surcharge: 5 });
  expect(result.withholdings).toEqual([
    { dianTaxCode: '06', name: 'ReteFuente', percentage: 2.5, amount: 150 },
  ]);
});

it.each(['uuid', 'cufe', 'qr_cufe'])(
  'rejects a different provider %s',
  (key) => {
    expect(() =>
      map({ ...DOWNLOAD_JSON, [key]: 'other' }, 'saved', 'expected'),
    ).toThrow('CUFE');
  },
);

it.each([undefined, 'invalid', Infinity])(
  'rejects missing or invalid totals (%s)',
  (value) => {
    const data = structuredClone(DOWNLOAD_JSON);
    data.legal_monetary_totals.payable_amount = value;
    expect(() => map(data, 'saved', 'cufe')).toThrow();
  },
);

it('rejects incomplete product data instead of silently storing a partial invoice', () => {
  const data = structuredClone(DOWNLOAD_JSON);
  delete data.invoice_lines[0].invoiced_quantity;
  expect(() => map(data, 'saved', 'cufe')).toThrow();
  data.invoice_lines = [];
  expect(() => map(data, 'saved', 'cufe')).toThrow();
});
