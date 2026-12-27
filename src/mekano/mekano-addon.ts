import { BadRequestException } from '@nestjs/common';

export function includesMekanoAddon(codes: unknown): boolean {
  if (codes === undefined) return false;
  if (!Array.isArray(codes) || codes.some(code => code !== 'MEKANO_TEMPLATE')) {
    throw new BadRequestException('Selecciona un plan adicional válido.');
  }
  return codes.includes('MEKANO_TEMPLATE');
}
