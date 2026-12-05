import { SiigoPurchaseSyncJobStatus } from '../../integration/enums/siigo-purchase-sync-job-status.enum';
import { PurchaseInvoiceImportWorkerService } from './purchase-invoice-import-worker.service';
import { PurchaseInvoiceImportJobStatus } from '../enums/purchase-invoice-import-job-status.enum';
import { PurchaseInvoiceImportRowStatus } from '../enums/purchase-invoice-import-row-status.enum';
import type { DianSalesInvoiceRow } from '../helpers/sales-invoice-excel.helper';

describe('destino persistido del importador', () => {
  it.each(['SIIGO', 'JARVIS'])('conserva %s aunque la empresa tenga otra integración activa', async (provider) => {
    const context = buildService({
      jobRowsRepository: {
        countOutstandingByJob: jest.fn().mockResolvedValue(1),
        claimPendingBatch: jest.fn().mockResolvedValue([buildJobRow()]),
      },
      nextPymeApiClient: {
        getInvoiceByCufe: jest.fn().mockResolvedValue({
          outcome: 'found', attempts: 1, retryDelayMs: 0,
          data: { seller: { identification_number: '900123456' }, legal_monetary_totals: { payable_amount: '100000' }, invoice_lines: [] },
        }),
      },
      electronicDocumentService: {
        resolveDocumentProvider: jest.fn().mockResolvedValue(provider === 'SIIGO' ? 'JARVIS' : 'SIIGO'),
        createFromPurchaseInvoiceRows: jest.fn().mockResolvedValue({
          documentsCreated: 1, documentsReused: 0, itemsTotal: 1, documentsSkippedByPlanLimit: 0,
          rows: [{ cufe: 'cufe-1', documentId: 'doc-1', skippedByPlanLimit: false }],
        }),
      },
    });

    await (context.service as any).processOneBatchForJob(buildJob({ provider }));

    expect(context.electronicDocumentService.createFromPurchaseInvoiceRows).toHaveBeenCalledWith(expect.any(Array), 'company-1', provider);
    expect(context.electronicDocumentService.resolveDocumentProvider).not.toHaveBeenCalled();
    const selected = provider === 'SIIGO' ? context.siigoDocumentPreparationService : context.jarvisDocumentPreparationService;
    const other = provider === 'SIIGO' ? context.jarvisDocumentPreparationService : context.siigoDocumentPreparationService;
    expect(selected.prepareDocumentsInBackground).toHaveBeenCalledWith(['doc-1'], 'company-1');
    expect(other.prepareDocumentsInBackground).not.toHaveBeenCalled();
    expect(context.siigoPurchaseAiClassificationService.classifyDocumentsInBackground).toHaveBeenCalledTimes(provider === 'SIIGO' ? 1 : 0);
  });
});

function buildRawRow(
  overrides: Partial<DianSalesInvoiceRow> = {},
): DianSalesInvoiceRow {
  return {
    cufe: 'cufe-1',
    documentType: 'Factura electrónica',
    folio: '1',
    prefix: 'F',
    currency: 'COP',
    paymentForm: 'Contado',
    paymentMethod: 'Efectivo',
    issueDate: '01-01-2026',
    receptionDate: '01-01-2026',
    issuerNit: '900123456',
    issuerName: 'Proveedor SAS',
    receiverNit: '800123456',
    receiverName: 'Empresa SAS',
    iva: 0,
    total: 100000,
    status: 'ok',
    group: 'Recibido',
    ...overrides,
  };
}

function buildJobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    jobId: 'job-1',
    rowIndex: 1,
    cufe: 'cufe-1',
    issuerNit: '900123456',
    issuerName: 'Proveedor SAS',
    status: PurchaseInvoiceImportRowStatus.PROCESSING,
    errorMessage: null,
    documentId: null,
    rawRow: buildRawRow(),
    processedAt: null,
    processingAt: new Date(),
    attempts: 1,
    createdAt: new Date(),
    ...overrides,
  };
}

function buildJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    companyId: 'company-1',
    status: PurchaseInvoiceImportJobStatus.RUNNING,
    fileName: 'facturas.xlsx',
    processedRows: 0,
    totalRows: 2,
    itemsTotal: null,
    documentsCreated: null,
    documentIds: null,
    records: null,
    validationReport: null,
    errorMessage: null,
    startedAt: new Date(),
    completedAt: null,
    ...overrides,
  };
}

function buildService(
  overrides: {
    jobRowsRepository?: Record<string, unknown>;
    jobsRepository?: Record<string, unknown>;
    electronicDocumentService?: Record<string, unknown>;
    nextPymeApiClient?: Record<string, unknown>;
    historySync?: Record<string, unknown>;
  } = {},
) {
  const jobsRepository = {
    patch: jest.fn().mockResolvedValue(undefined),
    applyBatchResults: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn().mockResolvedValue(null),
    ...overrides.jobsRepository,
  };
  const jobRowsRepository = {
    countOutstandingByJob: jest.fn().mockResolvedValue(0),
    claimPendingBatch: jest.fn().mockResolvedValue([]),
    saveMany: jest.fn().mockResolvedValue(undefined),
    countByStatus: jest.fn().mockResolvedValue([]),
    ...overrides.jobRowsRepository,
  };
  const electronicDocumentService = {
    createFromPurchaseInvoiceRows: jest.fn(),
    resolveDocumentProvider: jest.fn().mockResolvedValue('SIIGO'),
    ...overrides.electronicDocumentService,
  };
  const nextPymeApiClient = {
    getInvoiceByCufe: jest.fn(),
    ...overrides.nextPymeApiClient,
  };
  const companiesRepository = { findInvoiceContextById: jest.fn().mockResolvedValue(null) };
  const siigoDocumentPreparationService = {
    prepareDocumentsInBackground: jest.fn(),
  };
  const siigoPurchaseAiClassificationService = {
    classifyDocumentsInBackground: jest.fn(),
  };
  const jarvisDocumentPreparationService = {
    prepareDocumentsInBackground: jest.fn(),
  };
  const statusService = {
    getStatus: jest.fn().mockResolvedValue({ jobId: 'job-1' }),
  };
  const postgresNotifyService = {
    publish: jest.fn().mockResolvedValue(undefined),
  };
  const configService = {
    get: jest.fn((key: string) => {
      const values: Record<string, unknown> = {
        'purchaseInvoiceImport.batchSize': 20,
        'purchaseInvoiceImport.concurrency': 4,
      };
      return values[key];
    }),
  };

  const historySync = {
    getLatestStatus: jest.fn().mockResolvedValue({ status: SiigoPurchaseSyncJobStatus.COMPLETED, completedAt: new Date(Date.now() + 60000) }),
    syncAndWait: jest.fn().mockResolvedValue(undefined),
    ...overrides.historySync,
  };

  const subscription = { assertCanMutate: jest.fn().mockResolvedValue(undefined) };
  const service = new PurchaseInvoiceImportWorkerService(
    configService as any,
    companiesRepository as any,
    electronicDocumentService as any,
    nextPymeApiClient as any,
    siigoDocumentPreparationService as any,
    siigoPurchaseAiClassificationService as any,
    jarvisDocumentPreparationService as any,
    jobsRepository as any,
    jobRowsRepository as any,
    statusService as any,
    postgresNotifyService as any,
    historySync as any,
    subscription as any,
  );

  return {
    service,
    subscription,
    historySync,
    companiesRepository,
    jobsRepository,
    jobRowsRepository,
    electronicDocumentService,
    nextPymeApiClient,
    siigoDocumentPreparationService,
    siigoPurchaseAiClassificationService,
    jarvisDocumentPreparationService,
    postgresNotifyService,
  };
}

it('detiene un lote si la suscripción vence mientras la importación está en cola', async () => {
  const context = buildService({});
  context.subscription.assertCanMutate.mockRejectedValue(new Error('Suscripción vencida'));
  await expect((context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO' }))).rejects.toThrow('vencida');
  expect(context.jobRowsRepository.claimPendingBatch).not.toHaveBeenCalled();
  expect(context.electronicDocumentService.createFromPurchaseInvoiceRows).not.toHaveBeenCalled();
  expect(context.nextPymeApiClient.getInvoiceByCufe).not.toHaveBeenCalled();
});

describe('PurchaseInvoiceImportWorkerService.processOneBatchForJob (private, vía cast)', () => {
  it('separa filas exitosas de fallidas y solo crea documentos para las exitosas del lote', async () => {
    const successRow = buildJobRow({
      id: 'row-1',
      rowIndex: 1,
      cufe: 'cufe-ok',
      rawRow: buildRawRow({ cufe: 'cufe-ok' }),
    });
    const failedRow = buildJobRow({
      id: 'row-2',
      rowIndex: 2,
      cufe: 'cufe-missing',
      rawRow: buildRawRow({ cufe: 'cufe-missing' }),
    });

    const {
      service,
      jobRowsRepository,
      electronicDocumentService,
      nextPymeApiClient,
    } = buildService({
      jobRowsRepository: {
        countOutstandingByJob: jest.fn().mockResolvedValue(2),
        claimPendingBatch: jest.fn().mockResolvedValue([successRow, failedRow]),
      },
      nextPymeApiClient: {
        getInvoiceByCufe: jest.fn((cufe: string) =>
          cufe === 'cufe-ok'
            ? Promise.resolve({
                outcome: 'found',
                data: {
                  seller: { identification_number: '900123456' },
                  legal_monetary_totals: { payable_amount: '100000' },
                  invoice_lines: [],
                },
                attempts: 1,
                retryDelayMs: 0,
              })
            : Promise.resolve({
                outcome: 'not_found',
                attempts: 1,
                retryDelayMs: 0,
              }),
        ),
      },
      electronicDocumentService: {
        createFromPurchaseInvoiceRows: jest.fn().mockResolvedValue({
          documentsCreated: 1,
          documentsReused: 0,
          itemsTotal: 1,
          documentsSkippedByPlanLimit: 0,
          rows: [
            { cufe: 'cufe-ok', documentId: 'doc-1', skippedByPlanLimit: false },
          ],
        }),
      },
    });

    await (service as any).processOneBatchForJob(buildJob());

    // Solo se le pide crear documentos a NextPyme por la fila exitosa —
    // la fallida (not_found) nunca llega a createFromPurchaseInvoiceRows.
    expect(
      electronicDocumentService.createFromPurchaseInvoiceRows,
    ).toHaveBeenCalledTimes(1);
    const [rowsWithPayload] =
      electronicDocumentService.createFromPurchaseInvoiceRows.mock.calls[0];
    expect(rowsWithPayload).toHaveLength(1);

    // Ambas filas del lote quedan persistidas con su resultado final.
    const savedBatches = jobRowsRepository.saveMany.mock.calls;
    const allSavedRows = savedBatches.flatMap(([rows]) => rows);
    const savedSuccess = allSavedRows.find((row: any) => row.id === 'row-1');
    const savedFailed = allSavedRows.find((row: any) => row.id === 'row-2');

    expect(savedSuccess.status).toBe(PurchaseInvoiceImportRowStatus.SUCCESS);
    expect(savedSuccess.documentId).toBe('doc-1');
    expect(savedFailed.status).toBe(PurchaseInvoiceImportRowStatus.FAILED);
    expect(savedFailed.errorMessage).toContain('No se encontró la factura');
    expect(nextPymeApiClient.getInvoiceByCufe).toHaveBeenCalledTimes(2);
  });

  it('no vuelve a disparar preparación de proveedor/cuenta para una fila reusada (mismo CUFE que un documento ya existente) — bug real reportado: reimportar facturas ya en BD hacía que el frontend esperara una revisión de proveedor que nunca iba a pasar', async () => {
    const reusedRow = buildJobRow({
      id: 'row-1',
      rowIndex: 1,
      cufe: 'cufe-reused',
      rawRow: buildRawRow({ cufe: 'cufe-reused' }),
    });

    const {
      service,
      siigoDocumentPreparationService,
      siigoPurchaseAiClassificationService,
      jobRowsRepository,
      jobsRepository,
    } = buildService({
      jobRowsRepository: {
        countOutstandingByJob: jest.fn().mockResolvedValue(1),
        claimPendingBatch: jest.fn().mockResolvedValue([reusedRow]),
      },
      nextPymeApiClient: {
        getInvoiceByCufe: jest.fn().mockResolvedValue({
          outcome: 'found',
          data: {
            seller: { identification_number: '900123456' },
            legal_monetary_totals: { payable_amount: '100000' },
            invoice_lines: [],
          },
          attempts: 1,
          retryDelayMs: 0,
        }),
      },
      electronicDocumentService: {
        createFromPurchaseInvoiceRows: jest.fn().mockResolvedValue({
          documentsCreated: 0,
          documentsReused: 1,
          itemsTotal: 1,
          documentsSkippedByPlanLimit: 0,
          rows: [
            {
              cufe: 'cufe-reused',
              documentId: 'doc-existing-1',
              skippedByPlanLimit: false,
              alreadyInSiigo: false,
              reused: true,
            },
          ],
        }),
      },
    });

    await (service as any).processOneBatchForJob(buildJob());

    expect(
      siigoDocumentPreparationService.prepareDocumentsInBackground,
    ).not.toHaveBeenCalled();
    expect(
      siigoPurchaseAiClassificationService.classifyDocumentsInBackground,
    ).toHaveBeenCalledWith(['doc-existing-1'], 'company-1');

    // Sí queda guardado el documentId en la fila del job (para mostrarlo en
    // la tabla), solo que sin disparar ninguna preparación nueva sobre él.
    const [savedRows] = jobRowsRepository.saveMany.mock.calls[0];
    expect(savedRows[0].documentId).toBe('doc-existing-1');

    // Tampoco entra al job.documentIds — es lo que el frontend usa para
    // ESPERAR a que termine la revisión de proveedor (watchImportedDocuments);
    // un documento reusado nunca va a cambiar de estado en este import, así
    // que incluirlo ahí solo lo dejaría esperando hasta el timeout.
    const applyBatchResultsCall =
      jobsRepository.applyBatchResults.mock.calls.find(
        ([, delta]: [string, any]) => delta.documentIds !== undefined,
      );
    expect(applyBatchResultsCall?.[1].documentIds).not.toContain(
      'doc-existing-1',
    );
  });

  it('no aborta ni consulta el cupo del plan al importar, aunque el plan ya esté agotado', async () => {
    // El cupo del plan ya no se descuenta/valida al importar — solo al
    // ENVIAR a SIIGO (ver assertCanCreateDocuments en
    // SiigoPurchaseSendService). Un plan agotado no debe impedir crear los
    // registros locales de la importación.
    const successRow = buildJobRow({
      id: 'row-1',
      rowIndex: 1,
      cufe: 'cufe-ok',
      rawRow: buildRawRow({ cufe: 'cufe-ok' }),
    });

    const { service, nextPymeApiClient, electronicDocumentService } =
      buildService({
        jobRowsRepository: {
          countOutstandingByJob: jest.fn().mockResolvedValue(1),
          claimPendingBatch: jest.fn().mockResolvedValue([successRow]),
        },
        nextPymeApiClient: {
          getInvoiceByCufe: jest.fn().mockResolvedValue({
            outcome: 'found',
            data: {
              seller: { identification_number: '900123456' },
              legal_monetary_totals: { payable_amount: '100000' },
              invoice_lines: [],
            },
            attempts: 1,
            retryDelayMs: 0,
          }),
        },
        electronicDocumentService: {
          createFromPurchaseInvoiceRows: jest.fn().mockResolvedValue({
            documentsCreated: 1,
            documentsReused: 0,
            itemsTotal: 1,
            documentsSkippedByPlanLimit: 0,
            rows: [
              {
                cufe: 'cufe-ok',
                documentId: 'doc-1',
                skippedByPlanLimit: false,
              },
            ],
          }),
        },
      });

    await (service as any).processOneBatchForJob(buildJob());

    expect(nextPymeApiClient.getInvoiceByCufe).toHaveBeenCalledTimes(1);
    expect(
      electronicDocumentService.createFromPurchaseInvoiceRows,
    ).toHaveBeenCalledTimes(1);
  });

  it('finaliza el job como completed cuando no quedan filas pending/processing', async () => {
    const {
      service,
      jobsRepository,
      jobRowsRepository,
      postgresNotifyService,
    } = buildService({
      jobRowsRepository: {
        countOutstandingByJob: jest.fn().mockResolvedValue(0),
        countByStatus: jest
          .fn()
          .mockResolvedValue([
            { status: PurchaseInvoiceImportRowStatus.FAILED, count: 1 },
          ]),
      },
    });

    await (service as any).processOneBatchForJob(buildJob());

    expect(jobRowsRepository.claimPendingBatch).not.toHaveBeenCalled();
    expect(jobsRepository.patch).toHaveBeenCalledWith(
      'job-1',
      expect.objectContaining({
        status: PurchaseInvoiceImportJobStatus.COMPLETED,
      }),
    );
    expect(postgresNotifyService.publish).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'completed' }),
    );
  });
});

describe('importador sin temporizadores', () => {
  it('no programa trabajo ni consulta la base estando inactivo', async () => {
    jest.useFakeTimers();
    try {
      const context = buildService();
      await jest.advanceTimersByTimeAsync(600000);
      expect(jest.getTimerCount()).toBe(0);
      expect(context.jobsRepository.findById).not.toHaveBeenCalled();
      expect(context.jobRowsRepository.countOutstandingByJob).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });
  it('procesa los lotes del job solicitado y deduplica solicitudes simultaneas', async () => {
    const context = buildService({ jobsRepository: { findById: jest.fn().mockResolvedValue(buildJob({ provider: 'JARVIS' })) } });
    const batch = jest.spyOn(context.service as any, 'processOneBatchForJob')
      .mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const first = context.service.start('job-1');
    expect(context.service.start('job-1')).toBe(first);
    await first;
    expect(batch).toHaveBeenCalledTimes(3);
    expect(context.jobsRepository.findById).toHaveBeenCalledTimes(3);
    expect(context.service.isRunning('job-1')).toBe(false);
  });
  it('guarda el error sin reprogramar consultas cuando falla un lote', async () => {
    const context = buildService({ jobsRepository: { findById: jest.fn().mockResolvedValue(buildJob()) } });
    jest.spyOn(context.service as any, 'processOneBatchForJob').mockRejectedValue(new Error('fallo'));
    await context.service.start('job-1');
    expect(context.jobsRepository.patch).toHaveBeenCalledWith('job-1', expect.objectContaining({ status: PurchaseInvoiceImportJobStatus.ERROR }));
    expect(context.service.isRunning('job-1')).toBe(false);
  });
});

describe('CUFE usa el mismo pipeline de preparación del Excel',()=>{
  it.each([false,true])('valida la empresa antes de preparar; receptor ajeno=%s',async foreign=>{
    const cufe='a'.repeat(96);
    const raw=buildRawRow({cufe,importSource:'CUFE',issuerNit:'',issuerName:''}); const row=buildJobRow({cufe,rawRow:raw});
    const context=buildService({
      jobRowsRepository:{countOutstandingByJob:jest.fn().mockResolvedValue(1),claimPendingBatch:jest.fn().mockResolvedValue([row])},
      nextPymeApiClient:{getInvoiceByCufe:jest.fn().mockResolvedValue({outcome:'found',attempts:1,retryDelayMs:0,data:{
        type_document_id:1,date:'2026-10-29',prefix:'FC',number:'10',seller:{identification_number:'900123456',name:'Proveedor'},
        customer:{identification_number:foreign?'999999999':'800123456'},legal_monetary_totals:{line_extension_amount:100000,payable_amount:108000},
        tax_totals:[{tax_code:'04',tax_amount:8000,percent:8}],invoice_lines:[{description:'Compra',invoiced_quantity:1,price_amount:100000,line_extension_amount:100000,tax_totals:[{tax_code:'04',tax_amount:8000,percent:8}]}],
      }})},
      electronicDocumentService:{createFromPurchaseInvoiceRows:jest.fn().mockResolvedValue({documentsCreated:1,documentsReused:0,itemsTotal:1,documentsSkippedByPlanLimit:0,rows:[{cufe,documentId:'doc',skippedByPlanLimit:false}]})},
    });
    context.companiesRepository.findInvoiceContextById.mockResolvedValue({nit:'800123456',nextPymeToken:'token'} as never);
    await (context.service as any).processOneBatchForJob(buildJob({provider:'SIIGO'}));
    expect(context.companiesRepository.findInvoiceContextById).toHaveBeenCalledTimes(1);
    if(foreign){
      expect(context.electronicDocumentService.createFromPurchaseInvoiceRows).not.toHaveBeenCalled();
      expect(context.siigoDocumentPreparationService.prepareDocumentsInBackground).not.toHaveBeenCalled();
      expect(row.errorMessage).toContain('empresa activa');
    }else{
      expect(context.electronicDocumentService.createFromPurchaseInvoiceRows).toHaveBeenCalledWith([expect.objectContaining({issuerNit:'900123456',issuerName:'Proveedor',payload:expect.objectContaining({taxes:[{type:'INC',amount:8000}]})})],'company-1','SIIGO');
      expect(context.siigoDocumentPreparationService.prepareDocumentsInBackground).toHaveBeenCalledWith(['doc'],'company-1');
      expect(context.siigoPurchaseAiClassificationService.classifyDocumentsInBackground).toHaveBeenCalledTimes(1);
      expect(row.issuerName).toBe('Proveedor');
    }
  });
});

describe('sincronización de SIIGO previa a la importación Excel y CUFE', () => {
  const queued = () => buildService({ jobRowsRepository: { countOutstandingByJob: jest.fn().mockResolvedValue(1) } });
  it.each(['facturas.xlsx', 'Factura por CUFE'])('inicia sincronización antes de reclamar filas de %s', async fileName => {
    const context = queued();
    context.historySync.getLatestStatus.mockResolvedValue(null);
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO', fileName }));
    expect(context.historySync.syncAndWait).toHaveBeenCalledWith('company-1');
    expect(context.jobRowsRepository.claimPendingBatch).toHaveBeenCalledTimes(1);
    expect(context.nextPymeApiClient.getInvoiceByCufe).not.toHaveBeenCalled();
  });
  it('espera el sync sin reclamar filas ni consultar repetidamente', async () => {
    const context = queued();
    const job = buildJob({ provider: 'SIIGO' });
    context.historySync.getLatestStatus.mockResolvedValue({ status: SiigoPurchaseSyncJobStatus.RUNNING });
    let complete!: () => void;
    context.historySync.syncAndWait.mockReturnValue(new Promise<void>(resolve => { complete = resolve; }));
    const processing = (context.service as any).processOneBatchForJob(job);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(context.historySync.syncAndWait).toHaveBeenCalledTimes(1);
    expect(context.jobRowsRepository.claimPendingBatch).not.toHaveBeenCalled();
    expect(context.historySync.getLatestStatus).toHaveBeenCalledTimes(1);
    complete();
    await processing;
    expect(context.jobRowsRepository.claimPendingBatch).toHaveBeenCalledTimes(1);
  });
  it('no acepta un historial sincronizado antes de comenzar esta importación', async () => {
    const context = queued();
    context.historySync.getLatestStatus.mockResolvedValue({ status: SiigoPurchaseSyncJobStatus.COMPLETED, completedAt: new Date(0) });
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO' }));
    expect(context.historySync.syncAndWait).toHaveBeenCalledTimes(1);
    expect(context.jobRowsRepository.claimPendingBatch).toHaveBeenCalledTimes(1);
  });
  it('detiene la importación y notifica si falla el sync', async () => {
    const context = queued();
    context.historySync.getLatestStatus.mockResolvedValue({ status: SiigoPurchaseSyncJobStatus.ERROR, completedAt: new Date(Date.now() + 60000), errorMessage: 'SIIGO no disponible' });
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO' }));
    expect(context.jobsRepository.patch).toHaveBeenCalledWith('job-1', expect.objectContaining({ status: PurchaseInvoiceImportJobStatus.ERROR, errorMessage: expect.stringContaining('SIIGO no disponible') }));
    expect(context.jobRowsRepository.claimPendingBatch).not.toHaveBeenCalled();
    expect(context.postgresNotifyService.publish).toHaveBeenCalledWith(expect.objectContaining({ event: 'completed' }));
  });
  it('no consulta SIIGO para importaciones JARVIS ni vuelve a sincronizar entre lotes', async () => {
    const context = queued();
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'JARVIS' }));
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO', processedRows: 1 }));
    expect(context.historySync.getLatestStatus).not.toHaveBeenCalled();
    expect(context.historySync.syncAndWait).not.toHaveBeenCalled();
    expect(context.jobRowsRepository.claimPendingBatch).toHaveBeenCalledTimes(2);
  });
  it('notifica el error si no puede iniciar la sincronización', async () => {
    const context = queued();
    context.historySync.getLatestStatus.mockResolvedValue(null);
    context.historySync.syncAndWait.mockRejectedValue(new Error('Credenciales inválidas'));
    await (context.service as any).processOneBatchForJob(buildJob({ provider: 'SIIGO' }));
    expect(context.jobsRepository.patch).toHaveBeenCalledWith('job-1', expect.objectContaining({ status: PurchaseInvoiceImportJobStatus.ERROR }));
    expect(context.jobRowsRepository.claimPendingBatch).not.toHaveBeenCalled();
  });
});
