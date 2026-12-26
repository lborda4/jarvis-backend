import { NotFoundException } from '@nestjs/common';
import { JarvisInvoiceHistoryService } from './jarvis-invoice-history.service';
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';

const invoice = { id: 'invoice', prefix: 'FE', number: '1', cufe: 'original', documentKind: JarvisResolutionKind.ELECTRONIC_INVOICE };
function setup(document: unknown = invoice, notes: unknown[] = []) {
  const repository = { findOne: jest.fn().mockResolvedValue(document), query: jest.fn().mockResolvedValue(notes) };
  return { repository, service: new JarvisInvoiceHistoryService(repository as never) };
}

it.each([
  [[], 'NONE'], [['CREDIT_NOTE'], 'CREDIT_NOTE'], [['DEBIT_NOTE'], 'DEBIT_NOTE'], [['CREDIT_NOTE', 'DEBIT_NOTE'], 'CREDIT_AND_DEBIT'],
])('devuelve las notas emitidas %j de la factura visualizada', async (kinds, status) => {
  const notes = (kinds as string[]).map((kind, i) => ({ id: String(i), kind, prefix: kind === 'CREDIT_NOTE' ? 'NC' : 'ND', number: '1', referenceUuid: 'ORIGINAL' }));
  const { repository, service } = setup(invoice, notes);
  const result = await service.adjustments(' company ', 'invoice');
  expect(result.adjustmentStatus).toBe(status);
  expect(repository.findOne).toHaveBeenCalledWith({ where: { companyId: 'company', id: 'invoice' }, select: { id: true, prefix: true, number: true, cufe: true, documentKind: true } });
  expect(repository.query.mock.calls[0][1]).toEqual(['company', ['original'], []]);
  expect(repository.query.mock.calls[0][0]).not.toContain('jarvis_invoice_drafts');
});

it('consulta exclusivamente notas de ajuste para documento soporte y las indica como crédito', async () => {
  const document = { ...invoice, prefix: 'DS', documentKind: JarvisResolutionKind.SUPPORT_DOCUMENT };
  const notes = [{ id: 'adjustment', kind: 'SUPPORT_CREDIT_NOTE', prefix: 'NDS', number: '2', referenceUuid: 'original' },
    { id: 'wrong', kind: 'CREDIT_NOTE', prefix: 'NC', number: '2', referenceUuid: 'original' }];
  const { service, repository } = setup(document, notes);
  expect(await service.adjustments('company', 'invoice')).toEqual({ adjustmentStatus: 'CREDIT_NOTE', relatedCreditNotes: [{ id: 'adjustment', prefix: 'NDS', number: '2' }], relatedDebitNotes: [] });
  expect(repository.query.mock.calls[0][0]).toContain("document_kind IN ('SUPPORT_CREDIT_NOTE')");
});

it('no vincula una nota de otra factura aunque tenga el mismo número de referencia', async () => {
  const { service } = setup(invoice, [{ id: 'other', kind: 'CREDIT_NOTE', referenceUuid: 'different', referenceNumber: 'FE1' }]);
  expect((await service.adjustments('company', 'invoice')).adjustmentStatus).toBe('NONE');
});

it('conserva el enlace por número para documentos antiguos sin CUFE local', async () => {
  const { service, repository } = setup({ ...invoice, cufe: null }, [{ id: 'note', kind: 'CREDIT_NOTE', prefix: 'NC', number: '1', referenceNumber: ' FE1 ' }]);
  expect((await service.adjustments('company', 'invoice')).adjustmentStatus).toBe('CREDIT_NOTE');
  expect(repository.query.mock.calls[0][1]).toEqual(['company', [], ['FE1']]);
});

it('no expone documentos de otra empresa ni consulta notas de un documento inexistente', async () => {
  const { service, repository } = setup(null);
  await expect(service.adjustments('other-company', 'invoice')).rejects.toBeInstanceOf(NotFoundException);
  expect(repository.query).not.toHaveBeenCalled();
});

it('no busca notas para un documento que ya es una nota', async () => {
  const { service, repository } = setup({ ...invoice, documentKind: JarvisResolutionKind.CREDIT_NOTE });
  expect(await service.adjustments('company', 'invoice')).toEqual({ adjustmentStatus: 'NONE', relatedCreditNotes: [], relatedDebitNotes: [] });
  expect(repository.query).not.toHaveBeenCalled();
});
