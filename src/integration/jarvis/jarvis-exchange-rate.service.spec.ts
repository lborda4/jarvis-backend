import { BadGatewayException, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { of, Subject, throwError } from 'rxjs';
import { JarvisExchangeRateService } from './jarvis-exchange-rate.service';

const trm = { valor: '4050.25', unidad: 'COP', vigenciadesde: '2026-09-05T00:00:00.000', vigenciahasta: '2026-09-07T00:00:00.000' };
const reference = { base: 'EUR', quote: 'COP', rate: 4700.125, date: '2026-09-04' };
function fixture(data: unknown = [trm]) {
  const get = jest.fn().mockReturnValue(of({ data }));
  return { get, service: new JarvisExchangeRateService({ get } as never) };
}

it('consulta el rango de vigencia y devuelve la TRM oficial del domingo, sin tomar la última publicada', async () => {
  const { get, service } = fixture();
  expect(await service.lookup(' usd ', '2026-09-06')).toMatchObject({
    currency: 'USD', quoteCurrency: 'COP', rate: 4050.25, kind: 'TRM',
    requestedDate: '2026-09-06', validFrom: '2026-09-05', validTo: '2026-09-07',
  });
  expect(get).toHaveBeenCalledWith('https://www.datos.gov.co/resource/32sa-8pi3.json', expect.objectContaining({
    params: expect.objectContaining({ $where: "vigenciadesde <= '2026-09-06T00:00:00.000' AND vigenciahasta >= '2026-09-06T00:00:00.000'" }),
    timeout: 10_000,
  }));
});

it('distingue la referencia de otra moneda y conserva la fecha real publicada', async () => {
  const { get, service } = fixture(reference);
  expect(await service.lookup('EUR', '2026-09-06')).toMatchObject({
    currency: 'EUR', rate: 4700.125, kind: 'REFERENCE', source: 'Frankfurter', validFrom: '2026-09-04',
  });
  expect(get).toHaveBeenCalledWith('https://api.frankfurter.dev/v2/rate/eur/cop', expect.objectContaining({ params: { date: '2026-09-06' } }));
});

it('no consulta proveedores para pesos colombianos', async () => {
  const { get, service } = fixture();
  expect(await service.lookup('COP', '2026-09-06')).toMatchObject({ rate: 1, kind: 'IDENTITY' });
  expect(get).not.toHaveBeenCalled();
});

it.each([
  ['USD', '2026-02-30'], ['USD', "2026-09-06' OR 1=1"], ['USD', ''],
  ['../../USD', '2026-09-06'], [undefined, '2026-09-06'], ['USD', ['2026-09-06']],
])('rechaza parámetros inválidos antes de llamar al proveedor: %j %j', async (currency, date) => {
  const { get, service } = fixture();
  await expect(service.lookup(currency, date)).rejects.toBeInstanceOf(BadRequestException);
  expect(get).not.toHaveBeenCalled();
});

it('no sustituye una fecha sin TRM por la de otro día', async () => {
  const { get, service } = fixture([]);
  await expect(service.lookup('USD', '2026-09-06')).rejects.toBeInstanceOf(NotFoundException);
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([
  [{ ...trm, valor: 'NaN' }], [{ ...trm, valor: 0 }], [{ ...trm, valor: true }],
  [{ ...trm, vigenciadesde: '2026-09-07T00:00:00.000' }],
  [{ ...trm, vigenciahasta: '2026-09-05T00:00:00.000' }], [{ ...trm, unidad: 'USD' }], null,
].map(data => ({ data })))('rechaza valores y vigencias incorrectos del proveedor', async ({ data }) => {
  const { service } = fixture(data);
  await expect(service.lookup('USD', '2026-09-06')).rejects.toBeInstanceOf(BadGatewayException);
});

it('rechaza una tasa invertida o correspondiente a otra moneda', async () => {
  const { service } = fixture({ ...reference, base: 'COP', quote: 'EUR' });
  await expect(service.lookup('EUR', '2026-09-06')).rejects.toBeInstanceOf(BadGatewayException);
});

it('comparte solicitudes simultáneas y almacena el resultado por moneda y fecha', async () => {
  const { get, service } = fixture();
  const response = new Subject<{ data: unknown }>();
  get.mockReturnValue(response);
  const first = service.lookup('USD', '2026-09-06');
  const second = service.lookup('USD', '2026-09-06');
  response.next({ data: [trm] });
  expect(await first).toEqual(await second);
  await service.lookup('USD', '2026-09-06');
  expect(get).toHaveBeenCalledTimes(1);
  get.mockReturnValue(of({ data: [trm] }));
  await service.lookup('USD', '2026-09-07');
  expect(get).toHaveBeenCalledTimes(2);
});

it('permite reintentar tras una falla sin almacenar errores', async () => {
  const { get, service } = fixture();
  get.mockReturnValueOnce(throwError(() => new Error('timeout')));
  await expect(service.lookup('USD', '2026-09-06')).rejects.toBeInstanceOf(ServiceUnavailableException);
  expect(await service.lookup('USD', '2026-09-06')).toMatchObject({ rate: 4050.25 });
});

it('usa la fecha de Colombia cuando se omite la fecha', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-09-07T02:00:00Z'));
  try {
    expect(await fixture().service.lookup('USD')).toMatchObject({ requestedDate: '2026-09-06' });
  } finally { jest.useRealTimers(); }
});
