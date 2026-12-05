import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PurchasesService, purchaseNit, validatePurchaseOwnership } from './purchases.service';
describe('Mis compras: aislamiento y procesamiento sin IA', () => {
  let db: any, nextpyme: any, service: PurchasesService;
  beforeEach(() => {
    db = { query: jest.fn(), transaction: jest.fn(async work => work(db)) };
    nextpyme = { getInvoiceXmlByCufe: jest.fn() };
    service = new PurchasesService(db, nextpyme);
  });
  it('rechaza XML de otra empresa o de otro CUFE', () => {
    expect(purchaseNit('900.123.456-7')).toBe('900123456');
    expect(() => validatePurchaseOwnership({ cufe: 'abc', buyer: { documentNumber: '900123456' } }, '900.123.456-7', 'ABC')).not.toThrow();
    expect(() => validatePurchaseOwnership({ cufe: 'abc', buyer: { documentNumber: '999999999' } }, '900123456', 'abc')).toThrow(ForbiddenException);
    expect(() => validatePurchaseOwnership({ cufe: 'other', buyer: { documentNumber: '900123456' } }, '900123456', 'abc')).toThrow(ForbiddenException);
  });
  it('el plan vencido permite descargas pero bloquea nuevas cargas', async () => {
    db.query.mockResolvedValue([{ expires_at: '2020-01-01', document_limit: 100, used: 2 }]);
    expect((await service.status('company')).expired).toBe(true);
    await expect(service.account('company', true)).rejects.toThrow(ForbiddenException);
    expect(db.query.mock.calls[0][0]).toContain("i.provider='PURCHASES'");
  });
  it('no permite entrar a una empresa sin el plan activo', async () => {
    db.query.mockResolvedValue([]);
    await expect(service.status('company')).rejects.toThrow(ForbiddenException);
  });
  it('solo entrega el XML si pertenece a la empresa activa', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({} as any);
    db.query.mockResolvedValue([]);
    await expect(service.document('company-A', 'document-B')).rejects.toThrow(NotFoundException);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('company_id=$1 AND id=$2'), ['company-A', 'document-B']);
  });
  it('reutiliza una compra existente sin consultar NextPyme ni consumir cupo', async () => {
    const row = { rowIndex: 1, cufe: 'a'.repeat(96), issuerName: 'Proveedor', errors: [] };
    const job = { id: 'job', company_id: 'company', rows: [row] };
    db.query.mockResolvedValueOnce([job]).mockResolvedValueOnce([{ id: 'existing' }]).mockResolvedValueOnce([{ id: 'job' }]).mockResolvedValueOnce([]);
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    await service.tick();
    expect(row).toMatchObject({ status: 'REUSED', documentId: 'existing' });
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
    expect(db.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO purchase_download_documents'))).toBe(false);
  });
  it('no permite cargar registros inválidos seleccionados ni inventados', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: '', issuerName: '', errors: ['Inválido'] }]);
    await expect(service.start('company', undefined, [1])).rejects.toThrow(BadRequestException);
    await expect(service.start('company', undefined, [2])).rejects.toThrow(BadRequestException);
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it('permite elegir registros válidos y guarda un trabajo durable sin invocar servicios externos', async () => {
    jest.spyOn(service, 'account').mockResolvedValue({ next_pyme_token: 'test-only' } as any);
    jest.spyOn(service, 'preview').mockReturnValue([{ rowIndex: 1, cufe: 'a'.repeat(96), issuerName: 'Proveedor', errors: [] }, { rowIndex: 2, cufe: '', issuerName: '', errors: ['Inválido'] }]);
    db.query.mockResolvedValue([]);
    await service.start('company', undefined, [1]);
    const call = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO purchase_download_jobs'));
    expect(JSON.parse(call[1][2])).toHaveLength(1);
    expect(nextpyme.getInvoiceXmlByCufe).not.toHaveBeenCalled();
  });
});
