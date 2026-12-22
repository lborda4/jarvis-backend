import { HttpService } from '@nestjs/axios';
import { BadGatewayException, BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const TRM_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';
const REFERENCE_URL = 'https://api.frankfurter.dev/v2/rate';
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

export interface JarvisExchangeRate {
  currency: string;
  quoteCurrency: 'COP';
  rate: number;
  requestedDate: string;
  validFrom: string;
  validTo: string;
  kind: 'TRM' | 'REFERENCE' | 'IDENTITY';
  source: string;
  sourceUrl: string;
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

@Injectable()
export class JarvisExchangeRateService {
  private readonly cache = new Map<string, { expires: number; value: JarvisExchangeRate }>();
  private readonly pending = new Map<string, Promise<JarvisExchangeRate>>();

  constructor(private readonly http: HttpService) {}

  async lookup(rawCurrency: unknown, rawDate?: unknown): Promise<JarvisExchangeRate> {
    const currency = typeof rawCurrency === 'string' ? rawCurrency.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Selecciona una moneda válida.');
    const date = rawDate === undefined
      ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date()) : rawDate;
    if (!calendarDate(date)) throw new BadRequestException('La fecha debe ser válida y tener formato AAAA-MM-DD.');
    if (currency === 'COP') return {
      currency, quoteCurrency: 'COP', rate: 1, requestedDate: date, validFrom: date, validTo: date,
      kind: 'IDENTITY', source: 'COP', sourceUrl: '',
    };
    const key = `${currency}:${date}`;
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const request = this.load(currency, date).then(value => {
      // Bound the cache of user-selected dates without keeping timers alive.
      for (const [entryKey, entry] of this.cache)
        if (entry.expires <= Date.now()) this.cache.delete(entryKey);
      if (this.cache.size >= MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async load(currency: string, date: string): Promise<JarvisExchangeRate> {
    const isTrm = currency === 'USD';
    let data: unknown;
    try {
      const response = await firstValueFrom(this.http.get<unknown>(
        isTrm ? TRM_URL : `${REFERENCE_URL}/${currency.toLowerCase()}/cop`,
        {
          params: isTrm ? {
            $where: `vigenciadesde <= '${date}T00:00:00.000' AND vigenciahasta >= '${date}T00:00:00.000'`,
            $order: 'vigenciadesde DESC', $limit: 1,
          } : { date },
          timeout: 10_000,
        },
      ));
      data = response.data;
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if ([404, 422].includes(status ?? 0))
        throw new NotFoundException(`No hay una tasa disponible para ${currency} en la fecha seleccionada.`);
      throw new ServiceUnavailableException('No fue posible consultar la tasa de cambio. Intenta nuevamente.');
    }
    if (isTrm && Array.isArray(data) && data.length === 0)
      throw new NotFoundException('Todavía no hay una TRM publicada para la fecha seleccionada.');
    const row = (isTrm ? (Array.isArray(data) ? data[0] : null) : data) as Record<string, unknown> | null;
    const from = typeof row?.[isTrm ? 'vigenciadesde' : 'date'] === 'string'
      ? String(row[isTrm ? 'vigenciadesde' : 'date']).slice(0, 10) : '';
    const to = isTrm && typeof row?.vigenciahasta === 'string' ? row.vigenciahasta.slice(0, 10) : from;
    const rawRate = row?.[isTrm ? 'valor' : 'rate'];
    const rate = typeof rawRate === 'string' || typeof rawRate === 'number' ? Number(rawRate) : NaN;
    if (!row || !Number.isFinite(rate) || rate <= 0 || !calendarDate(from) || !calendarDate(to) ||
      from > to || from > date || (isTrm && (to < date || row.unidad !== 'COP')) ||
      (!isTrm && (String(row.base).toUpperCase() !== currency || String(row.quote).toUpperCase() !== 'COP')))
      throw new BadGatewayException('La fuente devolvió una tasa de cambio inválida para la fecha seleccionada.');
    return {
      currency, quoteCurrency: 'COP', rate, requestedDate: date, validFrom: from, validTo: to,
      kind: isTrm ? 'TRM' : 'REFERENCE',
      source: isTrm ? 'Superintendencia Financiera · Datos Abiertos' : 'Frankfurter',
      sourceUrl: isTrm ? TRM_URL : 'https://frankfurter.dev/',
    };
  }
}
