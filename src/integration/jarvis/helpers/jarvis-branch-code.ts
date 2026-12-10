import { BadRequestException } from '@nestjs/common';
export function jarvisBranchCode(value: unknown, fallback = 0): number {
  const branch = value === undefined ? fallback : value;
  if (typeof branch !== 'number' || !Number.isSafeInteger(branch) || branch < 0 || branch > 2147483647)
    throw new BadRequestException('La sucursal debe ser un número entero entre 0 y 2147483647.');
  return branch;
}
