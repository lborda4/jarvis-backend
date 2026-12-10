import { jarvisNitCheckDigit } from './jarvis-nit-check-digit';

it.each([['800197268', '4'], ['899999068', '1'], ['890903938', '8'], ['900123456', '8'], ['1016105607', '1'], ['000800197268', '4'], ['0', '0']])('calcula el DV de %s como %s', (nit, dv) => {
  expect(jarvisNitCheckDigit(nit)).toBe(dv);
});
it.each(['', '900.123.456', '900123456-8', 'ABC123', '1234567890123456'])('no inventa un DV para un NIT inválido: %s', nit => {
  expect(jarvisNitCheckDigit(nit)).toBeNull();
});
