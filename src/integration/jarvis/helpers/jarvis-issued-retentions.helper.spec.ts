import { jarvisIssuedNetPayable, jarvisIssuedRetentions } from './jarvis-issued-retentions.helper';

it('descuenta ReteIVA del IVA, igual que la factura TIMP-2242', () => {
  expect(jarvisIssuedNetPayable('1935000.02', {
    items: [{ description: 'Servicio', quantity: 1, unitValue: 1626050.44, taxAmount: 308949.58 }],
    retentions: [{ id: 6, type: 'ReteIVA', percentage: 15 }],
  })).toBe('1888657.58');
});

it('combina retenciones generales y por línea con descuentos y ReteICA por mil', () => {
  const request = {
    items: [{ description: 'A', quantity: 2, unitValue: 100000, discount: 10000, taxAmount: 36100, retention: { id: 5, type: 'ReteFuente', percentage: 2.5 } }],
    discountAmount: 10000,
    retentions: [{ id: 6, type: 'ReteIVA', percentage: 15 }, { id: 7, type: 'ReteICA', percentage: 9.66 }],
  };
  expect(jarvisIssuedRetentions(request).map(retention => retention.amount)).toEqual([5415, 1738.8, 4750]);
  expect(jarvisIssuedNetPayable('216100', request)).toBe('204196.20');
});

it.each([null, undefined, { items: [] }, { items: [], retentions: null }])('mantiene el total histórico sin retenciones: %j', request => {
  expect(jarvisIssuedNetPayable('119000', request as never)).toBe('119000.00');
});

it('conserva cero como un neto válido', () => {
  expect(jarvisIssuedNetPayable('100', { items: [{ description: 'A', quantity: 1, unitValue: 100, retention: { id: 5, type: 'ReteFuente', percentage: 100 } }] })).toBe('0.00');
});

it('redondea cada retención antes de sumar como la emisión', () => {
  expect(jarvisIssuedNetPayable('0.06', { items: [1, 2].map(() => ({ description: 'A', quantity: 1, unitValue: 0.03, retention: { id: 5, type: 'ReteFuente', percentage: 50 } })) })).toBe('0.02');
});
