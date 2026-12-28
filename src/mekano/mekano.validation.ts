import { MEKANO_FIXED_FIELDS as fixed } from './mekano-fixed-fields';
import { BadRequestException } from '@nestjs/common';
import { DEFAULT_MEKANO_SETTINGS, type MekanoSettings } from './mekano.types';

export const mekanoNit = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .split('-')[0]
    .replace(/\D/g, '');
export function mekanoText(
  value: unknown,
  label: string,
  max: number,
  optional = false,
): string {
  if (
    typeof value !== 'string' ||
    (!optional && !value.trim()) ||
    value.trim().length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new BadRequestException(
      `${label}: indica un texto válido de hasta ${max} caracteres.`,
    );
  return value.trim();
}
export function mekanoCode(
  value: unknown,
  label: string,
  max: number,
  optional = false,
): string {
  const result = mekanoText(value, label, max, optional);
  if (result && !/^[A-Za-z0-9_.-]+$/.test(result))
    throw new BadRequestException(
      `${label}: usa letras, números, punto, guion o guion bajo.`,
    );
  return result;
}
export function mekanoBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean')
    throw new BadRequestException(`${label}: selecciona sí o no.`);
  return value;
}
export function validateMekanoSettings(input: unknown): MekanoSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new BadRequestException('Revisa los parámetros de Mekano.');
  const v = input as Record<string, unknown>;
  const documentTypes = v.documentTypes as Record<string, unknown>;
  const taxReferences = v.taxReferences;
  if (
    !documentTypes ||
    typeof documentTypes !== 'object' ||
    Array.isArray(documentTypes) ||
    !taxReferences ||
    typeof taxReferences !== 'object' ||
    Array.isArray(taxReferences)
  )
    throw new BadRequestException(
      'Configura los tipos de documento y referencias por impuesto.',
    );
  const types = { ...DEFAULT_MEKANO_SETTINGS.documentTypes };
  for (const key of Object.keys(types) as (keyof typeof types)[])
    types[key] = mekanoCode(documentTypes[key], `Tipo ${key}`, 5, true);
  const validateRefs = (entries: object): Record<string, string> => {
    const refs: Record<string, string> = {};
    if (Object.keys(entries).length > 100)
      throw new BadRequestException(
        'Configura hasta 100 combinaciones de impuestos.',
      );
    for (const [signature, reference] of Object.entries(entries)) {
      if (
        !/^(NONE|\d{2}:\d+(?:\.\d{1,6})?(?:\|\d{2}:\d+(?:\.\d{1,6})?)*)$/.test(
          signature,
        ) ||
        signature.length > 180
      )
        throw new BadRequestException(
          'La combinación de impuestos no es válida. Usa las combinaciones de la revisión.',
        );
      refs[signature] = mekanoCode(reference, 'Referencia por impuesto', 20);
    }
    return refs;
  };
  if (
    !v.salesTaxReferences ||
    typeof v.salesTaxReferences !== 'object' ||
    Array.isArray(v.salesTaxReferences)
  )
    throw new BadRequestException('Configura las referencias de venta.');
  return {
    configured: true,
    prefix: mekanoCode(v.prefix, 'Prefijo', 5, true),
    warehouse: mekanoCode(v.warehouse, 'Bodega', 5),
    costCenter: fixed.costCenter,
    bankCode: mekanoCode(v.bankCode, 'Banco', 15),
    seller: fixed.seller,
    userCode: fixed.userCode,
    scenario: mekanoCode(v.scenario, 'Escenario', 10),
    blocked: mekanoBoolean(v.blocked, 'Bloqueado'),
    valuesIncludeTax: mekanoBoolean(
      v.valuesIncludeTax,
      'Valores con impuestos',
    ),
    withholdingsInMekano: mekanoBoolean(
      v.withholdingsInMekano,
      'Retenciones en Mekano',
    ),
    documentTypes: types,
    taxReferences: validateRefs(taxReferences),
    salesTaxReferences: validateRefs(v.salesTaxReferences),
  };
}
