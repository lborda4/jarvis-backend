import { certificateResponseDiagnostic } from './nextpyme-certificate-diagnostic';

it('reports the certificate date and response shape without P12 secrets, files, names or arbitrary metadata', () => {
  const payload = { success: true, token: 'private-token', message: 'private-message', certificates: [{ expiration_date: '2027-12-16T14:59:06.000Z', password: 'p12-secret', name: 'private-name.p12', certificate: 'private-base64', other: 'private-other' }] };
  const before = structuredClone(payload);
  const diagnostic = certificateResponseDiagnostic(payload);
  expect(diagnostic.root).toMatchObject({ successType: 'boolean', success: true, certificatesType: 'array', count: 1, sample: [{ dates: { expiration_date: { type: 'string', value: '2027-12-16T14:59:06.000Z' } } }] });
  expect(JSON.stringify(diagnostic)).not.toMatch(/private|p12-secret|password|base64/);
  expect(payload).toEqual(before);
});

it('distinguishes a nested envelope, object instead of a list, and string success', () => {
  expect(certificateResponseDiagnostic({ data: { success: 'true', certificates: { expiration_date: '2027-12-16' } } })).toMatchObject({ root: { certificatesType: 'undefined' }, data: { successType: 'string', success: 'true', certificatesType: 'object', sample: { dates: { expiration_date: { value: '2027-12-16' } } } } });
});

it.each([null, 'private-raw', ['private-array'], { success: 'private-success', certificates: 'private-certificates', expiration_date: 'private-date' }])('never falls back to raw serialization for unexpected responses', payload => {
  expect(JSON.stringify(certificateResponseDiagnostic(payload))).not.toContain('private');
});

it('reports invalid dates by type and length, without logging their content', () => {
  expect(certificateResponseDiagnostic({ success: true, certificates: [{ expiration_date: 'p12-secret' }, { expiration_date: null }, { expiration_date: { password: 'p12-secret' } }] }).root).toMatchObject({ sample: [ { dates: { expiration_date: { type: 'string', length: 10, format: 'unrecognized' } } }, { dates: { expiration_date: { type: 'null' } } }, { dates: { expiration_date: { type: 'object' } } } ] });
});
