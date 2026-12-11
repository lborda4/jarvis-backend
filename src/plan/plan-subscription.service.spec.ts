import { ForbiddenException } from '@nestjs/common';
import { ElectronicDocumentType } from '../electronic-document/enums/electronic-document-type.enum';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { SubscriptionStatus } from './enums/subscription-status.enum';
import { JarvisResolutionKind } from '../integration/jarvis/enums/jarvis-resolution-kind.enum';
import { PlanSubscriptionService } from './plan-subscription.service';
import { listJarvisTopUps } from './jarvis-top-ups';

const COMPANY_ID = 'company-1';

describe('recargas acumulativas de Jarvis', () => {
  it('cuenta el ajuste manual de -9 como consumo y conserva el cupo comprado de 50', async () => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS,
      jarvisDocumentCycle: { id: 'current', startedAt: '2026-01-01T00:00:00Z' },
      topUpOperations: [{ id: 'manual-debit', cycleId: 'current', status: 'APPLIED',
        periodStart: '2025-12-31', createdAt: '2026-01-01T12:00:00Z',
        topUps: [{ code: 'manual_minus_9', name: 'Corrección manual', kind: 'DOCUMENTS', units: -9, priceCop: 0 }] }],
    });
    integration.plan!.documentLimit = 50;
    const service = buildService(integration, 0);
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS))
      .toMatchObject({ documentLimit: 50, documentsUsed: 9, remaining: 41 });
    expect(await service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS,
      documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, requestedQuantity: 50 }))
      .toEqual({ allowed: 41, documentLimit: 50, documentsUsed: 9 });

    // Real emissions keep consuming capacity in addition to the manual debit.
    expect(await buildService(integration, 4).getSubscription(COMPANY_ID, IntegrationProvider.JARVIS))
      .toMatchObject({ documentLimit: 50, documentsUsed: 13, remaining: 37 });
    integration.topUpOperations.push({ id: 'recharge', cycleId: 'current', status: 'APPLIED',
      periodStart: '2025-12-31', createdAt: '2026-01-02T12:00:00Z', topUps: [listJarvisTopUps()[3]] });
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS))
      .toMatchObject({ documentLimit: 150, documentsUsed: 9, remaining: 141 });
  });

  it.each([
    { status: 'FAILED' as const, cycleId: 'current' },
    { status: 'UNCERTAIN' as const, cycleId: 'current' },
    { status: 'APPLIED' as const, cycleId: 'previous' },
  ])('ignora ajustes manuales fuera del ciclo o sin confirmar: %j', async ({ status, cycleId }) => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS,
      jarvisDocumentCycle: { id: 'current', startedAt: '2026-01-01T00:00:00Z' },
      topUpOperations: [{ id: 'manual-debit', cycleId, status,
        periodStart: '2025-12-31', createdAt: '2026-01-01T12:00:00Z',
        topUps: [{ code: 'manual_minus_9', name: 'Corrección manual', kind: 'DOCUMENTS', units: -9, priceCop: 0 }] }],
    });
    integration.plan!.documentLimit = 50;
    expect(await buildService(integration, 0).getSubscription(COMPANY_ID, IntegrationProvider.JARVIS))
      .toMatchObject({ documentLimit: 50, documentsUsed: 0, remaining: 50 });
  });

  it('muestra el plan de 50 y los 250 del pedido inicial antes de registrar pagos o activar NextPyme', async () => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, pendingInitialDocuments: 51,
      commercialTopUps: listJarvisTopUps().filter(item => item.code === 'documents_250'), topUpOperations: [],
      jarvisDocumentCycle: { id: 'initial', startedAt: '2026-01-01T00:00:00Z' } });
    integration.plan!.documentLimit = 50;
    const service = buildService(integration, 0);
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS)).toMatchObject({ documentLimit: 300, documentsUsed: 0, remaining: 300 });
  });
  it('descuenta el consumo del total comprado y no suma dos veces la recarga inicial al activarla', async () => {
    const topUps = listJarvisTopUps().filter(item => item.code === 'documents_250');
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, pendingInitialDocuments: 51, commercialTopUps: topUps,
      jarvisDocumentCycle: { id: 'initial', startedAt: '2026-01-01T00:00:00Z' },
      topUpOperations: [{ id: 'setup-initial', cycleId: 'initial', periodStart: '2025-12-31', createdAt: '2026-01-01T00:00:00Z', status: 'APPLIED', topUps }] });
    integration.plan!.documentLimit = 50;
    const service = buildService(integration, 10);
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS)).toMatchObject({ documentLimit: 300, documentsUsed: 10, remaining: 290 });
    integration.pendingInitialDocuments = 0;
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS)).toMatchObject({ documentLimit: 300, remaining: 290 });
  });
  it('un certificado vencido deja el límite, consumo del período y saldo en cero incluso en planes ilimitados', async () => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, jarvisCertificateTerm: { startsAt: '2020-01-01T05:00:00Z', endsAt: '2021-01-01T05:00:00Z', checkedAt: '2020-01-01T05:00:00Z' } });
    integration.plan!.documentLimit = null;
    expect(await buildService(integration, 93, 20, 7, 10).getSubscription(COMPANY_ID, IntegrationProvider.JARVIS)).toMatchObject({ documentLimit: 0, documentsUsed: 0, remaining: 0, expired: true });
  });
  it('suma recargas confirmadas al cupo y conserva el consumo para validar el envío', async () => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, topUpOperations: [
      { id: 'purchase', status: 'APPLIED', periodStart: '2025-12-31', createdAt: '2026-01-01T12:00:00Z', topUps: [listJarvisTopUps()[3]] },
      { id: 'uncertain', status: 'UNCERTAIN', periodStart: '2025-12-31', createdAt: '2026-01-01T12:00:00Z', topUps: [listJarvisTopUps()[3]] },
    ] });
    const service = buildService(integration, 92);
    const snapshot = await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
    expect(snapshot).toMatchObject({ documentLimit: 200, documentsUsed: 92, remaining: 108 });
    expect(snapshot.plan?.documentLimit).toBe(100);
    const allowed = await service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS, documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, requestedQuantity: 200 });
    expect(allowed.allowed).toBe(108);
  });

  it('un certificado vencido no permite envíos aunque tenga documentos sin consumir', async () => {
    const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, subscriptionStartedAt: new Date('2020-02-29T12:00:00Z'), jarvisCertificateTerm: { startsAt: '2020-02-29T12:00:00Z', endsAt: '2021-02-28T05:00:00.000Z', checkedAt: '2020-02-29T12:00:00Z' } });
    integration.plan!.commercialTerms = { billingMonths: 12 } as never;
    const service = buildService(integration, 0);
    await expect(service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS, documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, requestedQuantity: 1 })).rejects.toThrow('anual venció');
    expect(await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS)).toMatchObject({ expired: true, remaining: 0, expiresAt: '2021-02-28T05:00:00.000Z' });
  });
});

function buildIntegration(overrides: Partial<Integration> = {}): Integration {
  return {
    id: 'integration-1',
    companyId: COMPANY_ID,
    provider: IntegrationProvider.SIIGO,
    subscriptionStatus: SubscriptionStatus.ACTIVE,
    subscriptionStartedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE],
    plan: {
      id: 'plan-1',
      documentLimit: 100,
      includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE],
    },
    ...overrides,
  } as Integration;
}

function buildJarvisSalesRepository(documentsUsed = 0) {
  const queryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(documentsUsed),
  };
  return {
    createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    queryBuilder,
  };
}

function buildService(
  integration: Integration | null,
  documentsUsed: number,
  salesDocumentsUsed = 0,
  radianEventsUsed = 0,
  payrollDocumentsUsed = 0,
): PlanSubscriptionService {
  const integrationsRepository = {
    findByCompanyAndProviderWithPlan: jest.fn().mockResolvedValue(integration),
  };
  const electronicDocumentsRepositoryQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(documentsUsed),
  };
  const electronicDocumentsRepository = {
    query: jest.fn().mockResolvedValue([{used:payrollDocumentsUsed}]),
    createQueryBuilder: jest
      .fn()
      .mockReturnValue(electronicDocumentsRepositoryQueryBuilder),
  };

  return new PlanSubscriptionService(
    {} as any,
    integrationsRepository as any,
    electronicDocumentsRepository as any,
    buildJarvisSalesRepository(salesDocumentsUsed) as any,
    buildJarvisSalesRepository(radianEventsUsed) as any,
  );
}

describe('PlanSubscriptionService.resolveAllowedQuantity', () => {
  it('permite el lote completo cuando cabe en el cupo restante', async () => {
    const service = buildService(buildIntegration(), 0);

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE,
      requestedQuantity: 40,
    });

    expect(result).toEqual({ allowed: 40, documentLimit: 100, documentsUsed: 0 });
  });

  it('caso reportado: plan de 100, usados 0, se piden 500 → permite solo 100 (no 0, no 500)', async () => {
    const service = buildService(buildIntegration(), 0);

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE,
      requestedQuantity: 500,
    });

    expect(result).toEqual({ allowed: 100, documentLimit: 100, documentsUsed: 0 });
  });

  it('descuenta lo ya usado del cupo restante', async () => {
    const service = buildService(buildIntegration(), 70);

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE,
      requestedQuantity: 500,
    });

    expect(result).toEqual({ allowed: 30, documentLimit: 100, documentsUsed: 70 });
  });

  it('devuelve 0 (no negativo) cuando ya no queda cupo', async () => {
    const service = buildService(buildIntegration(), 100);

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE,
      requestedQuantity: 10,
    });

    expect(result).toEqual({ allowed: 0, documentLimit: 100, documentsUsed: 100 });
  });

  it('plan sin límite (documentLimit null): permite todo el lote sin contar documentos usados', async () => {
    const service = buildService(
      buildIntegration({ plan: { id: 'plan-1', documentLimit: null, includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE] } as any }),
      0,
    );

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.SIIGO,
      documentType: ElectronicDocumentType.PURCHASE_INVOICE,
      requestedQuantity: 500,
    });

    expect(result).toEqual({ allowed: 500, documentLimit: null, documentsUsed: 0 });
  });

  it('lanza ForbiddenException si la integración no tiene plan activo', async () => {
    const service = buildService(null, 0);

    await expect(
      service.resolveAllowedQuantity({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        requestedQuantity: 10,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lanza ForbiddenException si la suscripción está suspendida', async () => {
    const service = buildService(
      buildIntegration({ subscriptionStatus: SubscriptionStatus.SUSPENDED }),
      0,
    );

    await expect(
      service.resolveAllowedQuantity({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        requestedQuantity: 10,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lanza ForbiddenException si el tipo de documento no está incluido en la suscripción', async () => {
    const service = buildService(
      buildIntegration({ includedDocumentTypes: [ElectronicDocumentType.SUPPORT_DOCUMENT] }),
      0,
    );

    await expect(
      service.resolveAllowedQuantity({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        requestedQuantity: 10,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('PlanSubscriptionService.assertCanCreateDocuments', () => {
  it('no lanza cuando el lote completo cabe en el cupo', async () => {
    const service = buildService(buildIntegration(), 0);

    await expect(
      service.assertCanCreateDocuments({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        quantity: 50,
      }),
    ).resolves.toBeUndefined();
  });

  it('[CANARIO] mensaje preciso: "usados: 0" pero igual bloquea porque lo solicitado excede el límite total — el mensaje debe decir cuánto se pidió y cuánto hay disponible, no solo "usados"', async () => {
    const service = buildService(buildIntegration(), 0);

    await expect(
      service.assertCanCreateDocuments({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        quantity: 500,
      }),
    ).rejects.toThrow(
      'Ha alcanzado el límite del plan (100 documentos). Usados: 0, disponibles: 100, solicitados: 500.',
    );
  });

  it('lanza cuando el lote excede el cupo restante (usados > 0)', async () => {
    const service = buildService(buildIntegration(), 70);

    await expect(
      service.assertCanCreateDocuments({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.SIIGO,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        quantity: 50,
      }),
    ).rejects.toThrow(
      'Ha alcanzado el límite del plan (100 documentos). Usados: 70, disponibles: 30, solicitados: 50.',
    );
  });
});

describe('cupos manuales independientes de Siigo', () => {
  const limits = { PURCHASE_INVOICE: 100, SUPPORT_DOCUMENT: 50 };
  const integration = () => buildIntegration({ plan: null, documentLimits: limits, includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE, ElectronicDocumentType.SUPPORT_DOCUMENT] });
  it.each([[ElectronicDocumentType.PURCHASE_INVOICE, 100, 90], [ElectronicDocumentType.SUPPORT_DOCUMENT, 50, 40]])('usa su propio cupo sin plan del catalogo: %s', async (documentType, documentLimit, allowed) => {
    const service = buildService(integration(), 10);
    expect(await service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.SIIGO, documentType, requestedQuantity: 200 })).toEqual({ documentLimit, documentsUsed: 10, allowed });
  });
  it('agotar soporte no bloquea facturas', async () => {
    const service = buildService(integration(), 50);
    await expect(service.assertCanCreateDocuments({ companyId: COMPANY_ID, provider: IntegrationProvider.SIIGO, documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, quantity: 1 })).rejects.toThrow(ForbiddenException);
    await expect(service.assertCanCreateDocuments({ companyId: COMPANY_ID, provider: IntegrationProvider.SIIGO, documentType: ElectronicDocumentType.PURCHASE_INVOICE, quantity: 1 })).resolves.toBeUndefined();
  });
  it('devuelve ambos contadores sin mezclar los consumos', async () => {
    const queries: any[] = [];
    const repo = { createQueryBuilder: () => {
      let type: string;
      const query = { where: jest.fn().mockReturnThis(), andWhere: jest.fn((sql, params) => { if (params.documentType) type = params.documentType; return query; }), getCount: jest.fn(async () => type === 'PURCHASE_INVOICE' ? 20 : 5) };
      queries.push(query); return query;
    } };
    const service = new PlanSubscriptionService({} as never, { findByCompanyAndProviderWithPlan: jest.fn().mockResolvedValue(integration()) } as never, repo as never, buildJarvisSalesRepository() as never, buildJarvisSalesRepository() as never);
    const snapshot = await service.getSubscription(COMPANY_ID, IntegrationProvider.SIIGO);
    expect(snapshot.documentQuotas).toEqual({ PURCHASE_INVOICE: {documentLimit: 100, documentsUsed: 20, remaining: 80}, SUPPORT_DOCUMENT: {documentLimit: 50, documentsUsed: 5, remaining: 45} });
    expect(snapshot.remaining).toBe(125);
    for (const query of queries) expect(query.andWhere).toHaveBeenCalledWith('document.alreadyInSiigo = :alreadyInSiigo', { alreadyInSiigo: false });
    for (const query of queries) expect(query.andWhere).toHaveBeenCalledWith('document.status = :status', {status: 'PURCHASE_CREATED'});
  });
  it.each([-1, 1.5, undefined, '100'])('rechaza cupos invalidos: %s', async value => {
    const service = buildService(integration(), 0);
    await expect(service.saveSiigoDocumentLimits(COMPANY_ID, {purchaseInvoice: value as any, supportDocument: 50})).rejects.toThrow('enteros');
  });
  it('cupo cero bloquea e ilimitado permite solamente su tipo', async () => {
    const service = buildService(buildIntegration({ documentLimits: { PURCHASE_INVOICE: 0, SUPPORT_DOCUMENT: null }, includedDocumentTypes: [ElectronicDocumentType.PURCHASE_INVOICE, ElectronicDocumentType.SUPPORT_DOCUMENT] }), 0);
    await expect(service.assertCanCreateDocuments({ companyId: COMPANY_ID, provider: IntegrationProvider.SIIGO, documentType: ElectronicDocumentType.PURCHASE_INVOICE, quantity: 1 })).rejects.toThrow();
    expect((await service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.SIIGO, documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, requestedQuantity: 500 })).allowed).toBe(500);
  });
  it('no aplica los cupos manuales de Siigo a Jarvis', async () => {
    const service = buildService(buildIntegration({ provider: IntegrationProvider.JARVIS, documentLimits: { PURCHASE_INVOICE: 1 } }), 10);
    expect((await service.resolveAllowedQuantity({ companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS, documentType: ElectronicDocumentType.PURCHASE_INVOICE, requestedQuantity: 100 })).allowed).toBe(90);
  });
});

describe('cupo compartido Jarvis', () => {
  const jarvis = () =>
    buildIntegration({
      provider: IntegrationProvider.JARVIS,
      includedDocumentTypes: [ElectronicDocumentType.SUPPORT_DOCUMENT],
    });

  it('descuenta los eventos RADIAN aceptados del mismo cupo de documentos', async () => {
    const service = buildService(jarvis(), 7, 5, 3);
    const snapshot = await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
    expect(snapshot.documentsUsed).toBe(15);
    expect(snapshot.remaining).toBe(85);
    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS,
      documentType: ElectronicDocumentType.SUPPORT_DOCUMENT, requestedQuantity: 100,
    });
    expect(result.allowed).toBe(85);
  });

  it('cuenta RADIAN por empresa, estado aceptado y fecha de primera aceptación', async () => {
    const service = buildService(jarvis(), 0);
    const events = buildJarvisSalesRepository(2);
    (service as any).radianEventsRepository = events;
    await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
    expect(events.queryBuilder.where).toHaveBeenCalledWith('event.companyId = :companyId', { companyId: COMPANY_ID });
    expect(events.queryBuilder.andWhere).toHaveBeenCalledWith('event.status = :status', { status: 'sent' });
    expect(events.queryBuilder.andWhere).toHaveBeenCalledWith('event.sentAt >= :since', { since: jarvis().subscriptionStartedAt });
  });

  it('suma documentos soporte y facturas de venta en el mismo pozo', async () => {
    const service = buildService(jarvis(), 7, 5);

    const result = await service.resolveAllowedQuantity({
      companyId: COMPANY_ID,
      provider: IntegrationProvider.JARVIS,
      documentType: ElectronicDocumentType.SUPPORT_DOCUMENT,
      requestedQuantity: 100,
    });

    expect(result).toEqual({ allowed: 88, documentLimit: 100, documentsUsed: 12 });
  });

  it('excluye las notas del conteo de documentos enviados', async () => {
    const repository = buildJarvisSalesRepository(3);
    const service = buildService(jarvis(), 0);
    (service as any).jarvisSalesInvoicesRepository = repository;
    const snapshot = await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
    expect(snapshot.documentsUsed).toBe(3);
    expect(snapshot.remaining).toBe(97);
    expect(repository.queryBuilder.andWhere).toHaveBeenCalledWith('invoice.documentKind IN (:...kinds)', {
      kinds: [JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT],
    });
    expect(repository.queryBuilder.andWhere).toHaveBeenCalledWith('invoice.sentAt >= :since', {
      since: jarvis().subscriptionStartedAt,
    });
  });

  it('bloquea el envío cuando el cupo se acabó', async () => {
    const service = buildService(jarvis(), 60, 40);

    await expect(
      service.assertCanCreateDocuments({
        companyId: COMPANY_ID,
        provider: IntegrationProvider.JARVIS,
        documentType: ElectronicDocumentType.PURCHASE_INVOICE,
        quantity: 1,
      }),
    ).rejects.toThrow(
      'Se le acabaron los documentos disponibles del plan. Las notas crédito, débito y de ajuste siguen siendo ilimitadas durante la vigencia del plan.',
    );
  });

  it('avisa al 10% restante y cuando se agotó', async () => {
    const service = buildService(jarvis(), 0);

    expect(service.buildJarvisQuotaNotice(100, 90, 10)).toEqual({
      code: 'LOW',
      message: 'Le quedan 10 de 100 documentos disponibles. Se le están acabando.',
      remaining: 10,
      documentLimit: 100,
      documentsUsed: 90,
    });
    expect(service.buildJarvisQuotaNotice(100, 100, 0)).toMatchObject({
      code: 'EXHAUSTED',
      message: 'Se le acabaron los documentos disponibles del plan.',
    });
    expect(service.buildJarvisQuotaNotice(100, 50, 50)).toBeNull();
  });

  it('expone el aviso en el snapshot de suscripción', async () => {
    const service = buildService(jarvis(), 91, 0);
    const snapshot = await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
    expect(snapshot.documentsUsed).toBe(91);
    expect(snapshot.remaining).toBe(9);
    expect(snapshot.quotaNotice?.code).toBe('LOW');
  });
});

it('Jarvis incluye ambos documentos sin depender de la selección del administrador', () => {
  const integration = buildIntegration({ provider: IntegrationProvider.JARVIS, includedDocumentTypes: [] });
  const service = buildService(integration, 0);
  expect(service.resolveIncludedDocumentTypes(integration)).toEqual(expect.arrayContaining([ElectronicDocumentType.SUPPORT_DOCUMENT, ElectronicDocumentType.PURCHASE_INVOICE]));
});

it('Jarvis suma nómina a la misma bolsa de documentos y reserva envíos pendientes', async () => {
  const integration=buildIntegration({provider:IntegrationProvider.JARVIS});
  const service=buildService(integration,10,20,5,7);
  const snapshot=await service.getSubscription(COMPANY_ID,IntegrationProvider.JARVIS);
  expect(snapshot.documentsUsed).toBe(42);
  expect(snapshot.remaining).toBe(58);
});

 it('permite notas sin saldo pero mantiene la vigencia del certificado', async () => {
   const integration = buildIntegration({ provider: IntegrationProvider.JARVIS,
     jarvisCertificateTerm: { startsAt: '2026-01-01T05:00:00Z', endsAt: '2027-01-01T05:00:00Z', checkedAt: '2026-01-01T05:00:00Z' } });
   const service = buildService(integration, 100);
   const params = { companyId: COMPANY_ID, provider: IntegrationProvider.JARVIS,
     documentType: ElectronicDocumentType.PURCHASE_INVOICE, quantity: 0 };
   await expect(service.assertCanCreateDocuments(params)).resolves.toBeUndefined();
   await expect(service.assertCanCreateDocuments({ ...params, quantity: 1 })).rejects.toThrow();
   integration.jarvisCertificateTerm!.endsAt = '2026-01-02T05:00:00Z';
   await expect(service.assertCanCreateDocuments(params)).rejects.toThrow();
 });
 it('excluye ajustes de nómina del conteo SQL', async () => {
   const service = buildService(buildIntegration({ provider: IntegrationProvider.JARVIS }), 0);
   await service.getSubscription(COMPANY_ID, IntegrationProvider.JARVIS);
   expect((service as any).electronicDocumentsRepository.query).toHaveBeenCalledWith(
     expect.stringContaining('original_id IS NULL'), expect.any(Array));
 });
