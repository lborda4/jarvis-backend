import { of, throwError } from 'rxjs';
import { Logger } from '@nestjs/common';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { parseJarvisCertificateTerm } from './jarvis-certificate-term';

const response = (expiration_date = '2023-12-06 14:59:06') => ({ success: true, certificates: [{ name: 'example.p12', password: 'ignored-p12-secret', expiration_date }] });

it('deriva un año calendario antes del vencimiento en Colombia y no retiene datos del certificado', () => {
  const result = parseJarvisCertificateTerm(response(), new Date('2026-11-19T12:00:00Z'));
  expect(result).toEqual({ startsAt: '2022-12-06T19:59:06.000Z', endsAt: '2023-12-06T19:59:06.000Z', checkedAt: '2026-11-19T12:00:00.000Z' });
  expect(JSON.stringify(result)).not.toContain('ignored-p12-secret');
  expect(JSON.stringify(result)).not.toContain('example.p12');
});

it('ajusta el 29 de febrero al 28 al restar un año y elige el certificado con vencimiento más reciente', () => {
  const payload = response('2028-02-29 23:30:00');
  payload.certificates.unshift(response().certificates[0]);
  const result = parseJarvisCertificateTerm(payload);
  expect(result.startsAt).toBe('2027-03-01T04:30:00.000Z');
  expect(result.endsAt).toBe('2028-03-01T04:30:00.000Z');
});

it.each([null, { success: false, certificates: [] }, { success: true, certificates: [] }, response('2026-02-30 10:00:00'), response('2026-12-01 25:00:00'), response('invalid')])('rechaza respuestas sin un vencimiento válido: %j', payload => {
  expect(() => parseJarvisCertificateTerm(payload)).toThrow('vencimiento válida');
});

it('consulta por GET el NIT indicado y devuelve solo las fechas', async () => {
  const http = { get: jest.fn().mockReturnValue(of({ status: 200, data: response() })) };
  const config = { get: jest.fn((key: string) => key === 'nextPyme.baseUrl' ? 'https://example.test/api/ubl2.1' : undefined) };
  const client = new NextPymeApiClient(http as never, config as never);
  expect((await client.getCertificateTerm('902086460-1', 'company-token')).endsAt).toBe('2023-12-06T19:59:06.000Z');
  expect(http.get).toHaveBeenCalledTimes(1);
  expect(http.get).toHaveBeenCalledWith('https://example.test/api/ubl2.1/certificates-listing/902086460', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer company-token', Accept: 'application/json', 'Content-Type': 'application/json' }) }));
  http.get.mockReturnValueOnce(throwError(() => new Error('private remote body and token')));
  await expect(client.getCertificateTerm('902086460', 'company-token')).rejects.toThrow('No se pudo consultar');
  http.get.mockReturnValueOnce(of({ status: 401, data: response() }));
  await expect(client.getCertificateTerm('902086460', 'company-token')).rejects.toThrow('No se pudo consultar');
});

it('logs certificate failure status and stage without tokens, response bodies or P12 secrets', async () => {
  const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  try {
    const http = { get: jest.fn() };
    const config = { get: jest.fn((key: string) => key === 'nextPyme.baseUrl' ? 'https://example.test/api/ubl2.1' : undefined) };
    const client = new NextPymeApiClient(http as never, config as never);
    for (const [status, reason] of [[401, 'http-error'], [404, 'http-error'], [200, 'invalid-certificate']] as const) {
      http.get.mockReturnValueOnce(of({ status, data: { success: true, certificates: [], password: 'p12-secret' } }));
      await expect(client.getCertificateTerm('902086460', 'private-token')).rejects.toThrow();
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('[certificate] nit=902086460 status=' + status + ' reason=' + reason));
      if (reason === 'invalid-certificate') expect(log).toHaveBeenLastCalledWith(expect.stringContaining('detail='));
    }
    http.get.mockReturnValueOnce(throwError(() => new Error('private-network-response')));
    await expect(client.getCertificateTerm('902086460', 'private-token')).rejects.toThrow();
    expect(log).toHaveBeenLastCalledWith('[certificate] nit=902086460 status=none reason=network-error');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/p12-secret|private-token|private-network-response/);
  } finally { log.mockRestore(); }
});

it('normalizes the selected company NIT and sends only its exact stored token', async () => {
  const http = { get: jest.fn().mockReturnValue(of({ status: 200, data: response() })) };
  const config = { get: jest.fn(() => 'https://example.test/api/ubl2.1') };
  await new NextPymeApiClient(http as never, config as never).getCertificateTerm('900.123.456-7', ' customer-token-7442 ');
  expect(http.get).toHaveBeenCalledWith('https://example.test/api/ubl2.1/certificates-listing/900123456', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer customer-token-7442' }) }));
});

it.each([[401, 'AUTHORIZATION'], [403, 'AUTHORIZATION'], [404, 'NOT_FOUND'], [503, 'HTTP_ERROR'], [200, 'INVALID_RESPONSE']])('distinguishes provider status %s as %s without exposing its body', async (status, certificateReason) => {
  const http = { get: jest.fn().mockReturnValue(of({ status, data: { success: true, certificates: [], password: 'private-p12' } })) };
  const config = { get: jest.fn(() => 'https://example.test/api/ubl2.1') };
  try { await new NextPymeApiClient(http as never, config as never).getCertificateTerm('900123456', 'private-company-token'); throw new Error('Expected failure'); }
  catch (error) {
    const result = error as { getResponse: () => unknown };
    expect(result.getResponse()).toMatchObject({ certificateReason, upstreamStatus: status });
    expect(JSON.stringify(result.getResponse())).not.toMatch(/private-p12|private-company-token/);
  }
});

it('identifies the observed HTTP 200 success:false response as a provider rejection, not a parsing or token error', async () => {
  const http = { get: jest.fn().mockReturnValue(of({ status: 200, data: { success: false, message: 'private-unrecognized-message' } })) };
  const config = { get: jest.fn(() => 'https://example.test/api/ubl2.1') };
  try { await new NextPymeApiClient(http as never, config as never).getCertificateTerm('901434121', 'company-token-7442'); throw new Error('Expected failure'); }
  catch (error) { expect((error as { getResponse: () => unknown }).getResponse()).toMatchObject({ certificateReason: 'PROVIDER_REJECTED', upstreamStatus: 200 }); }
});
