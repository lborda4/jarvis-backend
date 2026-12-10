/** Colombian NIT check digit, modulo 11; receives the NIT without its DV. */
export function jarvisNitCheckDigit(nit: string): string | null {
  if (!/^[0-9]{1,15}$/.test(nit)) return null;
  const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const sum = [...nit].reverse().reduce((total, digit, index) => total + Number(digit) * weights[index], 0);
  const remainder = sum % 11;
  return String(remainder < 2 ? remainder : 11 - remainder);
}
