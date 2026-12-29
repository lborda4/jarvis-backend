import { BadRequestException } from '@nestjs/common';
import type { JarvisDocumentExchangeRateDto } from '../dto/jarvis-document-exchange-rate.dto';

/** NextPyme generates PaymentExchangeRate from these root fields; amounts are not converted here. */
export function supportDocumentExchangeRate(currency: string, currencyId: number | null, value?: JarvisDocumentExchangeRateDto) {
  if (currency.trim().toUpperCase() === 'COP') return {};
  if (!Number.isSafeInteger(currencyId) || currencyId! <= 0) throw new BadRequestException('No se encontró la moneda del documento en el catálogo de NextPyme.');
  const date = value?.date;
  if (!value || typeof value.currency !== 'string' || value.currency.trim().toUpperCase() !== currency.trim().toUpperCase() || typeof value.rate !== 'number' || !Number.isFinite(value.rate) || value.rate <= 0 || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new BadRequestException('Indica una tasa de cambio positiva y su fecha para la moneda del documento soporte.');
  }
  return { idcurrency: String(currencyId), calculationrate: String(value.rate), calculationratedate: date };
}
