jest.mock('./helpers/unlimited-note-credit', () => ({ creditUnlimitedNote: jest.fn().mockResolvedValue('APPLIED') }));
import { creditUnlimitedNote } from './helpers/unlimited-note-credit';
jest.mock('./helpers/jarvis-billing-operation', () => ({ withBillingOperation: (_db: unknown, _company: string, _kind: string, work: () => Promise<unknown>) => work() }));
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
import { BadGatewayException } from '@nestjs/common';

import { JarvisInvoiceSendService } from './jarvis-invoice-send.service';
import { JarvisDianRejectionException } from './helpers/jarvis-dian-rejection.exception';
import { JarvisDocumentRejectionException } from './helpers/jarvis-document-rejection.exception';
import { JarvisSupportDocumentSendService } from './jarvis-support-document-send.service';
import { ElectronicDocumentType } from '../../electronic-document/enums/electronic-document-type.enum';

it('resuelve los códigos del proveedor del soporte antes de emitir, sin tomar la responsabilidad del emisor', async () => {
  const stop = new Error('stop-before-provider');
  const catalog = { resolveRegimeId: jest.fn().mockResolvedValue(82), resolveLiabilityId: jest.fn().mockResolvedValue(707), resolveCurrencyId: jest.fn().mockRejectedValue(stop) };
  const service = new JarvisSupportDocumentSendService({} as never,
    { requireById: jest.fn().mockResolvedValue({ electronicDocumentType: ElectronicDocumentType.SUPPORT_DOCUMENT, payload: { supplier: { documentNumber: '900123456', documentType: 'NIT' }, invoice: { issueDate: '2026-09-16', currency: 'COP' } } }) } as never,
    { findByCompanyAndProvider: jest.fn().mockResolvedValue({ credentials: { tax_responsibility: 'R-99-PN', vat_regime: 'vat_responsible' } }) } as never,
    { cacheDocumentIdentificationId: jest.fn().mockResolvedValue(undefined), findByCompanyAndDocument: jest.fn().mockResolvedValue({ checkDigit: '8', taxRegime: '49', typeRegimeId: 1, taxResponsibility: 'O-13', municipalityId: 149 }) } as never,
    { findById: jest.fn().mockResolvedValue({ name: 'Emisor' }) } as never,
    { withJarvisQuotaLock: jest.fn(), assertCanCreateDocuments: jest.fn() } as never, {} as never, catalog as never, {} as never);
  await expect(service.sendSupportDocument({ documentId: 'doc' } as never, 'company-1')).rejects.toBe(stop);
  expect(catalog.resolveRegimeId).toHaveBeenCalledWith('49', 'company-1');
  expect(catalog.resolveLiabilityId).toHaveBeenCalledWith('O-13', 'company-1');
});

beforeEach(() => { jest.mocked(creditUnlimitedNote).mockClear(); jest.useFakeTimers({ now: new Date('2026-09-16T17:00:00Z') }); });
afterEach(() => { jest.useRealTimers(); });

jest.mock('./jarvis-invoice-pdf.service', () => ({
  JarvisInvoicePdfService: class JarvisInvoicePdfService {},
}));

function setup(
  token: string | null = ' company-token ',
  tercero: Record<string, unknown> = {
    name: 'Cliente',
    municipalityId: 149,
    typeRegimeId: 1,
  },
) {
  const queryRunner = {
    connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn(),
    commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(),
  };
  const dataSource = { createQueryRunner: jest.fn(() => queryRunner), query: jest.fn().mockResolvedValue([]) };
  const companies = { findById: jest.fn().mockResolvedValue({ nextPymeToken: token }) };
  const client = { recoverAcceptedInvoiceByNumber: jest.fn().mockResolvedValue(null), createDebitNote: jest.fn().mockResolvedValue({ cude: 'debit-code' }), createCreditNote: jest.fn().mockResolvedValue({ cude: 'credit-code' }), createSupportCreditNote: jest.fn().mockResolvedValue({ cuds: 'adjustment-code' }), createSupportDocument: jest.fn().mockResolvedValue({ cuds: "support-code" }), createInvoice: jest.fn().mockResolvedValue({ success: true }), sendDocumentEmail: jest.fn().mockResolvedValue({ success: true }) };
  const issuerClient = { ...client, getInvoiceRadianStatus: jest.fn().mockResolvedValue({ accepted: false, eventCodes: [] }), getIssuerTaxConfiguration: jest.fn().mockResolvedValue({ identificationNumber: '1012345678', typeRegimeId: 2, ciiu: '4923' }) };
  const catalog = {
    getIvaTaxId: () => 1,
    getDefaultUnitMeasureId: () => 70,
    getDefaultItemIdentificationId: () => 4,
    getElectronicInvoiceTypeId: () => 1,
    getSupportDocumentTypeId: () => 11,
    resolveLiabilityId: jest.fn().mockResolvedValue(117),
    resolveCurrencyId: jest.fn().mockResolvedValue(35),
      resolveDocumentIdentificationId: jest.fn(async (type: string) => ({ NIT: 6, CC: 3, CE: 5, PA: 7 }[type] ?? 808)),
    resolveMunicipalityId: jest.fn().mockResolvedValue(149),
    resolveRegimeId: jest.fn().mockResolvedValue(1),
  };
  const numbering = {
    allocateResolutionNumber: jest.fn().mockResolvedValue({ prefix: 'FVJ', number: 1, formNumber: '18764113677438' }),
    commitResolutionNumber: jest.fn(),
    ensureSupportCreditNotePrefixOnNextPyme: jest.fn().mockResolvedValue(undefined),
  };
  const siigoNumbering = {
    allocateNumber: jest.fn().mockResolvedValue({ prefix: 'NC', number: 1, formNumber: null }),
    commitNumber: jest.fn(),
  };
  const history = { lastIssuedNumber: jest.fn().mockResolvedValue(0), record: jest.fn().mockResolvedValue(undefined) };
  const invoicePdf = { sendEmail: jest.fn().mockResolvedValue({ success: true }), renderGraphicBase64: jest.fn().mockResolvedValue(''), recordEmailDelivery: jest.fn() };
  const plans = {
    assertCanCreateDocuments: jest.fn().mockResolvedValue(undefined),
    withJarvisQuotaLock: jest.fn((_companyId: string, work: () => Promise<unknown>) => work()),
  };
  const integrations = {
    findByCompanyAndProvider: jest.fn().mockImplementation((_companyId: string, provider: string) => {
      if (provider === 'JARVIS') {
        return Promise.resolve({ credentials: { token_nextpyme: 'legacy-token' } });
      }
      return Promise.resolve(null);
    }),
  };
  const draftNumbering = { lastReserved: jest.fn().mockResolvedValue(0), claim: jest.fn().mockResolvedValue({ prefix: 'FVJ', number: 1, formNumber: '18764113677438', status: 'SENDING' }), complete: jest.fn(), fail: jest.fn() };
  const findThirdParty = jest.fn(async (_company: string, documentType: string) => ({ checkDigit: '1', documentType, ...tercero }));
  const service = new JarvisInvoiceSendService(
    dataSource as never,
    integrations as never,
    { cacheDocumentIdentificationId: jest.fn().mockResolvedValue(undefined), findByCompanyAndDocument: findThirdParty } as never,
    companies as never, issuerClient as never, catalog as never, numbering as never, history as never,
    siigoNumbering as never, invoicePdf as never, plans as never, draftNumbering as never,
  );
  const request = {
    issueDate: '2026-09-16', customerDocumentType: 'NIT', customerIdentification: '901335977',
    items: [{ description: 'Servicio', quantity: 1, unitValue: 250000, code: '01' }],
  };
  return { draftNumbering, service, request, client: issuerClient, catalog, companies, numbering, history, integrations, siigoNumbering, invoicePdf, plans, dataSource, findThirdParty };
}

describe('JarvisInvoiceSendService token de la empresa', () => {
  it('emite el consecutivo reservado aunque haya documentos posteriores enviados', async () => {
    const { service, request, client, history, numbering, draftNumbering } = setup();
    history.lastIssuedNumber.mockResolvedValue(5);
    draftNumbering.claim.mockResolvedValue({ prefix: 'FVJ', number: 2, formNumber: '18764113677438', status: 'SENDING' });
    const draftId = '11111111-1111-4111-8111-111111111111';
    await service.createAndSendInvoice({ ...request, draftId }, 'company-1');
    expect(client.createInvoice.mock.calls[0][0]).toMatchObject({ prefix: 'FVJ', number: 2 });
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(draftNumbering.claim).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId);
    expect(draftNumbering.complete).toHaveBeenCalled();
  });

  it('el envío directo salta los cuatro consecutivos de borradores aunque el contador esté desactualizado', async () => {
    const { service, request, client, draftNumbering } = setup();
    draftNumbering.lastReserved.mockResolvedValue(4);
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0].number).toBe(5);
  });

  it('no reemite un borrador reservado por otro envío', async () => {
    const { service, request, client, draftNumbering } = setup();
    draftNumbering.claim.mockRejectedValue(new Error('Envío por confirmar'));
    await expect(service.createAndSendInvoice({ ...request, draftId: '11111111-1111-4111-8111-111111111111' }, 'company-1')).rejects.toThrow('Envío por confirmar');
    expect(client.createInvoice).not.toHaveBeenCalled();
  });

  it.each([null, undefined, '', ' ', '12', 'x'])('bloquea NIT con DV %s antes de reservar o contactar a NextPyme', async checkDigit => {
    const { service, request, client, draftNumbering, numbering } = setup('company-token', { name: 'Cliente', checkDigit });
    await expect(service.createAndSendInvoice({ ...request, draftId: '11111111-1111-4111-8111-111111111111' }, 'company-1')).rejects.toThrow('dígito de verificación');
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(draftNumbering.claim).not.toHaveBeenCalled();
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  });

  it('acepta cero como DV válido', async () => {
    const { service, request, client } = setup('company-token', { name: 'Cliente', checkDigit: '0' });
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice).toHaveBeenCalledWith(expect.objectContaining({ customer: expect.objectContaining({ dv: 0 }) }), 'company-token');
  });

  it('marca incierta la reserva si NextPyme no confirma la respuesta', async () => {
    const { service, request, client, draftNumbering } = setup();
    client.createInvoice.mockRejectedValue(new Error('timeout'));
    const draftId = '11111111-1111-4111-8111-111111111111';
    await expect(service.createAndSendInvoice({ ...request, draftId }, 'company-1')).rejects.toThrow('timeout');
    expect(draftNumbering.fail).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, true);
  });

  it('permite corregir y reenviar el borrador con el mismo número tras una validación rechazada', async () => {
    const { service, request, client, draftNumbering, history } = setup();
    client.createInvoice.mockRejectedValueOnce(new JarvisDocumentRejectionException('number: El número es obligatorio.'));
    const draftId = '11111111-1111-4111-8111-111111111111';
    await expect(service.createAndSendInvoice({ ...request, draftId }, 'company-1')).rejects.toThrow('obligatorio');
    expect(draftNumbering.fail).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, false);
    expect(draftNumbering.complete).not.toHaveBeenCalled();
    expect(history.record).not.toHaveBeenCalled();
    await service.createAndSendInvoice({ ...request, draftId }, 'company-1');
    expect(client.createInvoice.mock.calls.map(call => call[0].number)).toEqual([1, 1]);
    expect(draftNumbering.complete).toHaveBeenCalled();
  });

  it('permite corregir el mismo borrador cuando la DIAN confirma un rechazo', async () => {
    const { service, request, client, draftNumbering } = setup();
    client.createInvoice.mockRejectedValue(new JarvisDianRejectionException('La DIAN rechazó el documento.'));
    const draftId = '11111111-1111-4111-8111-111111111111';
    await expect(service.createAndSendInvoice({ ...request, draftId }, 'company-1')).rejects.toThrow('rechazó');
    expect(draftNumbering.fail).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, false);
  });
  it.each([0, 7])('consulta y conserva la sucursal %s seleccionada al emitir', async branch => {
    const { service, request, findThirdParty, history } = setup();
    await service.createAndSendInvoice({ ...request, customerBranchCode: branch }, 'company-1');
    expect(findThirdParty).toHaveBeenCalledWith('company-1', 'NIT', '901335977', branch);
    expect(history.record.mock.calls[0][0].sourceRequest.customerBranchCode).toBe(branch);
  });
  it.each([true, false, undefined])('incluye el anexo al emitir salvo que se omita expresamente: %s', async include => {
    const { service, request, history, dataSource, invoicePdf, client } = setup();
    const attachment = { name: 'anexo.pdf', mimeType: 'application/pdf', size: 8, dataBase64: 'JVBERi0xLjQ=' };
    dataSource.query.mockResolvedValue([{ attachment }]);
    history.record.mockResolvedValue('history-id' as never);
    await service.createAndSendInvoice({ ...request, attachmentDraftId: '11111111-1111-4111-8111-111111111111', includeAttachmentInEmail: include }, 'company-1');
    expect(history.record.mock.calls[0][0].sourceRequest.attachment).toEqual(attachment);
    if (include !== false) {
      expect(invoicePdf.sendEmail).toHaveBeenCalledWith('company-1', 'history-id', expect.objectContaining({ includeAttachment: true }));
      expect(client.sendDocumentEmail).not.toHaveBeenCalled();
    } else {
      expect(invoicePdf.sendEmail).not.toHaveBeenCalled();
      expect(client.sendDocumentEmail).toHaveBeenCalledTimes(1);
    }
  });
  it('reports an email failure after creation without emitting another invoice', async () => {
    const { service, request, history, dataSource, invoicePdf, client } = setup();
    dataSource.query.mockResolvedValue([{ attachment: { name: 'anexo.pdf', dataBase64: 'JVBERi0=' } }]);
    history.record.mockResolvedValue('history-id' as never);
    invoicePdf.sendEmail.mockRejectedValue(new Error('Email failed'));
    const result = await service.createAndSendInvoice({ ...request, attachmentDraftId: '11111111-1111-4111-8111-111111111111', includeAttachmentInEmail: true }, 'company-1');
    expect(result).toMatchObject({ success: true, emailSent: false, emailWarning: expect.stringContaining('No vuelvas a crear') });
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    expect(client.sendDocumentEmail).not.toHaveBeenCalled();
  });
  it.each([
    ['OC', '00123'], [' OC- ', ' 00123 '], ['OC', '-00123'], ['OC--', '--00123'], ['OC- -', '- -00123'], ['OC-BOG', '00123'],
  ])('envía y guarda la misma orden normalizada con prefijo %s y consecutivo %s', async (prefix, consecutive) => {
    const { service, request, client, history, invoicePdf } = setup();
    const purchaseOrder = { prefix, consecutive, issueDate: '2024-01-10' };
    const normalizedPrefix = prefix.includes('BOG') ? 'OC-BOG-' : 'OC-';
    await service.createAndSendInvoice({ ...request, purchaseOrder }, 'company-1');
    expect(client.createInvoice.mock.calls[0][0].order_reference).toEqual({ id_order: `${normalizedPrefix}00123`, issue_date_order: '2024-01-10' });
    const saved = { prefix: normalizedPrefix, consecutive: '00123', issueDate: '2024-01-10' };
    expect(history.record.mock.calls[0][0].sourceRequest.purchaseOrder).toEqual(saved);
    expect(invoicePdf.renderGraphicBase64).toHaveBeenCalledWith(expect.objectContaining({ purchaseOrder: saved }));
  });

  it('omite la orden si no se proporciona', async () => {
    const { service, request, client } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0]).not.toHaveProperty('order_reference');
  });

  it.each([
    null, {}, { prefix: 'OC-', consecutive: '', issueDate: '2024-01-10' },
    { prefix: '', consecutive: '1', issueDate: '2024-01-10' },
    { prefix: 'OC-', consecutive: '1', issueDate: '2023-02-29' },
    { prefix: 'OC-', consecutive: 123, issueDate: '2024-01-10' },
    { prefix: '---', consecutive: '1', issueDate: '2024-01-10' },
    { prefix: 'OC', consecutive: '--', issueDate: '2024-01-10' },
  ])('rechaza una orden incompleta o inválida antes de reservar numeración: %j', async purchaseOrder => {
    const { service, request, client, numbering } = setup();
    await expect(service.createAndSendInvoice({ ...request, purchaseOrder } as never, 'company-1')).rejects.toThrow('orden de compra');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(client.createInvoice).not.toHaveBeenCalled();
  });

  it.each([
    [JarvisResolutionKind.SUPPORT_DOCUMENT, 'createSupportDocument'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
    [JarvisResolutionKind.SUPPORT_CREDIT_NOTE, 'createSupportCreditNote'],
  ] as const)('no envía la orden en %s', async (kind, method) => {
    const { service, request, client } = setup();
    await service.createAndSendInvoice({ ...request, purchaseOrder: { prefix: 'OC-', consecutive: '1', issueDate: '2024-01-10' },
      billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' },
      discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo',
    }, 'company-1', kind);
    expect(client[method].mock.calls[0][0]).not.toHaveProperty('order_reference');
  });

  it.each([JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT])('captura productos y tercero antes del envío y guarda su copia en %s', async kind => {
    const thirdParty = { name: 'Cliente original', municipalityId: 149, typeRegimeId: 2, documentNumber: '901335977', email: 'original@example.com', address: 'Calle original' };
    const { service, request, dataSource, history, client } = setup('company-token', thirdParty);
    dataSource.query.mockImplementation(async (sql: string) => sql.startsWith('SELECT sku, name') ? [{ sku: '01', name: 'Producto original' }] : []);
    await service.createAndSendInvoice(request, 'company-1', kind);
    thirdParty.name = 'Cliente editado'; thirdParty.address = 'Dirección editada';
    const saved = history.record.mock.calls[0][0].sourceRequest.emissionSnapshot;
    expect(saved.items[0].name).toBe('Producto original');
    expect(saved.buyer).toMatchObject({ name: 'Cliente original', address: 'Calle original', email: 'original@example.com' });
    expect(dataSource.query.mock.invocationCallOrder[0]).toBeLessThan((kind === JarvisResolutionKind.SUPPORT_DOCUMENT ? client.createSupportDocument : client.createInvoice).mock.invocationCallOrder[0]);
  });
  it.each([JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT])('incluye las copias del tercero al emitir %s sin duplicar destinatarios', async kind => {
    const { service, request, client, history, integrations } = setup('company-token', { name: 'Cliente', municipalityId: 149, typeRegimeId: 2, email: 'Cliente@example.com', copyEmails: ['CC@example.com', 'cc@example.com', 'cliente@example.com', 'empresa@example.com'] });
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { email: 'EMPRESA@example.com' } });
    await service.createAndSendInvoice(request, 'company-1', kind);
    expect(client.sendDocumentEmail).toHaveBeenCalledWith(expect.objectContaining({ alternate_email: 'cliente@example.com', email_cc_list: [{ email: 'cc@example.com' }, { email: 'empresa@example.com' }], send_email_cc_list_as_email_cc: true }), 'company-token');
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ sourceRequest: expect.objectContaining({ recipientCopyEmails: expect.arrayContaining(['CC@example.com']) }) }));
  });
  function nonResponsibleIssuer() {
    const setupResult = setup();
    setupResult.integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: {
      vat_regime: 'non_vat_responsible', economic_activity: '4923', tax_responsibility: 'R-99-PN',
    } } as never);
    setupResult.catalog.resolveRegimeId.mockResolvedValue(2);
    return setupResult;
  }

  it.each([
    ['4923', '4923'],
    ['  0081  ', '0081'],
    ['1410 - Confección de prendas de vestir', '1410'],
    ['6201 – Desarrollo de sistemas', '6201'],
  ])('envía el código CIIU configurado %s como %s en la factura', async (activity, expected) => {
    const { service, request, client, integrations } = setup();
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { economic_activity: activity } });
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0]).toMatchObject({ actividadeconomica: expected });
  });

  it.each([undefined, '', '   ', 'Consultoría', '12345', 'CIIU 4923'])('omite la actividad económica si no hay un código inicial válido: %s', async activity => {
    const { service, request, client, integrations } = setup();
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { economic_activity: activity } });
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0]).not.toHaveProperty('actividadeconomica');
  });

  it.each([
    [JarvisResolutionKind.SUPPORT_DOCUMENT, 'createSupportDocument'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
    [JarvisResolutionKind.SUPPORT_CREDIT_NOTE, 'createSupportCreditNote'],
  ] as const)('no añade el campo de factura de venta al documento %s', async (kind, method) => {
    const { service, request, client, integrations } = setup();
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { economic_activity: '4923' } });
    const note = kind !== JarvisResolutionKind.SUPPORT_DOCUMENT;
    await service.createAndSendInvoice({
      ...request,
      ...(note ? {
        billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' },
        discrepancyResponseCode: 1, discrepancyResponseDescription: 'Corrección',
      } : {}),
    }, 'company-1', kind);
    expect(client[method].mock.calls[0][0]).not.toHaveProperty('actividadeconomica');
  });

  it.each([
    [JarvisResolutionKind.ELECTRONIC_INVOICE, 'createInvoice'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
  ] as const)('envía los datos tributarios del comprador en %s, no los del emisor', async (kind, method) => {
    const { service, request, client, catalog, integrations } = setup('company-token', {
      name: 'Cliente', documentNumber: '901335977', municipalityId: 149,
      typeRegimeId: 2, taxResponsibility: 'O-13', entityType: 'legal_entity',
    });
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: {
      vat_regime: 'vat_responsible', tax_responsibility: 'R-99-PN',
    } });
    catalog.resolveLiabilityId.mockResolvedValue(7);
    await service.createAndSendInvoice({
      ...request,
      ...(kind === JarvisResolutionKind.ELECTRONIC_INVOICE ? {} : {
        billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' },
        discrepancyResponseCode: 1, discrepancyResponseDescription: 'Corrección',
      }),
    }, 'company-1', kind);
    expect(catalog.resolveLiabilityId).toHaveBeenCalledWith('O-13', 'company-1');
    expect(client[method].mock.calls[0][0].customer).toMatchObject({
      identification_number: 901335977, type_regime_id: 2, type_liability_id: 7,
      type_organization_id: 1,
    });
  });

  it.each([
    [JarvisResolutionKind.ELECTRONIC_INVOICE, 'createInvoice'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
  ] as const)('resuelve el código guardado al ID actual de NextPyme en %s', async (kind, method) => {
    const { service, request, client, catalog } = setup('company-token', { name: 'Cliente', documentNumber: '901335977', municipalityId: 149, taxRegime: '49', typeRegimeId: 1, taxResponsibility: 'O-13' });
    catalog.resolveRegimeId.mockResolvedValue(82);
    catalog.resolveLiabilityId.mockResolvedValue(707);
    await service.createAndSendInvoice({ ...request, ...(kind === JarvisResolutionKind.ELECTRONIC_INVOICE ? {} : { billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' }, discrepancyResponseCode: 1, discrepancyResponseDescription: 'Corrección' }) }, 'company-1', kind);
    expect(catalog.resolveRegimeId).toHaveBeenCalledWith('49', 'company-1');
    expect(catalog.resolveLiabilityId).toHaveBeenCalledWith('O-13', 'company-1');
    expect(client[method].mock.calls[0][0].customer).toMatchObject({ type_regime_id: 82, type_liability_id: 707 });
  });

  it.each([
    ['vat_responsible', 2],
    ['non_vat_responsible', 1],
  ])('mantiene el régimen del comprador independiente del IVA del emisor %s', async (issuerRegime, regimeId) => {
    const { service, request, client, catalog, integrations } = setup('company-token', {
      name: 'Cliente', documentNumber: '901335977', municipalityId: 149,
      typeRegimeId: regimeId, taxResponsibility: 'R-99-PN',
    });
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { vat_regime: issuerRegime, tax_responsibility: 'O-13' } });
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0].customer.type_regime_id).toBe(regimeId);
    expect(catalog.resolveLiabilityId).toHaveBeenCalledWith('R-99-PN', 'company-1');
    expect(catalog.resolveRegimeId).not.toHaveBeenCalled();
  });

  it('usa los valores predeterminados del tercero antiguo, no los del emisor', async () => {
    const { service, request, client, catalog, integrations } = setup('company-token', {
      name: 'Cliente', documentNumber: '901335977', municipalityId: 149,
      typeRegimeId: null, taxRegime: null, taxResponsibility: null,
    });
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: {
      vat_regime: 'vat_responsible', tax_responsibility: 'O-13',
    } });
    catalog.resolveRegimeId.mockResolvedValue(2);
    await service.createAndSendInvoice(request, 'company-1');
    expect(catalog.resolveRegimeId).toHaveBeenCalledWith('non_vat_responsible', 'company-1');
    expect(catalog.resolveLiabilityId).toHaveBeenCalledWith('R-99-PN', 'company-1');
    expect(client.createInvoice.mock.calls[0][0].customer).toMatchObject({ type_regime_id: 2, type_liability_id: 117 });
  });

  it.each([
    ['simplified', 'non_vat_responsible', 2],
    ['common', 'vat_responsible', 1],
  ])('respeta el régimen anterior %s del tercero cuando no tiene id de régimen', async (taxRegime, expectedRegime, regimeId) => {
    const { service, request, client, catalog } = setup('company-token', {
      name: 'Cliente', documentNumber: '901335977', municipalityId: 149,
      typeRegimeId: null, taxRegime, taxResponsibility: 'R-99-PN',
    });
    catalog.resolveRegimeId.mockResolvedValue(regimeId);
    await service.createAndSendInvoice(request, 'company-1');
    expect(catalog.resolveRegimeId).toHaveBeenCalledWith(expectedRegime, 'company-1');
    expect(client.createInvoice.mock.calls[0][0].customer.type_regime_id).toBe(regimeId);
  });

  it('no envía una responsabilidad tributaria distinta si falla su resolución', async () => {
    const { service, request, client, catalog, numbering } = setup('company-token', {
      name: 'Cliente', documentNumber: '901335977', municipalityId: 149,
      typeRegimeId: 2, taxResponsibility: 'O-13',
    });
    catalog.resolveLiabilityId.mockRejectedValue(new Error('Responsabilidad no disponible'));
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('Responsabilidad no disponible');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(client.createInvoice).not.toHaveBeenCalled();
  });

  it.each([0, 12500, 47500])('conserva el IVA elegido (%s) aunque el emisor esté configurado como no responsable', async taxAmount => {
    const { service, request, client, history } = nonResponsibleIssuer();
    await service.createAndSendInvoice({ ...request, items: [{ ...request.items[0], taxAmount }] }, 'company-1');
    const body = client.createInvoice.mock.calls[0][0];
    const expectedTax = [{
      tax_id: 1, tax_amount: taxAmount.toFixed(2), taxable_amount: '250000.00',
      percent: (taxAmount / 250000 * 100).toFixed(2),
    }];
    expect(body.tax_totals).toEqual(expectedTax);
    expect(body.invoice_lines[0].tax_totals).toEqual(expectedTax);
    expect(body.legal_monetary_totals.payable_amount).toBe((250000 + taxAmount).toFixed(2));
    expect(history.record.mock.calls[0][0].sourceRequest.items[0].taxAmount).toBe(taxAmount);
  });

  it('usa el perfil local sin consultar el registro tributario de NextPyme', async () => {
    const { service, request, client, history } = nonResponsibleIssuer();
    client.getIssuerTaxConfiguration.mockRejectedValue(new Error('Servicio no disponible'));
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.getIssuerTaxConfiguration).not.toHaveBeenCalled();
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    expect(history.record.mock.calls[0][0].sourceRequest.issuerTaxProfile).toMatchObject({
      vatRegime: 'non_vat_responsible', economicActivity: '4923', taxResponsibility: 'R-99-PN',
    });
  });

  it.each(['6201', null, undefined, ''])('emite y conserva el CIIU local cuando NextPyme devuelve %s', async ciiu => {
    const { service, request, client, history } = nonResponsibleIssuer();
    client.getIssuerTaxConfiguration.mockResolvedValue({ identificationNumber: '1012345678', typeRegimeId: 2, ciiu } as never);
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    const savedRequest = history.record.mock.calls[0][0].sourceRequest;
    expect(savedRequest.issuerTaxProfile).toMatchObject({ economicActivity: '4923', source: 'emission' });
    expect(savedRequest.emissionSnapshot.issuer.economicActivity).toBe('4923');
  });

  it('guarda el perfil local al emitir y conserva IVA cero en el XML solicitado', async () => {
    const { service, request, client, history } = nonResponsibleIssuer();
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.getIssuerTaxConfiguration).not.toHaveBeenCalled();
    expect(client.createInvoice.mock.calls[0][0].tax_totals[0].tax_amount).toBe('0.00');
    expect(history.record.mock.calls[0][0].sourceRequest.issuerTaxProfile).toEqual({
      icaRate: 0,
      vatRegime: 'non_vat_responsible', economicActivity: '4923', taxResponsibility: 'R-99-PN', source: 'emission',
    });
  });

  it('emite con los datos de la empresa local sin consultar el emisor remoto', async () => {
    const { service, request, companies, client } = nonResponsibleIssuer();
    companies.findById.mockResolvedValue({ nextPymeToken: 'company-token', nit: '1.012.345.678-9' } as never);
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
  });
  it.each([0, 95])('omite campos de documento soporte en ventas con impuesto %s', async (taxAmount) => {
    const { service, request, client } = setup();
    await service.createAndSendInvoice({
      ...request,
      items: [{ description: 'Camisa', quantity: 1, unitValue: 500, code: 'PROD-001', taxAmount }],
    }, 'company-1');

    const line = client.createInvoice.mock.calls[0][0].invoice_lines[0];
    expect(line).not.toHaveProperty('type_generation_transmition_id');
    expect(line).not.toHaveProperty('start_date');
    expect(line.free_of_charge_indicator).toBe(false);
    expect(line.line_extension_amount).toBe('500.00');
    expect(line.tax_totals).toEqual([{
      tax_id: 1,
      tax_amount: taxAmount > 0 ? '95.00' : '0.00',
      taxable_amount: '500.00',
      percent: taxAmount > 0 ? '19.00' : '0.00',
    }]);
  });

  it('factura de venta sin IVA envía tax_totals 0% en documento y líneas (FAU04)', async () => {
    const { service, request, client } = setup();
    await service.createAndSendInvoice({
      ...request,
      items: [{
        description: 'SERVICIO POR EL AÑO 2026',
        quantity: 1,
        unitValue: 450000,
        code: 'SERV-01',
        taxAmount: 0,
      }],
    }, 'company-1');

    const body = client.createInvoice.mock.calls[0][0];
    expect(body.tax_totals).toEqual([{
      tax_id: 1, tax_amount: '0.00', taxable_amount: '450000.00', percent: '0.00',
    }]);
    expect(body.invoice_lines[0].tax_totals).toEqual([{
      tax_id: 1, tax_amount: '0.00', taxable_amount: '450000.00', percent: '0.00',
    }]);
    expect(body.legal_monetary_totals.tax_exclusive_amount).toBe('450000.00');
  });

  it('envía con el token guardado en companies y conserva el body de factura', async () => {
    const { service, request, client, companies } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    expect(companies.findById).toHaveBeenCalledWith('company-1');
    expect(client.createInvoice).toHaveBeenCalledWith(expect.objectContaining({
      prefix: 'FVJ', number: 1, type_document_id: 1,
      resolution_number: '18764113677438',
      legal_monetary_totals: expect.objectContaining({ payable_amount: '250000.00' }),
    }), 'company-token');
  });

  it.each([null, '', ' '])('no emite ni asigna numeración cuando falta el token (%s)', async (token) => {
    const { service, request, client, numbering } = setup(token);
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('token de NextPyme');
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  });

  it('envía customer.name como cadena en factura de venta para persona natural', async () => {
    const { service, request, client } = setup(' company-token ', {
      name: 'BORDA BELTRAN LAURA SOFIA',
      documentNumber: '1032504904',
      municipalityId: 149,
      typeRegimeId: 2,
      entityType: 'natural_person',
    });
    await service.createAndSendInvoice({
      ...request,
      customerDocumentType: 'CC',
      customerIdentification: '1032504904',
      customerName: 'BORDA BELTRAN LAURA SOFIA',
    }, 'company-1');
    expect(typeof client.createInvoice.mock.calls[0][0].customer.name).toBe('string');
    expect(client.createInvoice.mock.calls[0][0].customer.name).toBe(
      'LAURA SOFIA BORDA BELTRAN',
    );
  });
});

describe('Registro del envio en historial', () => {
  it.each([JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT])('calcula retenciones por ítem y ReteICA por mil (%s)', async (kind) => {
    const { service, request, client } = setup();
    await service.createAndSendInvoice({ ...request, items: [
      { description: 'Servicio', quantity: 1, unitValue: 100000, taxAmount: 19000, retention: { id: 6, type: 'Retefuente', percentage: 4 } },
      { description: 'Otro servicio', quantity: 1, unitValue: 200000, taxAmount: 38000, retention: { id: 6, type: 'Retefuente', percentage: 6 } },
      { description: 'ReteIVA', quantity: 1, unitValue: 100000, taxAmount: 19000, retention: { id: 5, type: 'ReteIVA', percentage: 15 } },
    ], retentions: [{ id: 7, type: 'ReteICA', percentage: 4.14 }] }, 'company-1', kind);
    const mock = kind === JarvisResolutionKind.SUPPORT_DOCUMENT ? client.createSupportDocument : client.createInvoice;
    const body = mock.mock.calls[0][0];
    expect(body.with_holding_tax_total).toEqual(expect.arrayContaining([
      { tax_id: 6, tax_amount: '4000.00', taxable_amount: '100000.00', percent: '4' },
      { tax_id: 6, tax_amount: '12000.00', taxable_amount: '200000.00', percent: '6' },
      { tax_id: 5, tax_amount: '2850.00', taxable_amount: '19000.00', percent: '15' },
      { tax_id: 7, tax_amount: '1656.00', taxable_amount: '400000.00', percent: '0.414' },
    ]));
    expect(body.tax_totals.every((tax: any) => tax.tax_id === 1)).toBe(true);
  });

  it.each([JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT])('avanza una vez el consecutivo ocupado y conserva el rechazo sin reenviar ni guardar historial (%s)', async (kind) => {
    const { service, request, client, numbering, history } = setup();
    const error = new BadGatewayException('La DIAN rechazó la factura: Regla: 90, Rechazo: Documento procesado anteriormente.');
    const send = kind === JarvisResolutionKind.SUPPORT_DOCUMENT ? client.createSupportDocument : client.createInvoice;
    send.mockRejectedValue(error);

    await expect(service.createAndSendInvoice(request, 'company-1', kind)).rejects.toBe(error);
    expect(numbering.commitResolutionNumber).toHaveBeenCalledTimes(1);
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith('company-1', kind, 1, expect.any(String));
    expect(send).toHaveBeenCalledTimes(1);
    expect(history.record).not.toHaveBeenCalled();
  });

  it('reserva el consecutivo antes de enviar aunque Nextpyme rechace el XML', async () => {
    const { service, request, client, numbering } = setup();
    client.createInvoice.mockRejectedValue(new BadGatewayException('Regla: ZB01, Fallo en el Schema XML'));
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('ZB01');
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith(
      'company-1',
      JarvisResolutionKind.ELECTRONIC_INVOICE,
      1,
      expect.any(String),
    );
  });

  it('guarda unicamente despues de la emision aceptada', async () => {
    const { service, request, history } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({
      companyId: 'company-1', customerIdentification: '901335977', total: '250000.00', currency: 'COP', prefix: 'FVJ', number: '1',
    }));
  });
  it('no registra como enviada una factura rechazada', async () => {
    const { service, request, client, history } = setup();
    client.createInvoice.mockRejectedValue(new Error('Rechazada'));
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow();
    expect(history.record).not.toHaveBeenCalled();
  });
  it('un fallo de historial no altera el exito del envio ni su numeracion', async () => {
    const { service, request, history, numbering } = setup();
    history.record.mockRejectedValue(new Error('Sin conexion'));
    await expect(service.createAndSendInvoice(request, 'company-1')).resolves.toMatchObject({ success: true });
    expect(numbering.commitResolutionNumber).toHaveBeenCalled();
  });
});

describe('Documento soporte con el mismo flujo de ventas', () => {
  it('envia seller y campos de soporte con token, resolucion e historial propios', async () => {
    const { service, request, client, numbering, history } = setup();
    numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'DSE', number: 1, formNumber: '18764113677438' });
    await service.createAndSendInvoice(request, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(client.createSupportDocument).toHaveBeenCalledWith(expect.objectContaining({
      type_document_id: 11, prefix: 'DSE', resolution_number: '18764113677438',
      seller: expect.objectContaining({ name: 'Cliente' }),
      tax_totals: [{ tax_id: 1, tax_amount: '0.00', taxable_amount: '250000.00', percent: '0.00' }],
      invoice_lines: [expect.objectContaining({
        type_generation_transmition_id: 1,
        start_date: request.issueDate,
        tax_totals: [{ tax_id: 1, tax_amount: '0.00', taxable_amount: '250000.00', percent: '0.00' }],
      })],
    }), 'company-token');
    expect(client.createSupportDocument.mock.calls[0][0]).not.toHaveProperty('customer');
    expect(numbering.allocateResolutionNumber).toHaveBeenCalledWith('company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith('company-1', JarvisResolutionKind.SUPPORT_DOCUMENT, 1, expect.any(String));
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ documentKind: JarvisResolutionKind.SUPPORT_DOCUMENT, cufe: 'support-code' }));
  });

  it('envía seller.name como cadena en documento soporte, aunque el tercero sea persona natural', async () => {
    const { service, request, client, numbering } = setup(' company-token ', {
      name: 'BORDA BELTRAN LAURA SOFIA',
      documentNumber: '1032504904',
      checkDigit: '4',
      municipalityId: 149,
      typeRegimeId: 2,
      entityType: 'natural_person',
    });
    numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'DSJ', number: 1, formNumber: '13028144278805' });
    await service.createAndSendInvoice({
      ...request,
      customerDocumentType: 'CC',
      customerIdentification: '1032504904',
      customerName: 'BORDA BELTRAN LAURA SOFIA',
    }, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
    expect(client.createSupportDocument.mock.calls[0][0].seller.name).toBe(
      'BORDA BELTRAN LAURA SOFIA',
    );
  });
  it('un rechazo no guarda historial; el consecutivo ya se reservó antes del POST', async () => {
    const { service, request, client, numbering, history } = setup();
    client.createSupportDocument.mockRejectedValue(new Error('Rechazado'));
    await expect(service.createAndSendInvoice(request, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT)).rejects.toThrow('Rechazado');
    expect(history.record).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith(
      'company-1',
      JarvisResolutionKind.SUPPORT_DOCUMENT,
      1,
      expect.any(String),
    );
  });
});

describe('Notas credito Jarvis', () => {
  const reference = { number: 'SETP990000605', uuid: 'a'.repeat(96), issueDate: '2026-09-15' };
  it('envía el consecutivo recibido sin exigir ni modificar una resolución local', async () => {
    const { service, request, client, numbering } = setup();
    numbering.allocateResolutionNumber.mockRejectedValue(new Error('Sin configuración local'));
    await service.createAndSendInvoice({ ...request, number: 27, prefix: 'NC', billingReference: reference,
      discrepancyResponseCode: 2, discrepancyResponseDescription: 'Devolución',
    }, 'company-1', JarvisResolutionKind.CREDIT_NOTE);
    expect(client.createCreditNote).toHaveBeenCalledWith(expect.objectContaining({ number: 27, prefix: 'NC' }), 'company-token');
    expect(client.createCreditNote.mock.calls[0][0]).not.toHaveProperty('resolution_number');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
  });
  it('conserva el rechazo del proveedor y el consecutivo explícito sin alterarlo', async () => {
    const { service, request, client, numbering, history } = setup();
    client.createCreditNote.mockRejectedValue(new BadGatewayException('Documento procesado anteriormente'));
    await expect(service.createAndSendInvoice({ ...request, number: 27, prefix: 'NC', billingReference: reference,
      discrepancyResponseCode: 2, discrepancyResponseDescription: 'Devolución',
    }, 'company-1', JarvisResolutionKind.CREDIT_NOTE)).rejects.toThrow('Documento procesado anteriormente');
    expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
    expect(history.record).not.toHaveBeenCalled();
  });
  it('envia referencia, motivo y lineas al servicio correcto y usa numeracion independiente', async () => {
    const {service, request, client, numbering, history} = setup();
    await service.createAndSendInvoice({ ...request, billingReference: reference,
      discrepancyResponseCode: 2, discrepancyResponseDescription: 'Devolucion', seze: '2026', sendmail: true,
      items: [{ description: 'Servicio', quantity: 2, unitValue: 100, discount: 20, taxAmount: 34.2, notes: 'Detalle' }],
      payment: { id: 10 },
      retentions: [{ id: 7, type: 'ReteICA', percentage: 4.14 }],
    }, 'company-1', JarvisResolutionKind.CREDIT_NOTE);
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(client.createSupportDocument).not.toHaveBeenCalled();
    const payload = client.createCreditNote.mock.calls[0][0];
    expect(payload).toEqual(expect.objectContaining({ type_document_id: 4,
      billing_reference: { number: reference.number, uuid: reference.uuid, issue_date: reference.issueDate },
      discrepancyresponsecode: 2, discrepancyresponsedescription: 'Devolucion', sendmail: false, seze: '2026',
      legal_monetary_totals: {
        line_extension_amount: '180.00',
        tax_exclusive_amount: '180.00',
        tax_inclusive_amount: '214.20',
        payable_amount: '214.20',
      },
    }));
    expect(payload).not.toHaveProperty('with_holding_tax_total');
    expect(payload).not.toHaveProperty('payment_form');
    expect(payload).not.toHaveProperty('type_currency_id');
    expect(payload).not.toHaveProperty('allowance_charges');
    expect(payload.legal_monetary_totals).not.toHaveProperty('allowance_total_amount');
    expect(payload.legal_monetary_totals).not.toHaveProperty('charge_total_amount');
    const payloadKeys = Object.keys(payload);
    expect(payloadKeys.indexOf('tax_totals')).toBeLessThan(payloadKeys.indexOf('legal_monetary_totals'));
    expect(payloadKeys.indexOf('legal_monetary_totals')).toBeLessThan(payloadKeys.indexOf('credit_note_lines'));
    expect(payload).not.toHaveProperty('invoice_lines');
    expect(payload).not.toHaveProperty('seller');
    expect(payload).not.toHaveProperty('payment_form');
    expect(payload.credit_note_lines[0]).toEqual(expect.objectContaining({ notes: 'Detalle', line_extension_amount: '180.00', allowance_charges: [expect.objectContaining({amount: '20.00'})] }));
    expect(numbering.allocateResolutionNumber).toHaveBeenCalledWith('company-1', JarvisResolutionKind.CREDIT_NOTE);
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'company-1', documentKind: JarvisResolutionKind.CREDIT_NOTE, cufe: 'credit-code' }));
  });
  it.each([undefined, { ...reference, uuid: 'invalid' }, { ...reference, issueDate: '2026-10-01' }])('rechaza referencia invalida antes de asignar consecutivo', async billingReference => {
    const {service, request, numbering} = setup();
    await expect(service.createAndSendInvoice({ ...request, billingReference, discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo' }, 'company-1', JarvisResolutionKind.CREDIT_NOTE)).rejects.toThrow('factura afectada');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  });
  it('no registra una nota rechazada; el consecutivo ya se reservó antes del POST', async () => {
    const { service, request, client, numbering, history } = setup();
    client.createCreditNote.mockRejectedValue(new BadGatewayException('Rechazada'));
    await expect(service.createAndSendInvoice({ ...request, billingReference: reference, discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo' }, 'company-1', JarvisResolutionKind.CREDIT_NOTE)).rejects.toThrow('Rechazada');
    expect(history.record).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith(
      'company-1',
      JarvisResolutionKind.CREDIT_NOTE,
      1,
      expect.any(String),
    );
  });
});

describe('Notas de ajuste de documento soporte', () => {
  const reference = { number: 'DS1', uuid: 'b'.repeat(96), issueDate: '2026-09-01' };

  it('envía seller y credit_note_lines al sd-credit-note con numeración NDS', async () => {
    const { service, request, client, numbering, history } = setup();
    numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'NDS', number: 1, formNumber: '18764113677438' });
    await service.createAndSendInvoice({
      ...request,
      billingReference: reference,
      discrepancyResponseCode: 2,
      discrepancyResponseDescription: 'Devolución',
      items: [{ description: 'COMISION POR SERVICIOS', quantity: 1, unitValue: 200, taxAmount: 0, code: 'COMISION' }],
    }, 'company-1', JarvisResolutionKind.SUPPORT_CREDIT_NOTE);

    expect(client.createCreditNote).not.toHaveBeenCalled();
    expect(client.createSupportDocument).not.toHaveBeenCalled();
    expect(numbering.allocateResolutionNumber).toHaveBeenCalledWith('company-1', JarvisResolutionKind.SUPPORT_CREDIT_NOTE);
    expect(numbering.ensureSupportCreditNotePrefixOnNextPyme).toHaveBeenCalledWith(
      'company-1',
      'NDS',
      'company-token',
    );
    const payload = client.createSupportCreditNote.mock.calls[0][0];
    expect(payload).toEqual(expect.objectContaining({
      type_document_id: 13,
      prefix: 'NDS',
      resolution_number: '18764113677438',
      billing_reference: { number: 'DS1', uuid: reference.uuid, issue_date: '2026-09-01' },
      discrepancyresponsecode: 2,
    }));
    expect(payload).not.toHaveProperty('customer');
    expect(payload).not.toHaveProperty('invoice_lines');
    expect(payload).not.toHaveProperty('sd_credit_note_lines');
    expect(payload.seller).toEqual(expect.objectContaining({ name: 'Cliente', merchant_registration: '0000000-00', postal_zone_code: '000000' }));
    expect(payload.credit_note_lines[0]).toEqual(expect.objectContaining({
      description: 'COMISION POR SERVICIOS',
      invoiced_quantity: '1',
      price_amount: '200.00',
    }));
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({
      documentKind: JarvisResolutionKind.SUPPORT_CREDIT_NOTE,
      cufe: 'adjustment-code',
    }));
  });

  it('rechaza referencia inválida del documento soporte antes de numerar', async () => {
    const { service, request, numbering } = setup();
    await expect(service.createAndSendInvoice({
      ...request,
      billingReference: { ...reference, uuid: 'corto' },
      discrepancyResponseCode: 2,
      discrepancyResponseDescription: 'Motivo',
    }, 'company-1', JarvisResolutionKind.SUPPORT_CREDIT_NOTE)).rejects.toThrow('documento soporte afectado');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  });
});

describe('Notas credito SIIGO via NextPyme', () => {
  const reference = { number: 'FVJ1', uuid: 'a'.repeat(96), issueDate: '2026-09-16' };

  it('usa contador soft NC desde 1 y envía los campos del credit-note', async () => {
    const { service, request, client, integrations, numbering, siigoNumbering, history } = setup();
    integrations.findByCompanyAndProvider.mockImplementation((_id: string, provider: string) => {
      if (provider === 'JARVIS') return Promise.resolve(null);
      if (provider === 'SIIGO') return Promise.resolve({ credentials: { username: 'u', access_key: 'k' } });
      return Promise.resolve(null);
    });

    await service.createAndSendInvoice({
      ...request,
      billingReference: reference,
      discrepancyResponseCode: 2,
      discrepancyResponseDescription: 'ANULACION DE FACTURA ELECTRONICA',
      observations: 'ANULACION TOTAL DE LA FACTURA ELECTRONICA FVJ1',
      headNote: 'NOTA CREDITO ELECTRONICA - ANULACION DE FACTURA FVJ1',
      footNote: 'NOTA CREDITO ELECTRONICA GENERADA POR JARVIS COLOMBIA S.A.S.',
      seze: '2021-2017',
      items: [{
        description: 'Servicio mensual',
        quantity: 1,
        unitValue: 250000,
        taxAmount: 0,
        notes: 'ANULACION TOTAL DEL SERVICIO FACTURADO EN FVJ1',
        code: '01',
      }],
    }, 'company-1', JarvisResolutionKind.CREDIT_NOTE);

    const payload = client.createCreditNote.mock.calls[0][0];
    expect(payload).toEqual(expect.objectContaining({
      prefix: 'NC',
      number: 1,
      type_document_id: 4,
      billing_reference: {
        number: 'FVJ1',
        uuid: reference.uuid,
        issue_date: '2026-09-16',
      },
      discrepancyresponsecode: 2,
      seze: '2021-2017',
      head_note: 'NOTA CREDITO ELECTRONICA - ANULACION DE FACTURA FVJ1',
      foot_note: 'NOTA CREDITO ELECTRONICA GENERADA POR JARVIS COLOMBIA S.A.S.',
      tax_totals: [{
        tax_id: 1,
        tax_amount: '0.00',
        taxable_amount: '250000.00',
        percent: '0.00',
      }],
    }));
    expect(payload).not.toHaveProperty('resolution_number');
    expect(payload.credit_note_lines[0]).toEqual(expect.objectContaining({
      tax_totals: [{
        tax_id: 1,
        tax_amount: '0.00',
        taxable_amount: '250000.00',
        percent: '0.00',
      }],
      notes: 'ANULACION TOTAL DEL SERVICIO FACTURADO EN FVJ1',
      code: '01',
    }));
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(siigoNumbering.allocateNumber).toHaveBeenCalledWith('company-1');
    expect(siigoNumbering.commitNumber).toHaveBeenCalledWith('company-1', 1);
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({
      documentKind: JarvisResolutionKind.CREDIT_NOTE,
      prefix: 'NC',
    }));
  });
});

describe('invoice source persistence', () => {
  it('records the full accepted request independently of later edits', async () => {
    const { service, request, history } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    const saved = history.record.mock.calls[0][0].sourceRequest;
    expect(saved).toEqual({ ...request, recipientCopyEmails: [], emissionSnapshot: expect.objectContaining({
      buyer: expect.objectContaining({ name: 'Cliente' }),
      items: [{ code: '01', description: 'Servicio', name: 'Servicio' }],
    }) });
    request.items[0].description = 'Changed';
    expect(saved.items[0].description).toBe('Servicio');
  });
});

describe('invoice viewer after issuance', () => {
  it('returns the history ID and stores the XML supplied on successful issuance', async () => {
    const { service, client, history, request } = setup();
    history.record.mockResolvedValue('history-id' as never);
    client.createInvoice.mockResolvedValue({ success: true, xml: Buffer.from('<Invoice/>').toString('base64') } as never);
    const result = await service.createAndSendInvoice(request, 'company');
    expect(result.invoice.historyId).toBe('history-id');
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ invoiceXml: '<Invoice/>' }));
  });
});

describe('Notas debito Jarvis', () => {
  const reference = { number: 'FV100', uuid: 'a'.repeat(96), issueDate: '2026-09-01' };
  it('uses debit fields, preserves copied line values and allocates independent numbering', async () => {
    const { service, request, client, history, numbering } = setup();
    await service.createAndSendInvoice({ ...request, billingReference: reference,
      discrepancyResponseCode: 3, discrepancyResponseDescription: 'Ajuste de valor', observations: 'Observaciones',
      headNote: 'Encabezado', footNote: 'Pie', sendmail: true, seze: 'REF', discountAmount: 10,
      items: [{ description: 'Producto', code: 'ABC', notes: 'Detalle', quantity: 2, unitValue: 100, discount: 20, taxAmount: 34.2, taxId: 1 }],
      retentions: [{ id: 7, type: 'ReteICA', percentage: 4.14 }],
    }, 'company-1', JarvisResolutionKind.DEBIT_NOTE);
    const body = client.createDebitNote.mock.calls[0][0];
    expect(body.type_document_id).toBe(5);
    expect(body.billing_reference).toEqual({ number: 'FV100', uuid: reference.uuid, issue_date: reference.issueDate });
    expect(body).toMatchObject({ discrepancyresponsecode: 3, sendmail: false, notes: 'Observaciones', head_note: 'Encabezado', foot_note: 'Pie', seze: 'REF' });
    expect(body.requested_monetary_totals).toMatchObject({ line_extension_amount: '180.00', tax_exclusive_amount: '180.00', tax_inclusive_amount: '214.20', allowance_total_amount: '10.00', payable_amount: '204.20' });
    expect(body.allowance_charges[0]).toMatchObject({ amount: '10.00', base_amount: '214.20' });
    expect(body.debit_note_lines[0]).toMatchObject({ code: 'ABC', invoiced_quantity: 2, price_amount: '100.00', notes: 'Detalle', line_extension_amount: '180.00' });
    expect(body).not.toHaveProperty('with_holding_tax_total');
    expect(body).not.toHaveProperty('type_currency_id');
    const bodyKeys = Object.keys(body);
    expect(bodyKeys.indexOf('tax_totals')).toBeLessThan(bodyKeys.indexOf('requested_monetary_totals'));
    for (const key of ['legal_monetary_totals', 'invoice_lines', 'credit_note_lines', 'payment_form', 'prefix', 'resolution_number']) expect(body).not.toHaveProperty(key);
    expect(client.createCreditNote).not.toHaveBeenCalled();
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(numbering.allocateResolutionNumber).toHaveBeenCalledWith('company-1', JarvisResolutionKind.DEBIT_NOTE);
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ documentKind: JarvisResolutionKind.DEBIT_NOTE, cufe: 'debit-code' }));
  });
  it('does not record a rejected debit note; consecutive was reserved before POST', async () => {
    const { service, request, client, history, numbering } = setup();
    client.createDebitNote.mockRejectedValue(new BadGatewayException('Rechazada'));
    await expect(service.createAndSendInvoice({ ...request, billingReference: reference, discrepancyResponseCode: 3, discrepancyResponseDescription: 'Motivo' }, 'company-1', JarvisResolutionKind.DEBIT_NOTE)).rejects.toThrow('Rechazada');
    expect(history.record).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith(
      'company-1',
      JarvisResolutionKind.DEBIT_NOTE,
      1,
      expect.any(String),
    );
  });
  it('requires an original invoice reference', async () => {
    const { service, request, client } = setup();
    await expect(service.createAndSendInvoice(request, 'company-1', JarvisResolutionKind.DEBIT_NOTE)).rejects.toThrow('factura afectada');
    expect(client.createDebitNote).not.toHaveBeenCalled();
  });
});

describe('correo NextPyme tras aceptación DIAN', () => {
  it.each([true, false])('registra destinatarios solo si el proveedor confirma el correo: %s', async success => {
    const { service, request, client, history, invoicePdf } = setup('company-token', {
      name: 'Cliente', municipalityId: 149, typeRegimeId: 1, email: 'cliente@correo.com', copyEmails: ['cc@correo.com'],
    });
    history.record.mockResolvedValue('history-id' as never);
    client.sendDocumentEmail.mockResolvedValue({ success });
    await expect(service.createAndSendInvoice(request, 'company-1')).resolves.toMatchObject({ success: true, emailSent: success, ...(success ? {} : { emailWarning: expect.any(String) }) });
    if (success) expect(invoicePdf.recordEmailDelivery).toHaveBeenCalledWith('company-1', 'history-id', ['cliente@correo.com', 'cc@correo.com']);
    else expect(invoicePdf.recordEmailDelivery).not.toHaveBeenCalled();
  });
  it('envía send-email con prefijo, número y correos del cliente y la empresa', async () => {
    const { service, request, client, integrations, invoicePdf } = setup(' company-token ', {
      name: 'Cliente',
      municipalityId: 149,
      typeRegimeId: 1,
      email: 'cliente@correo.com',
    });
    integrations.findByCompanyAndProvider.mockImplementation(
      (_id: string, provider: string) => {
        if (provider === 'JARVIS') {
          return Promise.resolve({
            credentials: { email: 'contabilidad@empresa.com' },
          });
        }
        return Promise.resolve(null);
      },
    );
    invoicePdf.renderGraphicBase64.mockResolvedValue('JVBERi0x');
    client.createInvoice.mockResolvedValue({ success: true, cufe: 'invoice-code' } as never);
    await service.createAndSendInvoice(request, 'company-1');
    expect(invoicePdf.renderGraphicBase64).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        documentKind: 'ELECTRONIC_INVOICE',
        token: 'company-token',
      }),
    );
    expect(client.sendDocumentEmail).toHaveBeenCalledWith(
      {
        prefix: 'FVJ',
        number: '1',
        base64graphicrepresentation: 'JVBERi0x',
        showacceptrejectbuttons: false,
        html_buttons: '',
        html_header: expect.not.stringContaining('JARVIS'),
        html_body: expect.stringContaining('FVJ1'),
        html_footer: expect.stringContaining('https://jarviscol.com'),
        send_email_cc_list_as_email_cc: true,
        alternate_email: 'cliente@correo.com',
        email_cc_list: [{ email: 'contabilidad@empresa.com' }],
      },
      'company-token',
    );
  });

  it('no falla la emisión si NextPyme no puede enviar el correo', async () => {
    const { service, request, client } = setup();
    client.sendDocumentEmail.mockRejectedValue(
      new BadGatewayException('Correo falló'),
    );
    await expect(
      service.createAndSendInvoice(request, 'company-1'),
    ).resolves.toMatchObject({ success: true });
  });

  it('no envía correo si la DIAN rechazó el documento', async () => {
    const { service, request, client } = setup();
    client.createInvoice.mockRejectedValue(new BadGatewayException('Rechazado'));
    await expect(
      service.createAndSendInvoice(request, 'company-1'),
    ).rejects.toThrow('Rechazado');
    expect(client.sendDocumentEmail).not.toHaveBeenCalled();
  });
});

describe('cupo Jarvis al enviar', () => {
  it('permite notas con el cupo agotado', async () => {
    const { service, request, plans, client } = setup();
    plans.assertCanCreateDocuments.mockImplementation(async ({ quantity }) => { if (quantity > 0) throw new Error('Cupo agotado'); });
    await expect(service.createAndSendInvoice({
      ...request,
      billingReference: { number: 'SETP990000605', uuid: 'a'.repeat(96), issueDate: '2026-09-15' },
      discrepancyResponseCode: 2,
      discrepancyResponseDescription: 'Devolución',
    }, 'company-1', JarvisResolutionKind.CREDIT_NOTE)).resolves.toMatchObject({ success: true, noteDocumentCredit: 'APPLIED' });
    expect(client.createInvoice).not.toHaveBeenCalled();
  });
  const reference = { number: 'SETP990000605', uuid: 'a'.repeat(96), issueDate: '2026-09-15' };

  it('descuenta factura de venta', async () => {
    const { service, request, plans } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    expect(plans.assertCanCreateDocuments).toHaveBeenCalledWith({
      companyId: 'company-1',
      provider: 'JARVIS',
      documentType: 'PURCHASE_INVOICE',
      quantity: 1,
    });
  });

  it('descuenta documento soporte', async () => {
    const { service, request, plans } = setup();
    await service.createAndSendInvoice(request, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
    expect(plans.assertCanCreateDocuments).toHaveBeenCalledWith({
      companyId: 'company-1',
      provider: 'JARVIS',
      documentType: 'SUPPORT_DOCUMENT',
      quantity: 1,
    });
  });

  it.each([JarvisResolutionKind.CREDIT_NOTE, JarvisResolutionKind.DEBIT_NOTE, JarvisResolutionKind.SUPPORT_CREDIT_NOTE])('valida vigencia sin consumir cupo para la nota %s', async (kind) => {
    const { service, request, plans } = setup();
    await service.createAndSendInvoice({
      ...request,
      billingReference: reference,
      discrepancyResponseCode: 2,
      discrepancyResponseDescription: 'Devolución',
    }, 'company-1', kind);
    expect(plans.assertCanCreateDocuments).toHaveBeenCalledWith({
      companyId: 'company-1', provider: 'JARVIS', quantity: 0,
      documentType: kind === JarvisResolutionKind.SUPPORT_CREDIT_NOTE ? 'SUPPORT_DOCUMENT' : 'PURCHASE_INVOICE',
    });
    expect(creditUnlimitedNote).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'company-1', `${kind}:FVJ:1`);
  });
});

describe('vendedores internos de facturas', () => {
  it('conserva el archivo en el documento emitido sin enviarlo como campo DIAN', async () => {
    const current = setup();
    const attachment = { name: 'soporte.pdf', mimeType: 'application/pdf', size: 5, dataBase64: Buffer.from('%PDF-').toString('base64') };
    current.dataSource.query.mockResolvedValue([{ attachment }]);
    const draftId = '11111111-1111-4111-8111-111111111111';
    await current.service.createAndSendInvoice({ ...current.request, attachmentDraftId: draftId }, 'company-1');
    const payload = current.client.createInvoice.mock.calls[0][0];
    expect(payload).not.toHaveProperty('attachment');
    expect(payload).not.toHaveProperty('attachmentDraftId');
    expect(current.history.record).toHaveBeenCalledWith(expect.objectContaining({ sourceRequest: expect.objectContaining({ attachment }) }));
    expect(current.history.record.mock.calls[0][0].sourceRequest).not.toHaveProperty('attachmentDraftId');
  });
  it('rechaza un adjunto inexistente antes de enviar o numerar', async () => {
    const current = setup();
    await expect(current.service.createAndSendInvoice({ ...current.request, attachmentDraftId: '11111111-1111-4111-8111-111111111111' }, 'company-1')).rejects.toThrow('adjunto guardado');
    expect(current.client.createInvoice).not.toHaveBeenCalled();
    expect(current.numbering.allocateResolutionNumber).not.toHaveBeenCalled();
  });
  it('conserva el desglose mixto sin agregarlo al payload y emite con la negociación a crédito', async () => {
    const current = setup();
    const cash = { id: '11111111-1111-4111-8111-111111111111', name: 'Efectivo', nextpymeMethodId: 10, negotiation: 'CASH' as const };
    const credit = { id: '22222222-2222-4222-8222-222222222222', name: 'Crédito clientes', nextpymeMethodId: 1, negotiation: 'CREDIT' as const };
    current.dataSource.query.mockResolvedValue([cash, credit]);
    const paymentBreakdown = [cash, credit].map((method, index) => ({ methodId: method.id, methodName: method.name, nextpymeMethodId: method.nextpymeMethodId, negotiation: method.negotiation, amount: index ? 150000 : 100000 }));
    await current.service.createAndSendInvoice({ ...current.request, paymentBreakdown, payment: { id: 1, payment_form_id: 2, due_date: '2026-10-16' } }, 'company-1');
    const body = current.client.createInvoice.mock.calls[0][0];
    expect(body.payment_form).toMatchObject({ payment_form_id: 2, payment_method_id: 1, payment_due_date: '2026-10-16' });
    expect(body).not.toHaveProperty('paymentBreakdown');
    expect(current.history.record).toHaveBeenCalledWith(expect.objectContaining({ sourceRequest: expect.objectContaining({ paymentBreakdown }) }));
  });
  it('conserva vendedores en el historial y no los agrega al payload DIAN', async () => {
    const seller = { id: '11111111-1111-4111-8111-111111111111', name: 'Laura Perez' };
    const baseline = setup();
    await baseline.service.createAndSendInvoice(baseline.request, 'company-1');
    const current = setup();
    current.dataSource.query.mockResolvedValue([seller]);
    await current.service.createAndSendInvoice({ ...current.request, sellerIds: [seller.id] }, 'company-1');
    const body = current.client.createInvoice.mock.calls[0][0];
    expect(body).toEqual(baseline.client.createInvoice.mock.calls[0][0]);
    expect(JSON.stringify(body)).not.toContain(seller.name);
    expect(body).not.toHaveProperty('sellerIds');
    expect(body).not.toHaveProperty('sellers');
    expect(current.history.record).toHaveBeenCalledWith(expect.objectContaining({ sourceRequest: expect.objectContaining({ sellers: [seller] }) }));
  });
  it('rechaza vendedores de otra empresa antes de emitir', async () => {
    const { service, request, client } = setup();
    await expect(service.createAndSendInvoice({ ...request, sellerIds: ['11111111-1111-4111-8111-111111111111'] }, 'company-1')).rejects.toThrow('no pertenecen');
    expect(client.createInvoice).not.toHaveBeenCalled();
  });
});


describe('fecha autom?tica de los documentos de venta', () => {
  it.each([
    [JarvisResolutionKind.ELECTRONIC_INVOICE, 'createInvoice'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
  ] as const)('emite %s con hoy en Colombia y conserva la fecha de la factura afectada', async (kind, method) => {
    jest.setSystemTime(new Date('2026-11-12T02:00:00Z'));
    const { service, request, client, history } = setup();
    const original = { ...request, issueDate: '2026-09-16',
      payment: { id: 10, payment_form_id: 1, due_date: '2026-09-16' },
      billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' },
      discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo',
    };
    await service.createAndSendInvoice(original, 'company-1', kind);
    const payload = client[method].mock.calls[0][0];
    expect(payload.date).toBe('2026-11-11');
    expect(history.record.mock.calls[0][0]).toMatchObject({ issueDate: '2026-11-11', sourceRequest: { issueDate: '2026-11-11' } });
    if (kind === JarvisResolutionKind.ELECTRONIC_INVOICE) expect(payload.payment_form.payment_due_date).toBe('2026-11-11');
    else expect(payload.billing_reference.issue_date).toBe('2026-09-15');
    expect(original.issueDate).toBe('2026-09-16');
  });

  it('actualiza la fecha al pasar la medianoche de Colombia', async () => {
    jest.setSystemTime(new Date('2026-11-12T04:59:59Z'));
    const { service, request, client } = setup();
    await service.createAndSendInvoice(request, 'company-1');
    jest.setSystemTime(new Date('2026-11-12T05:00:00Z'));
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls.map(call => call[0].date)).toEqual(['2026-11-11', '2026-11-12']);
  });
});


describe('consulta RADIAN en NextPyme antes de emitir notas', () => {
  it.each([JarvisResolutionKind.CREDIT_NOTE, JarvisResolutionKind.DEBIT_NOTE])('bloquea %s aceptada sin asignar consecutivo ni enviarla', async kind => {
    const { service, request, client, numbering, history } = setup();
    client.getInvoiceRadianStatus.mockResolvedValue({ accepted: true, eventCodes: ['034'] });
    const billingReference = { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' };
    await expect(service.createAndSendInvoice({ ...request, billingReference, discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo' }, 'company-1', kind)).rejects.toThrow('aceptación en RADIAN');
    expect(client.getInvoiceRadianStatus).toHaveBeenCalledWith(billingReference.uuid, 'company-token');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(client.createCreditNote).not.toHaveBeenCalled();
    expect(client.createDebitNote).not.toHaveBeenCalled();
    expect(history.record).not.toHaveBeenCalled();
  });
  it('no emite ni numera cuando NextPyme no confirma la consulta', async () => {
    const { service, request, client, numbering } = setup();
    client.getInvoiceRadianStatus.mockRejectedValue(new Error('Consulta sin confirmar'));
    await expect(service.createAndSendInvoice({ ...request, billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' }, discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo' }, 'company-1', JarvisResolutionKind.CREDIT_NOTE)).rejects.toThrow('sin confirmar');
    expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
    expect(client.createCreditNote).not.toHaveBeenCalled();
  });
});

describe('consecutivos mayores al último enviado del prefijo', () => {
  it.each([
    [JarvisResolutionKind.ELECTRONIC_INVOICE, 'createInvoice'],
    [JarvisResolutionKind.SUPPORT_DOCUMENT, 'createSupportDocument'],
    [JarvisResolutionKind.CREDIT_NOTE, 'createCreditNote'],
    [JarvisResolutionKind.DEBIT_NOTE, 'createDebitNote'],
  ] as const)('corrige un contador atrasado en %s antes de enviarlo', async (kind, method) => {
    const { service, request, client, numbering, history } = setup();
    history.lastIssuedNumber.mockResolvedValue(42);
    await service.createAndSendInvoice({ ...request, billingReference: { number: 'FV1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' }, discrepancyResponseCode: 2, discrepancyResponseDescription: 'Motivo' }, 'company-1', kind);
    expect(history.lastIssuedNumber).toHaveBeenCalledWith('company-1', kind, 'FVJ');
    expect(numbering.commitResolutionNumber).toHaveBeenCalledWith('company-1', kind, 43, 'FVJ');
    expect(client[method].mock.calls[0][0].number).toBe(43);
    expect(numbering.commitResolutionNumber.mock.invocationCallOrder[0]).toBeLessThan(client[method].mock.invocationCallOrder[0]);
  });

  it('respeta las reservas mayores al historial para no reutilizar un número en curso', async () => {
    const { service, request, client, numbering, history } = setup();
    history.lastIssuedNumber.mockResolvedValue(42);
    numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'FVJ', number: 50, formNumber: 'res' });
    await service.createAndSendInvoice(request, 'company-1');
    expect(client.createInvoice.mock.calls[0][0].number).toBe(50);
  });

  it('no envía si el último consecutivo agotó el rango autorizado', async () => {
    const { service, request, client, numbering, history } = setup();
    history.lastIssuedNumber.mockResolvedValue(10);
    numbering.allocateResolutionNumber.mockResolvedValue({ prefix: 'FVJ', number: 1, toNumber: 10, formNumber: 'res' } as never);
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('agotó');
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
  });

  it('no numera ni envía si no puede consultar el último consecutivo', async () => {
    const { service, request, client, numbering, history } = setup();
    history.lastIssuedNumber.mockRejectedValue(new Error('Historial no disponible'));
    await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('Historial no disponible');
    expect(client.createInvoice).not.toHaveBeenCalled();
    expect(numbering.commitResolutionNumber).not.toHaveBeenCalled();
  });

  it('un fallo de actualización tardía no convierte un documento aceptado en un error de emisión', async () => {
    const { service, request, client, numbering } = setup();
    client.createInvoice.mockResolvedValue({ success: true, number: 25 } as never);
    numbering.commitResolutionNumber.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error('Contador no disponible'));
    await expect(service.createAndSendInvoice(request, 'company-1')).resolves.toMatchObject({ success: true });
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    expect(numbering.commitResolutionNumber).toHaveBeenLastCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, 25, 'FVJ');
  });
});

it('usa el correo alternativo únicamente en el envío inicial, sin modificar el tercero', async () => {
  const tercero = { name: 'Cliente', municipalityId: 149, typeRegimeId: 1, email: 'original@example.com', copyEmails: [] };
  const s = setup('company-token', tercero);
  await s.service.createAndSendInvoice({ ...s.request, recipientEmail: 'envio@example.com' }, 'company-1');
  expect(s.client.sendDocumentEmail).toHaveBeenCalledWith(expect.objectContaining({ alternate_email: 'envio@example.com' }), 'company-token');
  expect(tercero.email).toBe('original@example.com');
  expect(s.history.record).toHaveBeenCalledWith(expect.objectContaining({ sourceRequest: expect.objectContaining({ recipientEmail: 'envio@example.com' }) }));
});
it('rechaza un correo alternativo inválido antes de emitir', async () => {
  const s = setup();
  await expect(s.service.createAndSendInvoice({ ...s.request, recipientEmail: 'inválido' }, 'company-1')).rejects.toThrow('correo de envío');
  expect(s.client.createInvoice).not.toHaveBeenCalled();
});

describe('recuperación automática de una factura de admin con respuesta perdida', () => {
  const draftId = '11111111-1111-4111-8111-111111111111';
  it('registra y confirma la emisión existente sin un segundo POST de factura', async () => {
    const { service, client, request, companies, history, draftNumbering } = setup();
    companies.findById.mockResolvedValue({ nextPymeToken: 'company-token', nit: '900123456' } as never);
    client.createInvoice.mockRejectedValueOnce(new BadGatewayException('Respuesta perdida'));
    client.recoverAcceptedInvoiceByNumber.mockResolvedValue({ success: true, cufe: 'a'.repeat(96), number: 1, prefix: 'FVJ' } as never);
    history.record.mockResolvedValue('recovered-history' as never);
    const result = await service.createAndSendInvoice({ ...request, draftId }, 'company-1');
    expect(result).toMatchObject({ success: true, invoice: { historyId: 'recovered-history', cufe: 'a'.repeat(96) } });
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    expect(client.recoverAcceptedInvoiceByNumber).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'FVJ', number: 1, issuerNit: '900123456', customerIdentification: request.customerIdentification }), 'company-token');
    expect(history.record).toHaveBeenCalledTimes(1);
    expect(draftNumbering.complete).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, 'recovered-history');
    expect(draftNumbering.fail).not.toHaveBeenCalled();
  });
  it('mantiene la reserva incierta si el proveedor todavía no confirma la emisión', async () => {
    const { service, client, request, history, draftNumbering } = setup();
    client.createInvoice.mockRejectedValueOnce(new BadGatewayException('Respuesta perdida'));
    await expect(service.createAndSendInvoice({ ...request, draftId }, 'company-1')).rejects.toThrow('Respuesta perdida');
    expect(client.createInvoice).toHaveBeenCalledTimes(1);
    expect(client.recoverAcceptedInvoiceByNumber).toHaveBeenCalledTimes(1);
    expect(history.record).not.toHaveBeenCalled();
    expect(draftNumbering.fail).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, true);
  });
  it('permite corregir un rechazo definitivo sin consultar ni registrar una emisión', async () => {
    const { service, client, request, history, draftNumbering } = setup();
    client.createInvoice.mockRejectedValueOnce(new JarvisDocumentRejectionException('Datos rechazados'));
    await expect(service.createAndSendInvoice({ ...request, draftId }, 'company-1')).rejects.toThrow('Datos rechazados');
    expect(client.recoverAcceptedInvoiceByNumber).not.toHaveBeenCalled();
    expect(history.record).not.toHaveBeenCalled();
    expect(draftNumbering.fail).toHaveBeenCalledWith('company-1', JarvisResolutionKind.ELECTRONIC_INVOICE, draftId, false);
  });
});

it('no vuelve a imprimir la respuesta completa de venta al registrar el resultado de emisión', async () => {
  const { service, client, request } = setup();
  const response = { success: true, message: 'Factura autorizada', send_email_success: false, send_email_date_time: null,
    ResponseDian: { IsValid: true, StatusCode: '00', XmlBytesBase64: 'DIAN_XML_PRIVATE' }, xml: 'INVOICE_XML_PRIVATE' };
  client.createInvoice.mockResolvedValue(response as never);
  const log = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
  try {
    await expect(service.createAndSendInvoice(request, 'company-1')).resolves.toMatchObject({ success: true });
    const responses = log.mock.calls.filter(call => String(call[0]).includes('Respuesta NextPyme'));
    expect(responses).toHaveLength(1);
    expect(String(responses[0][0])).toContain('"StatusCode":"00"');
    expect(String(responses[0][0])).toContain('"send_email_success":false');
    expect(String(responses[0][0])).not.toContain('_PRIVATE');
  } finally { log.mockRestore(); }
});


it('confirma el correo aunque falle el registro del historial, sin repetir el envio', async () => {
  const { service, request, client, history, invoicePdf } = setup('company-token', {
    name: 'Cliente', municipalityId: 149, typeRegimeId: 1, email: 'cliente@example.com',
  });
  history.record.mockResolvedValue('history-id' as never);
  invoicePdf.recordEmailDelivery.mockRejectedValue(new Error('Database unavailable') as never);
  const result = await service.createAndSendInvoice(request, 'company-1');
  expect(result).toMatchObject({ success: true, emailSent: true });
  expect(result.emailWarning).toBeUndefined();
  expect(client.createInvoice).toHaveBeenCalledTimes(1);
  expect(client.sendDocumentEmail).toHaveBeenCalledTimes(1);
});

it('distingue correo pendiente de factura rechazada si falla el envio sin anexo', async () => {
  const { service, request, client, draftNumbering } = setup();
  client.sendDocumentEmail.mockRejectedValue(new Error('Mail service unavailable'));
  const result = await service.createAndSendInvoice({ ...request, draftId: '11111111-1111-4111-8111-111111111111' }, 'company-1');
  expect(result).toMatchObject({ success: true, emailSent: false, emailWarning: expect.stringContaining('No vuelvas a crear') });
  expect(draftNumbering.complete).toHaveBeenCalled();
  expect(draftNumbering.fail).not.toHaveBeenCalled();
  expect(client.createInvoice).toHaveBeenCalledTimes(1);
});

it('confirma DIAN antes de esperar la respuesta del correo', async () => {
  const { service, request, client, draftNumbering } = setup();
  let finishEmail!: (value: { success: boolean }) => void;
  let emailStarted!: () => void;
  const started = new Promise<void>(resolve => { emailStarted = resolve; });
  client.sendDocumentEmail.mockImplementation(() => {
    emailStarted();
    return new Promise(resolve => { finishEmail = resolve; });
  });
  const pending = service.createAndSendInvoice({ ...request, draftId: '11111111-1111-4111-8111-111111111111' }, 'company-1');
  await started;
  expect(draftNumbering.complete).toHaveBeenCalled();
  finishEmail({ success: true });
  await expect(pending).resolves.toMatchObject({ success: true, emailSent: true });
});

it('sends the actual catalog ID for an additional document code instead of falling back to NIT',async()=>{
  const {service,request,client,catalog}=setup('company-token',{name:'Persona',documentNumber:'12345678',municipalityId:149,typeRegimeId:1,documentType:'48'});
  catalog.resolveDocumentIdentificationId.mockResolvedValue(808);
  await service.createAndSendInvoice({...request,customerDocumentType:'48'},'company-1');
  expect(catalog.resolveDocumentIdentificationId).toHaveBeenCalledWith('48','company-1');
  expect(client.createInvoice.mock.calls[0][0].customer.type_document_identification_id).toBe(808);
});

it('uses the saved provider ID on invoices without resolving the type text again',async()=>{
  const {service,request,client,catalog}=setup('company-token',{name:'Persona',documentNumber:'12345678',municipalityId:149,typeRegimeId:1,documentType:'48',typeDocumentIdentificationId:808});
  await service.createAndSendInvoice({...request,customerDocumentType:'48'},'company-1');
  expect(client.createInvoice.mock.calls[0][0].customer.type_document_identification_id).toBe(808);
  expect(catalog.resolveDocumentIdentificationId).not.toHaveBeenCalled();
});

it.each(['CC', 'CE', '50', '42'])('sends support seller %s as NIT with its saved DV', async documentType => {
  const {service,request,client,catalog}=setup('company-token',{
    name:'Proveedor extranjero', documentNumber:'76351287', municipalityId:149,
    typeRegimeId:1, documentType, typeDocumentIdentificationId:991, checkDigit:'8',
  });
  await service.createAndSendInvoice({...request, customerDocumentType:documentType, customerIdentification:'76351287'},'company-1',JarvisResolutionKind.SUPPORT_DOCUMENT);
  const seller=client.createSupportDocument.mock.calls[0][0].seller;
  expect(seller.identification_number).toBe(76351287);
  expect(seller.type_document_identification_id).toBe(6);
  expect(seller.dv).toBe(8);
  expect(catalog.resolveDocumentIdentificationId).toHaveBeenCalledWith('NIT', 'company-1');
});

describe('explicit support supplier fiscal residence', () => {
  it.each([JarvisResolutionKind.SUPPORT_DOCUMENT,JarvisResolutionKind.SUPPORT_CREDIT_NOTE])('sends NextPyme operation 24 only when requested for %s', async kind => {
    const {service,request,client}=setup('company-token',{
      name:'Proveedor extranjero',documentType:'50',documentNumber:'76351287',
      typeDocumentIdentificationId:9,municipalityId:149,typeRegimeId:2,
    });
    await service.createAndSendInvoice({...request,customerDocumentType:'50',supportNonResident:true,
      billingReference:{number:'DOC1',uuid:'a'.repeat(96),issueDate:'2026-09-15'},
      discrepancyResponseCode:1,discrepancyResponseDescription:'Corrección',
    },'company-1',kind);
    const call=kind===JarvisResolutionKind.SUPPORT_DOCUMENT?client.createSupportDocument:client.createSupportCreditNote;
    expect(call.mock.calls[0][0]).toMatchObject({type_operation_id:24,seller:{type_document_identification_id:6}});
  });
  it.each([false,undefined])('does not infer non-residence from a foreign ID when the option is %s', async supportNonResident => {
    const {service,request,client}=setup('company-token',{name:'Proveedor',documentType:'50',typeDocumentIdentificationId:9,municipalityId:149,typeRegimeId:2});
    await service.createAndSendInvoice({...request,customerDocumentType:'50',supportNonResident},'company-1',JarvisResolutionKind.SUPPORT_DOCUMENT);
    expect(client.createSupportDocument.mock.calls[0][0]).not.toHaveProperty('type_operation_id');
  });
  it('does not apply the support operation to sales invoices',async()=>{
    const {service,request,client}=setup();
    await service.createAndSendInvoice({...request,supportNonResident:true},'company-1');
    expect(client.createInvoice.mock.calls[0][0]).not.toHaveProperty('type_operation_id');
  });
  it('rejects a string boolean instead of silently selecting a fiscal condition',async()=>{
    const {service,request,client}=setup();
    await expect(service.createAndSendInvoice({...request,supportNonResident:'false' as never},'company-1',JarvisResolutionKind.SUPPORT_DOCUMENT)).rejects.toThrow('verdadera o falsa');
    expect(client.createSupportDocument).not.toHaveBeenCalled();
  });
});

it.each([JarvisResolutionKind.SUPPORT_DOCUMENT,JarvisResolutionKind.SUPPORT_CREDIT_NOTE])('sends foreign exchange data without converting amounts in %s',async kind=>{
  const {service,request,client,catalog}=setup();
  catalog.resolveCurrencyId.mockResolvedValue(991);
  await service.createAndSendInvoice({...request,currency:'USD',exchangeRate:{currency:'USD',rate:3678.15,date:'2026-06-01'},
    billingReference:{number:'DOC1',uuid:'a'.repeat(96),issueDate:'2026-09-15'},discrepancyResponseCode:1,discrepancyResponseDescription:'Corrección',
  },'company-1',kind);
  const call=kind===JarvisResolutionKind.SUPPORT_DOCUMENT?client.createSupportDocument:client.createSupportCreditNote;
  expect(call.mock.calls[0][0]).toMatchObject({idcurrency:'991',calculationrate:'3678.15',calculationratedate:'2026-06-01',legal_monetary_totals:{payable_amount:'250000.00'}});
});
it('rejects foreign support without a rate before allocating numbering or contacting NextPyme',async()=>{
  const {service,request,client,numbering}=setup();
  await expect(service.createAndSendInvoice({...request,currency:'USD'},'company-1',JarvisResolutionKind.SUPPORT_DOCUMENT)).rejects.toThrow('tasa de cambio');
  expect(client.createSupportDocument).not.toHaveBeenCalled();
  expect(numbering.allocateResolutionNumber).not.toHaveBeenCalled();
});

it.each([true, false])('usa la residencia guardada (%s) antes que la del borrador', async isNonResident => {
  const { service, request, client } = setup('company-token', { name: 'Proveedor', documentType: 'CC', municipalityId: 149, typeRegimeId: 2, isNonResident });
  await service.createAndSendInvoice({ ...request, supportNonResident: !isNonResident }, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
  const payload = client.createSupportDocument.mock.calls[0][0];
  if (isNonResident) expect(payload).toHaveProperty('type_operation_id', 24);
  else expect(payload).not.toHaveProperty('type_operation_id');
});

it.each([JarvisResolutionKind.SUPPORT_DOCUMENT, JarvisResolutionKind.SUPPORT_CREDIT_NOTE])('rejects a missing NIT supplier DV in %s without defaulting to zero', async kind => {
  const { service, request, client, draftNumbering } = setup('company-token', { name: 'Proveedor', documentType: 'NIT', checkDigit: null, municipalityId: 149, typeRegimeId: 2 });
  await expect(service.createAndSendInvoice({ ...request, billingReference: { number: 'DOC1', uuid: 'a'.repeat(96), issueDate: '2026-09-15' }, discrepancyResponseCode: 1, discrepancyResponseDescription: 'Corrección' }, 'company-1', kind)).rejects.toThrow('dígito de verificación');
  expect(client.createSupportDocument).not.toHaveBeenCalled();
  expect(client.createSupportCreditNote).not.toHaveBeenCalled();
  expect(draftNumbering.claim).not.toHaveBeenCalled();
});
it('blocks a support supplier with missing DV even if saved as CC', async () => {
  const { service, request, client, draftNumbering } = setup('company-token', { name: 'Proveedor', documentType: 'CC', typeDocumentIdentificationId: 3, checkDigit: null, municipalityId: 149, typeRegimeId: 2 });
  await expect(service.createAndSendInvoice({ ...request, customerDocumentType: 'CC' }, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT)).rejects.toThrow('dígito de verificación');
  expect(client.createSupportDocument).not.toHaveBeenCalled();
  expect(draftNumbering.claim).not.toHaveBeenCalled();
});
it('uses the NIT catalog ID for support without changing the saved supplier type', async () => {
  const supplier = { name: 'Proveedor', documentType: 'CC', typeDocumentIdentificationId: 3, checkDigit: '0', municipalityId: 149, typeRegimeId: 2 };
  const { service, request, client, catalog } = setup('company-token', supplier);
  catalog.resolveDocumentIdentificationId.mockResolvedValue(606);
  await service.createAndSendInvoice({ ...request, customerDocumentType: 'CC' }, 'company-1', JarvisResolutionKind.SUPPORT_DOCUMENT);
  expect(client.createSupportDocument.mock.calls[0][0].seller).toMatchObject({ type_document_identification_id: 606, dv: 0 });
  expect(supplier).toMatchObject({ documentType: 'CC', typeDocumentIdentificationId: 3 });
});
it('still blocks sales invoices with missing NIT DV', async () => {
  const { service, request, client } = setup('company-token', { name: 'Cliente', documentType: 'NIT', checkDigit: null, municipalityId: 149, typeRegimeId: 2 });
  await expect(service.createAndSendInvoice(request, 'company-1')).rejects.toThrow('dígito de verificación');
  expect(client.createInvoice).not.toHaveBeenCalled();
});
