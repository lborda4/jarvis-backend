import { NotFoundException } from '@nestjs/common';
import { JarvisInvoiceHistoryService } from './jarvis-invoice-history.service';
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
describe('invoice detail', () => {
  function setup(result: unknown) {
    const query = { addSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(result) };
    const repository = { createQueryBuilder: jest.fn(() => query), upsert: jest.fn() };
    return { service: new JarvisInvoiceHistoryService(repository as never), query, repository };
  }
  it('no incluye los bytes del archivo en la consulta normal del detalle', async () => {
    const attachment = { name: 'soporte.pdf', mimeType: 'application/pdf', size: 5, dataBase64: 'JVBERi0=' };
    const { service } = setup({ sourceRequest: { attachment } });
    expect((await service.detail('company', 'invoice')).sourceRequest?.attachment).toEqual({ name: attachment.name, mimeType: attachment.mimeType, size: 5 });
  });
  it('restricts invoice detail to the authenticated company and sales invoices', async () => {
    const sourceRequest = { items: [{ description: 'Original', unitValue: 100 }] };
    const { service, query } = setup({ id: 'invoice', companyId: 'company', sourceRequest });
    const detail = await service.detail('company', 'invoice');
    expect(query.where).toHaveBeenCalledWith('invoice.companyId = :companyId', { companyId: 'company' });
    expect(query.andWhere).toHaveBeenCalledWith('invoice.id = :id', { id: 'invoice' });
    expect(query.andWhere).toHaveBeenCalledWith('invoice.documentKind = :kind', { kind: JarvisResolutionKind.ELECTRONIC_INVOICE });
    expect(detail.sourceRequest).toEqual(sourceRequest);
    expect(detail).not.toHaveProperty('companyId');
  });
  it('does not expose missing invoices or invoices from another company', async () => {
    await expect(setup(null).service.detail('company', 'other')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('listado unificado', () => {
  it('devuelve el neto emitido sin exponer el request ni descontar otra vez los borradores', async () => {
    const monetaryRequest = { items: [{ quantity: 1, unitValue: 1626050.44, taxAmount: 308949.58 }], retentions: [{ id: 6, type: 'ReteIVA', percentage: 15 }] };
    const query = jest.fn().mockResolvedValueOnce([{ total: '4' }]).mockResolvedValueOnce([
      { id: 'sent', status: 'SENT', total: '1935000.02', monetaryRequest },
      { id: 'draft', status: 'SAVED', total: '1888657.58', monetaryRequest: null },
      { id: 'old', status: 'SENT', total: '100', monetaryRequest: null },
      { id: 'zero', status: 'SAVED', total: '0.00', monetaryRequest: null },
    ]);
    const result = await new JarvisInvoiceHistoryService({ query } as never).list('company');
    expect(result.items.map(item => item.netPayable)).toEqual(['1888657.58', '1888657.58', '100.00', '0.00']);
    expect(result.items[0].total).toBe('1935000.02');
    for (const item of result.items) expect(item).not.toHaveProperty('monetaryRequest');
    expect(query.mock.calls[1][0]).not.toContain('invoice_xml');
    expect(query.mock.calls[1][0]).not.toContain("source_request->'attachment'");
  });

  it('pagina y filtra guardados y enviados juntos dentro de la empresa', async () => {
    const items = [{ id: 'saved', status: 'SAVED' }, { id: 'sent', status: 'SENT' }];
    const query = jest.fn().mockResolvedValueOnce([{ total: '23' }]).mockResolvedValueOnce(items);
    const service = new JarvisInvoiceHistoryService({ query } as never);
    const result = await service.list(' company ', { search: 'Cliente', from: '2026-10-01', to: '2026-10-16', page: '2' });
    expect(result).toEqual({ items: items.map(item => ({ ...item, adjustmentStatus: 'NONE' })), total: 23, page: 2, pageSize: 20 });
    const [sql, params] = query.mock.calls[1];
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain('WHERE draft.company_id=$1 AND draft.document_kind=$2');
    expect(sql).toContain('reserved.draft_id=draft.id');
    expect(sql).toContain("COALESCE(state->'importDelivery'->>'status','')='sent'");
    expect(sql).toContain('jarvis_sales_invoices WHERE company_id=$1 AND document_kind=$2');
    expect(params).toEqual(['company', JarvisResolutionKind.ELECTRONIC_INVOICE, '%Cliente%', '2026-10-01', '2026-10-16', 20, 20]);
    expect(sql).not.toContain('Cliente');
    expect(sql).toContain('ORDER BY "sentAt" DESC,id DESC');
  });
  it('no consulta la base con una pagina invalida', async () => {
    const query = jest.fn();
    const service = new JarvisInvoiceHistoryService({ query } as never);
    await expect(service.list('company', { page: '0' })).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});


describe('estado de ajustes de facturas', () => {
  const cufe = 'a'.repeat(96);
  const invoice = { id: 'invoice', status: 'SENT', prefix: 'FE', number: '1', cufe };
  function setup(items: unknown[], notes: unknown[]) {
    const query = jest.fn().mockResolvedValueOnce([{ total: String(items.length) }]).mockResolvedValueOnce(items).mockResolvedValueOnce(notes);
    return { service: new JarvisInvoiceHistoryService({ query } as never), query };
  }
  it.each([
    [[], 'NONE'],
    [['CREDIT_NOTE'], 'CREDIT_NOTE'],
    [['DEBIT_NOTE'], 'DEBIT_NOTE'],
    [['CREDIT_NOTE', 'CREDIT_NOTE', 'DEBIT_NOTE'], 'CREDIT_AND_DEBIT'],
  ])('identifica las notas enviadas %j de cada factura', async (kinds, expected) => {
    const notes = (kinds as string[]).map(kind => ({ kind, referenceUuid: cufe.toUpperCase(), referenceNumber: 'FE1' }));
    const { service, query } = setup([invoice, { ...invoice, id: 'other', number: '2', cufe: 'b'.repeat(96) }], notes);
    const result = await service.list(' company ', { search: 'Cliente', from: '2026-11-01' });
    expect(result.items[0].adjustmentStatus).toBe(expected);
    expect(result.items[1].adjustmentStatus).toBe('NONE');
    const [sql, parameters] = query.mock.calls[2];
    expect(sql).toContain('FROM jarvis_sales_invoices');
    expect(sql).toContain('company_id=$1');
    expect(sql).toContain("document_kind IN ('CREDIT_NOTE','DEBIT_NOTE')");
    expect(sql).not.toContain('jarvis_invoice_drafts');
    expect(parameters).toEqual(['company', [cufe, 'b'.repeat(96)], []]);
  });
  it('no vincula una nota por numero si su CUFE corresponde a otra factura', async () => {
    const { service } = setup([invoice], [{ kind: 'CREDIT_NOTE', referenceUuid: 'b'.repeat(96), referenceNumber: 'FE1' }]);
    expect((await service.list('company')).items[0].adjustmentStatus).toBe('NONE');
  });
  it('usa el numero completo cuando una factura antigua no tiene CUFE local', async () => {
    const { service, query } = setup([{ ...invoice, number: 'FE1', cufe: null }], [{ kind: 'DEBIT_NOTE', referenceUuid: cufe, referenceNumber: ' FE1 ' }]);
    expect((await service.list('company')).items[0].adjustmentStatus).toBe('DEBIT_NOTE');
    expect(query.mock.calls[2][1]).toEqual(['company', [], ['FE1']]);
  });
  it('no busca ajustes para borradores ni para listados de notas', async () => {
    const drafts = setup([{ ...invoice, status: 'SAVED' }], []);
    expect((await drafts.service.list('company')).items[0].adjustmentStatus).toBe('NONE');
    expect(drafts.query).toHaveBeenCalledTimes(2);
    const notes = setup([invoice], []);
    const result = await notes.service.list('company', {}, JarvisResolutionKind.CREDIT_NOTE);
    expect(result.items[0]).not.toHaveProperty('adjustmentStatus');
    expect(notes.query).toHaveBeenCalledTimes(2);
  });
});


describe('búsqueda de referencia por consecutivo para notas', () => {
  it.each(['F', 'FV', 'FV12', 'FV-001', 'A-B-001', "FV%_'"])('busca %s solo en facturas emitidas y parametriza el texto literal', async number => {
    const query = jest.fn().mockResolvedValueOnce([{ total: '0' }]).mockResolvedValueOnce([]);
    const service = new JarvisInvoiceHistoryService({ query } as never);
    await expect(service.list('owner', { number })).resolves.toMatchObject({ items: [], total: 0 });
    for (const [sql, params] of query.mock.calls) {
      expect(params.slice(0, 3)).toEqual(['owner', JarvisResolutionKind.ELECTRONIC_INVOICE, number]);
      expect(sql).toContain("status='SENT'");
      expect(sql).toContain("NULLIF(BTRIM(cufe),'') IS NOT NULL");
      expect(sql).toContain('POSITION(LOWER($3) IN LOWER(');
      expect(sql).toContain("RIGHT(prefix, 1) = '-'");
      expect(sql).toContain("prefix || '-' ||");
      expect(sql).not.toContain('"customerName" ILIKE');
      if (number.length > 2) expect(sql).not.toContain(number);
    }
  });
  it('incluye el número visual y el oficial en la búsqueda general parametrizada', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ total: '0' }]).mockResolvedValueOnce([]);
    await new JarvisInvoiceHistoryService({ query } as never).list('owner', { search: "FV-001' OR 1=1" });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("prefix || '-' ||");
    expect(sql).toContain('CASE WHEN LEFT(number,LENGTH(prefix))=prefix THEN number');
    expect(sql).not.toContain("FV-001' OR 1=1");
    expect(params[2]).toBe("%FV-001' OR 1=1%");
  });
  it('rechaza consecutivos demasiado largos antes de consultar la base de datos', async () => {
    const query = jest.fn();
    const service = new JarvisInvoiceHistoryService({ query } as never);
    await expect(service.list('owner', { number: 'F'.repeat(101) })).rejects.toThrow('consecutivo');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('enlaces a notas de la factura', () => {
  it('incluye las notas crédito y débito propias vinculadas por CUFE y conserva el prefijo', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ total: '1' }]).mockResolvedValueOnce([
      { id: 'invoice', status: 'SENT', prefix: 'FE', number: '1', cufe: 'original' },
    ]).mockResolvedValueOnce([
      { id: 'nc1', kind: 'CREDIT_NOTE', prefix: 'NC', number: '1', referenceUuid: 'ORIGINAL', referenceNumber: 'FE1' },
      { id: 'nc2', kind: 'CREDIT_NOTE', prefix: 'NC', number: 'NC2', referenceUuid: 'original', referenceNumber: 'FE1' },
      { id: 'nd', kind: 'DEBIT_NOTE', prefix: 'ND', number: '1', referenceUuid: 'original', referenceNumber: 'FE1' },
      { id: 'other', kind: 'CREDIT_NOTE', prefix: 'NC', number: '3', referenceUuid: 'different', referenceNumber: 'FE1' },
    ]);
    const result = await new JarvisInvoiceHistoryService({ query } as never).list('owner');
    expect(result.items[0]).toMatchObject({ adjustmentStatus: 'CREDIT_AND_DEBIT', relatedCreditNotes: [
      { id: 'nc1', prefix: 'NC', number: '1' }, { id: 'nc2', prefix: 'NC', number: 'NC2' },
    ] });
    expect(result.items[0]).toMatchObject({ relatedDebitNotes: [{ id: 'nd', prefix: 'ND', number: '1' }] });
    expect(query.mock.calls[2][0]).toContain('SELECT id, prefix, number, document_kind AS kind');
    expect(query.mock.calls[2][1][0]).toBe('owner');
  });
  it('enlaza por número completo las facturas antiguas sin CUFE', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ total: '1' }]).mockResolvedValueOnce([
      { id: 'old', status: 'SENT', prefix: 'FE', number: 'FE1', cufe: null },
    ]).mockResolvedValueOnce([
      { id: 'nc', kind: 'CREDIT_NOTE', prefix: 'NC', number: '1', referenceUuid: 'original', referenceNumber: ' FE1 ' },
      { id: 'nd', kind: 'DEBIT_NOTE', prefix: 'ND', number: '1', referenceUuid: 'original', referenceNumber: ' FE1 ' },
      { id: 'other', kind: 'DEBIT_NOTE', prefix: 'ND', number: '2', referenceUuid: 'other', referenceNumber: ' FE2 ' },
    ]);
    const result = await new JarvisInvoiceHistoryService({ query } as never).list('owner');
    expect(result.items[0]).toMatchObject({ relatedCreditNotes: [{ id: 'nc', prefix: 'NC', number: '1' }], relatedDebitNotes: [{ id: 'nd', prefix: 'ND', number: '1' }] });
  });
});

describe('reservas de documentos emitidos y pendientes', () => {
  it('conserva el estado real de reservas sin historial y omite duplicados por emisor, tipo, prefijo y consecutivo', async () => {
    const items = ['RESERVED', 'SENDING', 'UNCERTAIN', 'SENT'].map(reservationStatus => ({
      id: reservationStatus, status: 'SAVED', reservationStatus, total: '100',
    }));
    const query = jest.fn().mockResolvedValueOnce([{ total: '4' }]).mockResolvedValueOnce(items);
    const result = await new JarvisInvoiceHistoryService({ query } as never).list('owner');
    expect(result.items.map(item => item.reservationStatus)).toEqual(['RESERVED', 'SENDING', 'UNCERTAIN', 'SENT']);
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain('reserved.status, NULL::jsonb');
      expect(sql).toContain('NOT EXISTS (SELECT 1 FROM jarvis_sales_invoices issued');
      expect(sql).toContain('issued.company_id=draft.company_id AND issued.document_kind=draft.document_kind');
      expect(sql).toContain('issued.prefix=reserved.prefix');
      expect(sql).toContain('issued.number=reserved.number::text OR issued.number=CONCAT(reserved.prefix,reserved.number)');
    }
  });
});
