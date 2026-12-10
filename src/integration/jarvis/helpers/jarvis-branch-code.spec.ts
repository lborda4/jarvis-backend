import { jarvisBranchCode } from './jarvis-branch-code';
it('usa sucursal cero por defecto y conserva los enteros válidos', () => {
  expect(jarvisBranchCode(undefined)).toBe(0);
  expect(jarvisBranchCode(undefined, 7)).toBe(7);
  expect(jarvisBranchCode(0)).toBe(0);
  expect(jarvisBranchCode(2147483647)).toBe(2147483647);
});
it.each([-1, 1.5, NaN, Infinity, null, '1', true, 2147483648])('rechaza la sucursal inválida %j', value => {
  expect(() => jarvisBranchCode(value)).toThrow('La sucursal debe ser un número entero');
});
