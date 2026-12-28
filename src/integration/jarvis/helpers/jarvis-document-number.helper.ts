import { JarvisDocumentType } from '../enums/jarvis-document-type.enum';

/**
 * Normaliza un número de documento (NIT/CC/CE/PA) a solo dígitos y letras,
 * en mayúsculas, sin puntos/guiones/espacios.
 */
export function normalizeJarvisDocumentNumber(value?: string | null): string {
  return (value ?? '')
    .replace(/[^\dA-Za-z]/g, '')
    .trim()
    .toUpperCase();
}

/** Preserve catalog codes rather than silently treating unknown types as NIT. */
export function normalizeJarvisDocumentType(value?: string | null): string {
  const type = String(value ?? '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const aliases: Record<string,string> = { '31':'NIT','13':'CC','22':'CE','41':'PA',RUT:'NIT',CEDULA:'CC','CEDULA DE CIUDADANIA':'CC','CEDULA DE EXTRANJERIA':'CE',EXTRANJERIA:'CE',PASAPORTE:'PA',PP:'PA' };
  return aliases[type] ?? (type || JarvisDocumentType.NIT);
}
