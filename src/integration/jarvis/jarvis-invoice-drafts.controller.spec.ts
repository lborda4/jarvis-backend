import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { JarvisInvoiceDraftsController } from './jarvis-invoice-drafts.controller';
const user = { companyId: 'company-1' } as AuthenticatedUser;
function setup() {
  const query = jest.fn().mockResolvedValue([{ id: 'draft-1' }]);
  const numbering = { reserve: jest.fn(), find: jest.fn() };
  return { query, numbering, controller: new JarvisInvoiceDraftsController({ query } as never, numbering as never) };
}

it('abrir cinco veces solo lee el consecutivo del mismo borrador', async () => {
  const { query, numbering, controller } = setup();
  const reserved = { prefix: 'FE', number: 5, formNumber: 'resolution', status: 'RESERVED' };
  query.mockResolvedValue([{ id: 'draft-1', documentKind: 'ELECTRONIC_INVOICE', state: {} }]);
  numbering.find.mockResolvedValue(reserved);
  for (let open = 0; open < 5; open++) expect((await controller.get(user, 'draft-1')).draft.numbering).toEqual(reserved);
  expect(numbering.find).toHaveBeenCalledTimes(5);
  expect(numbering.reserve).not.toHaveBeenCalled();
  expect(query.mock.calls.every(([sql]) => sql.trim().startsWith('SELECT'))).toBe(true);
});
it('persists incomplete drafts without requiring an invoice sender', async () => {
  const { controller, query } = setup();
  const state = { selectedCustomer: null, lines: [], notes: 'Pendiente' };
  expect(await controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state })).toEqual({ draft: { id: 'draft-1' } });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO jarvis_invoice_drafts'), ['draft-1', 'company-1', 'ELECTRONIC_INVOICE', JSON.stringify(state)]);
  expect(query).toHaveBeenCalledTimes(1);
});
it('conserva una orden de compra parcial al guardar y volver a abrir el borrador', async () => {
  const { controller, query } = setup();
  const purchaseOrder = { prefix: 'OC-', consecutive: '00123', issueDate: '' };
  await controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state: { purchaseOrder } });
  const storedState = JSON.parse(query.mock.calls[0][1][3]);
  query.mockResolvedValue([{ state: storedState }]);
  expect(await controller.get(user, 'draft-1')).toEqual({ draft: { state: { purchaseOrder } } });
});
it('scopes reads and deletes to the authenticated company', async () => {
  const { controller, query } = setup();
  await controller.get(user, 'draft-1');
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('company_id=$2'), ['draft-1', 'company-1']);
  await controller.remove(user, 'draft-1');
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('company_id=$2'), ['draft-1', 'company-1']);
});
it('does not expose a draft from another company', async () => {
  const { controller, query } = setup();
  query.mockResolvedValue([]);
  await expect(controller.get(user, 'draft-1')).rejects.toBeInstanceOf(NotFoundException);
});
it('does not overwrite another company or document type on a colliding id', async () => {
  const { controller, query } = setup();
  query.mockResolvedValue([]);
  await expect(controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state: {} })).rejects.toBeInstanceOf(NotFoundException);
  expect(query.mock.calls[0][0]).toContain('jarvis_invoice_drafts.company_id=EXCLUDED.company_id');
  expect(query.mock.calls[0][0]).toContain('jarvis_invoice_drafts.document_kind=EXCLUDED.document_kind');
});
it('rejects invalid kinds and oversized forms without writing', async () => {
  const { controller, query } = setup();
  await expect(controller.save(user, 'draft-1', { documentKind: 'INVALID', state: {} })).rejects.toBeInstanceOf(BadRequestException);
  await expect(controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state: { notes: 'x'.repeat(1024 * 1024) } })).rejects.toBeInstanceOf(BadRequestException);
  expect(query).not.toHaveBeenCalled();
});
it('protege el archivo binario al volver a guardar los campos del borrador', async () => {
  const { controller, query } = setup();
  await controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state: { notes: 'Cambios', attachment: { name: 'cliente.pdf' }, __attachment: { dataBase64: 'no permitido' } } });
  expect(query.mock.calls[0][0]).toContain("jarvis_invoice_drafts.state->'__attachment'");
  expect(JSON.parse(query.mock.calls[0][1][3])).toEqual({ notes: 'Cambios' });
});
it('devuelve solo los metadatos para reabrir un archivo guardado', async () => {
  const { controller, query } = setup();
  const attachment = { name: 'soporte.pdf', mimeType: 'application/pdf', size: 123 };
  query.mockResolvedValue([{ state: { notes: 'Original' }, attachment }]);
  expect(await controller.get(user, 'draft-1')).toEqual({ draft: { state: { notes: 'Original', attachment } } });
  expect(query.mock.calls[0][0]).toContain("- 'dataBase64'");
});

it('reserva atómicamente el borrador de ventas sin sobrescribir cambios ni envíos previos', async () => {
  const { controller, query } = setup();
  const state = { importSource: 'sales-excel-v1', importReference: 'A', lines: [] };
  const result = await controller.claimSalesImport(user, 'draft-1', { state });
  expect(result.token).toMatch(/^[a-f0-9-]{36}$/);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("NOT state ? 'importDelivery'"), ['draft-1', 'company-1', JSON.stringify(state), result.token]);
  expect(query.mock.calls[0][0]).toContain("state - '__attachment'=$3::jsonb");
  expect(query.mock.calls[0][0]).toContain('SELECT id FROM claimed');
  expect(query.mock.calls[0][0]).toContain("document_kind='ELECTRONIC_INVOICE'");
  query.mockResolvedValue([]);
  await expect(controller.claimSalesImport(user, 'draft-1', { state })).rejects.toBeInstanceOf(ConflictException);
});

it('confirma solo el intento reservado en la empresa y protege su estado y eliminación', async () => {
  const { controller, query } = setup();
  const token = '12345678-1234-4234-8234-123456789abc';
  await controller.completeSalesImport(user, 'draft-1', { token, invoiceId: 'history-id' });
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining("state->'importDelivery'->>'claimToken'=$3"), ['draft-1', 'company-1', token, 'history-id']);
  expect(query.mock.calls[0][0]).toContain('SELECT id FROM completed');
  await controller.save(user, 'draft-1', { documentKind: 'ELECTRONIC_INVOICE', state: {} });
  expect(query.mock.calls[1][0]).toContain("jarvis_invoice_drafts.state ? 'importDelivery'");
  await controller.remove(user, 'draft-1');
  expect(query.mock.calls[2][0]).toContain("state ? 'importDelivery'");
  expect(query.mock.calls[2][0]).toContain('SELECT id FROM deleted');
  query.mockResolvedValue([]);
  await expect(controller.completeSalesImport(user, 'draft-1', { token })).rejects.toBeInstanceOf(ConflictException);
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'draft-1' }]);
  await expect(controller.remove(user, 'draft-1')).rejects.toBeInstanceOf(ConflictException);
  query.mockResolvedValue([]);
  await expect(controller.remove(user, 'missing')).resolves.toEqual({ deleted: true });
});

describe('explicit support-document retry confirmation', () => {
  it.each([undefined, null, {}, { confirmedNotSent: false }, { confirmedNotSent: 'true' }])('requires an explicit boolean confirmation: %p', async body => {
    const { controller, query } = setup();
    await expect(controller.confirmSupportNotSent(user, 'draft-1', body as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(query).not.toHaveBeenCalled();
  });
  it('reopens the same support reservation and records the authenticated user atomically', async () => {
    const { controller, query, numbering } = setup();
    expect(await controller.confirmSupportNotSent({ ...user, userId: 'user-1' }, 'draft-1', { confirmedNotSent: true })).toEqual({ reopened: true });
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(['draft-1', 'company-1', 'user-1']);
    for (const guard of ["r.status='UNCERTAIN'", "r.document_kind='SUPPORT_DOCUMENT'", 'r.company_id=$2', 'r.history_id IS NULL', 'NOT EXISTS (SELECT 1 FROM jarvis_sales_invoices', '__supportRetryConfirmations', 'JOIN recorded']) expect(sql).toContain(guard);
    expect(numbering.reserve).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('refuses rows not reopened by the guarded update, including accepted, sending or foreign-company drafts', async () => {
    const { controller, query } = setup(); query.mockResolvedValue([]);
    await expect(controller.confirmSupportNotSent(user, 'draft-1', { confirmedNotSent: true })).rejects.toBeInstanceOf(ConflictException);
  });
  it('preserves the retry audit on later saves and discards a client-supplied audit', async () => {
    const { controller, query } = setup();
    await controller.save(user, 'draft-1', { documentKind: 'SUPPORT_DOCUMENT', state: { notes: 'Corregido', __supportRetryConfirmations: [{ userId: 'forged' }] } });
    expect(JSON.parse(query.mock.calls[0][1][3])).toEqual({ notes: 'Corregido' });
    expect(query.mock.calls[0][0]).toContain("jsonb_build_object('__supportRetryConfirmations',jarvis_invoice_drafts.state->'__supportRetryConfirmations')");
  });
});
