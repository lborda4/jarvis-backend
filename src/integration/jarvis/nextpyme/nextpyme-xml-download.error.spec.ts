import { NextPymeXmlDownloadError, nextpymeRetryAfterMs } from './nextpyme-xml-download.error';

it.each([['120', 120000], [30, 30000], ['0.5', 500], [undefined, 0], ['invalid', 0]])(
  'interpreta Retry-After %s como %s ms', (value, expected) => {
    expect(nextpymeRetryAfterMs(value)).toBe(expected);
  },
);

it('respeta fechas HTTP futuras y descarta fechas vencidas', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  expect(nextpymeRetryAfterMs('Fri, 18 Dec 2026 12:02:00 GMT', now)).toBe(120000);
  expect(nextpymeRetryAfterMs('Fri, 18 Dec 2026 11:59:00 GMT', now)).toBe(0);
});

it.each([404, 408, 429, 500, 502, 503, undefined])('conserva como reintentable el error HTTP %s', status => {
  expect(new NextPymeXmlDownloadError('Fallo', status).retryable).toBe(true);
});
it.each([400, 401, 402, 403, 422])('no repite errores de configuración HTTP %s', status => {
  expect(new NextPymeXmlDownloadError('Fallo', status).retryable).toBe(false);
});
