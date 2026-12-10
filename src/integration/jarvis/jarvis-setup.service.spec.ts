import { JarvisSetupService } from './jarvis-setup.service';

import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
import { SaveJarvisResolutionRequestDto } from './dto/jarvis-resolution.dto';
import { CompanyPersonType } from '../../company/enums/company-person-type.enum';
import { JarvisTaxRegime } from './enums/jarvis-tax-regime.enum';
import { JarvisVatRegime } from './enums/jarvis-vat-regime.enum';
import { JarvisTaxResponsibility } from './enums/jarvis-tax-responsibility.enum';
import { normalizeJarvisCredentials } from './helpers/jarvis-credentials.helper';

function buildService(overrides: {
  findByCompanyAndProvider?: jest.Mock;
  putConfigResolution?: jest.Mock;
  listResolutions?: jest.Mock;
}) {
  const integrationsRepository = {
    findByCompanyAndProvider:
      overrides.findByCompanyAndProvider ??
      jest.fn().mockResolvedValue({
        id: 'integration-1',
        credentials: {
          business_name: 'Empresa SAS',
          trade_name: 'Empresa',
          tax_regime: 'common',
          vat_regime: 'vat_responsible',
          tax_responsibility: 'R-99-PN',
          economic_activity: '1234',
          country: 'CO',
          department: 'Antioquia',
          municipality: 'Medellín',
          city: 'Medellín',
          email: 'a@a.com',
          address: 'Calle 1',
          phone: '3000000000',
          configured_at: new Date().toISOString(),
        },
      }),
    save: jest.fn().mockImplementation((integration) => integration),
  };
  Object.assign(integrationsRepository, {
    advanceJarvisResolutionNumber: jest.fn(async (_companyId, key, resolution) => {
      const integration = await integrationsRepository.findByCompanyAndProvider();
      const previous = integration.credentials.resolutions?.[key];
      integration.credentials = { ...integration.credentials, resolutions: { ...integration.credentials.resolutions,
        [key]: { ...resolution, ...previous, nextConsecutive: Math.max(previous?.nextConsecutive ?? 0, resolution.nextConsecutive) },
      } };
      await integrationsRepository.save(integration);
    }),
  });
  const nextPymeApiClient = {
    putConfigResolution:
      overrides.putConfigResolution ?? jest.fn().mockResolvedValue({}),
  };
  const nextPymeMasterCatalogService = {
    getTypeRegimes: jest.fn().mockResolvedValue([{ id: 81, code: '48', name: 'Responsable de IVA' }, { id: 82, code: '49', name: 'No responsable de IVA' }]),
    getTypeLiabilities: jest.fn().mockResolvedValue(Object.values(JarvisTaxResponsibility).map((code, index) => ({ id: index + 200, code, name: code }))),
    getSupportDocumentTypeId: jest.fn().mockReturnValue(11),
    getElectronicInvoiceTypeId: jest.fn().mockReturnValue(1),
    invalidateResolutionsCache: jest.fn(),
    requireCompanyToken: jest.fn().mockResolvedValue("company-token"),
    listResolutions:
      overrides.listResolutions ?? jest.fn().mockResolvedValue([]),
  };

  const planSubscriptionService = { getSubscription: jest.fn().mockResolvedValue({ status: 'ACTIVE', documentsUsed: 2, documentLimit: 100, remaining: 98 }) };
  const initialPackage = { complete: jest.fn().mockResolvedValue(undefined) };
  const service = new JarvisSetupService(
    integrationsRepository as any,
    planSubscriptionService as any,
    nextPymeApiClient as any,
    nextPymeMasterCatalogService as any,
    initialPackage as any,
  );

  return { service, integrationsRepository, nextPymeApiClient, nextPymeMasterCatalogService, planSubscriptionService, initialPackage };
}

describe('consulta independiente del cupo de JARVIS', () => {
  it('consulta solo la suscripción de la empresa activa sin resoluciones ni catálogos', async () => {
    const { service, planSubscriptionService, nextPymeMasterCatalogService, integrationsRepository } = buildService({});
    expect(await service.getSubscriptionStatus(' company-1 ')).toEqual({ status: 'ACTIVE', documentsUsed: 2, documentLimit: 100, remaining: 98 });
    expect(planSubscriptionService.getSubscription).toHaveBeenCalledWith('company-1', 'JARVIS');
    expect(nextPymeMasterCatalogService.listResolutions).not.toHaveBeenCalled();
    expect(nextPymeMasterCatalogService.requireCompanyToken).not.toHaveBeenCalled();
    expect(integrationsRepository.findByCompanyAndProvider).not.toHaveBeenCalled();
    await expect(service.getSubscriptionStatus(' ')).rejects.toThrow('empresa activa');
    expect(planSubscriptionService.getSubscription).toHaveBeenCalledTimes(1);
  });

  it('invalida resoluciones después de guardar en NextPyme y consulta datos actuales al guardar', async () => {
    const { service, nextPymeMasterCatalogService } = buildService({});
    await service.saveResolution(buildRequest(), 'company-1');
    expect(nextPymeMasterCatalogService.listResolutions).toHaveBeenCalledWith('company-1', { force: true });
    expect(nextPymeMasterCatalogService.invalidateResolutionsCache).toHaveBeenCalledWith('company-1');
  });

  it('conserva la caché cuando NextPyme rechaza el cambio de resolución', async () => {
    const { service, nextPymeMasterCatalogService } = buildService({ putConfigResolution: jest.fn().mockRejectedValue(new Error('Rejected')) });
    await expect(service.saveResolution(buildRequest(), 'company-1')).rejects.toThrow('Rejected');
    expect(nextPymeMasterCatalogService.invalidateResolutionsCache).not.toHaveBeenCalled();
  });
});

function buildRequest(
  overrides: Partial<SaveJarvisResolutionRequestDto> = {},
): SaveJarvisResolutionRequestDto {
  return {
    kind: JarvisResolutionKind.ELECTRONIC_INVOICE,
    formNumber: '18760000001',
    documentTypeLabel: 'FACTURA ELECTRÓNICA DE VENTA',
    prefix: 'FE',
    fromNumber: 1,
    toNumber: 10000,
    technicalKey: 'clave-tecnica-123',
    dateFrom: '2026-01-01',
    dateTo: '2027-01-01',
    ...overrides,
  } as SaveJarvisResolutionRequestDto;
}

describe('consecutivo manual de la resolución', () => {
  it.each([JarvisResolutionKind.ELECTRONIC_INVOICE, JarvisResolutionKind.SUPPORT_DOCUMENT])('persiste el consecutivo de %s, lo recupera y lo usa para emitir', async kind => {
    const { service, integrationsRepository, nextPymeApiClient } = buildService({});
    const saved = await service.saveResolution(buildRequest({ kind, fromNumber: 100, toNumber: 500, nextConsecutive: 248 }), 'company-1');
    expect(saved.resolution).toMatchObject({ fromNumber: 100, toNumber: 500, nextConsecutive: 248 });
    const key = kind === JarvisResolutionKind.SUPPORT_DOCUMENT ? 'support_document' : 'electronic_invoice';
    const integration = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(integration.credentials.resolutions[key]).toMatchObject({ fromNumber: 100, toNumber: 500, nextConsecutive: 248 });
    expect(nextPymeApiClient.putConfigResolution).toHaveBeenCalledWith(expect.objectContaining({ from: 100, to: 500 }), 'company-token');
    integrationsRepository.findByCompanyAndProvider.mockResolvedValue(integration);
    const status = await service.getCredentialsStatus('company-1');
    const statusResolution = kind === JarvisResolutionKind.SUPPORT_DOCUMENT ? status.supportDocumentResolution : status.electronicInvoiceResolution;
    expect(statusResolution).toMatchObject({ fromNumber: 100, toNumber: 500, nextConsecutive: 248 });
    expect(await service.allocateResolutionNumber('company-1', kind)).toMatchObject({ number: 248 });
    await service.commitResolutionNumber('company-1', kind, 248, 'FE');
    expect(await service.allocateResolutionNumber('company-1', kind)).toMatchObject({ number: 249 });
  });

  it.each([100, 500])('acepta el límite autorizado %s', async nextConsecutive => {
    const { service } = buildService({});
    const saved = await service.saveResolution(buildRequest({ fromNumber: 100, toNumber: 500, nextConsecutive }), 'company-1');
    expect(saved.resolution.nextConsecutive).toBe(nextConsecutive);
  });

  it.each([99, 501, 0, -1, 100.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '248'])('rechaza %s antes de modificar NextPyme o la base de datos', async nextConsecutive => {
    const { service, integrationsRepository, nextPymeApiClient } = buildService({});
    await expect(service.saveResolution(buildRequest({ fromNumber: 100, toNumber: 500, nextConsecutive: nextConsecutive as number }), 'company-1')).rejects.toThrow('entero entre 100 y 500');
    expect(nextPymeApiClient.putConfigResolution).not.toHaveBeenCalled();
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });

  it('valida contra el rango consultado en DIAN aunque el cliente envíe otros límites', async () => {
    const { service, integrationsRepository, nextPymeApiClient } = buildService({ listResolutions: jest.fn().mockResolvedValue([
      { prefix: 'FE', resolution: '18760000001', type_document_id: 1, from: 100, to: 500, dianVigency: true },
    ]) });
    await expect(service.saveResolution(buildRequest({ fromNumber: 1, toNumber: 10000, nextConsecutive: 50 }), 'company-1')).rejects.toThrow('entero entre 100 y 500');
    expect(nextPymeApiClient.putConfigResolution).not.toHaveBeenCalled();
    expect(integrationsRepository.save).not.toHaveBeenCalled();
    const saved = await service.saveResolution(buildRequest({ fromNumber: 1, toNumber: 10000, nextConsecutive: 248 }), 'company-1');
    expect(saved.resolution).toMatchObject({ fromNumber: 100, toNumber: 500, nextConsecutive: 248 });
  });

  it('conserva el consecutivo guardado si un cliente anterior no envía el campo nuevo', async () => {
    const { service, integrationsRepository } = buildService({});
    await service.saveResolution(buildRequest({ nextConsecutive: 248 }), 'company-1');
    integrationsRepository.findByCompanyAndProvider.mockResolvedValue(integrationsRepository.save.mock.calls.at(-1)![0]);
    const saved = await service.saveResolution(buildRequest(), 'company-1');
    expect(saved.resolution.nextConsecutive).toBe(248);
  });

  it('no persiste el nuevo consecutivo si NextPyme rechaza la resolución', async () => {
    const { service, integrationsRepository } = buildService({ putConfigResolution: jest.fn().mockRejectedValue(new Error('Rejected')) });
    await expect(service.saveResolution(buildRequest({ nextConsecutive: 248 }), 'company-1')).rejects.toThrow('Rejected');
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });
});

describe('JarvisSetupService.saveCredentials — identidad del contribuyente', () => {
  const request = {
    business_name: '', person_type: CompanyPersonType.NATURAL_PERSON,
    given_names: ' JUAN   CAMILO ', surnames: ' PEREZ GOMEZ ', trade_name: 'Mi negocio',
    tax_regime: JarvisTaxRegime.COMMON, vat_regime: JarvisVatRegime.NON_RESPONSIBLE,
    tax_responsibility: JarvisTaxResponsibility.NOT_APPLICABLE,
    economic_activity: '4923', country: 'Colombia', department: 'Cundinamarca',
    municipality: 'Soacha', city: 'Soacha', email: 'persona@example.com', address: 'Calle 1', phone: '3001234567',
  };

  it('al guardar la configuración inicial confirma el pedido y habilita sus documentos para la empresa autenticada', async () => {
    const f = buildService({});
    await f.service.saveCredentials(request, 'company-1', 'user-1');
    expect(f.initialPackage.complete).toHaveBeenCalledWith('company-1', 'user-1');
    expect(f.integrationsRepository.save.mock.invocationCallOrder[0]).toBeLessThan(f.initialPackage.complete.mock.invocationCallOrder[0]);
  });

  it('no da el paso por completado si NextPyme no confirma la habilitación', async () => {
    const f = buildService({});
    f.initialPackage.complete.mockRejectedValue(new Error('Pendiente de confirmar en NextPyme'));
    await expect(f.service.saveCredentials(request, 'company-1', 'user-1')).rejects.toThrow('Pendiente de confirmar');
    expect(f.integrationsRepository.save).toHaveBeenCalled();
  });

  it('guarda nombres, apellidos y nombre comercial sin exigir razón social', async () => {
    const { service, integrationsRepository } = buildService({});
    expect(await service.saveCredentials(request, 'company-1')).toMatchObject({ business_name: 'JUAN CAMILO PEREZ GOMEZ' });
    const saved = integrationsRepository.save.mock.calls[0][0].credentials;
    expect(normalizeJarvisCredentials(saved)).toMatchObject({
      person_type: CompanyPersonType.NATURAL_PERSON,
      given_names: 'JUAN CAMILO', surnames: 'PEREZ GOMEZ', trade_name: 'Mi negocio',
    });
  });

  it.each([undefined, null, '', '   ', 0])('guarda tarifa ICA cero cuando se recibe %j', async ica_rate => {
    const { service, integrationsRepository } = buildService({});
    await service.saveCredentials({ ...request, ica_rate } as never, 'company-1');
    expect(integrationsRepository.save.mock.calls[0][0].credentials.ica_rate).toBe(0);
  });
  it('guarda y recupera la tarifa ICA decimal de la empresa', async () => {
    const { service, integrationsRepository } = buildService({});
    await service.saveCredentials({ ...request, ica_rate: 7.66 }, 'company-1');
    const saved = integrationsRepository.save.mock.calls[0][0].credentials;
    expect(saved.ica_rate).toBe(7.66);
    expect(normalizeJarvisCredentials(saved).ica_rate).toBe(7.66);
    expect(normalizeJarvisCredentials({}).ica_rate).toBe(0);
  });
  it.each([JarvisTaxRegime.VAT_RESPONSIBLE, JarvisTaxRegime.VAT_NON_RESPONSIBLE])('guarda el código %s de la tabla maestra y lo devuelve al reabrir', async code => {
    const { service, integrationsRepository, nextPymeMasterCatalogService } = buildService({});
    await service.saveCredentials({ ...request, tax_regime: code }, 'company-1');
    const saved = integrationsRepository.save.mock.calls[0][0];
    expect(saved.credentials.tax_regime).toBe(code);
    expect(saved.credentials.vat_regime).toBe(code === '49' ? 'non_vat_responsible' : 'vat_responsible');
    expect(saved.credentials.tax_responsibility).toBe('R-99-PN');
    expect(normalizeJarvisCredentials(saved.credentials).tax_regime).toBe(code);
    expect(nextPymeMasterCatalogService.getTypeRegimes).toHaveBeenCalledWith('company-1');
    expect(nextPymeMasterCatalogService.getTypeLiabilities).toHaveBeenCalledWith('company-1');
  });
  it('conserva la responsabilidad exacta del catálogo aunque no figure en el enum antiguo', async () => {
    const { service, integrationsRepository, nextPymeMasterCatalogService } = buildService({});
    nextPymeMasterCatalogService.getTypeLiabilities.mockResolvedValue([{ id: 900, code: 'CAT-CODE', name: 'Responsabilidad del catálogo' }]);
    await service.saveCredentials({ ...request, tax_regime: JarvisTaxRegime.VAT_NON_RESPONSIBLE, tax_responsibility: 'CAT-CODE' }, 'company-1');
    expect(normalizeJarvisCredentials(integrationsRepository.save.mock.calls[0][0].credentials).tax_responsibility).toBe('CAT-CODE');
  });
  it('no guarda códigos que no existen en la tabla maestra de la empresa', async () => {
    const { service, integrationsRepository, nextPymeMasterCatalogService } = buildService({});
    nextPymeMasterCatalogService.getTypeRegimes.mockResolvedValue([]);
    await expect(service.saveCredentials({ ...request, tax_regime: JarvisTaxRegime.VAT_NON_RESPONSIBLE }, 'company-1')).rejects.toThrow('tabla maestra');
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });
  it.each([-1, NaN, Infinity, 'inválido', true, [], {}])('rechaza tarifa ICA inválida %j sin guardar', async ica_rate => {
    const { service, integrationsRepository } = buildService({});
    await expect(service.saveCredentials({ ...request, ica_rate } as never, 'company-1')).rejects.toThrow('tarifa de ICA');
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });

  it.each(['given_names', 'surnames'])('exige %s para persona natural', async field => {
    const { service, integrationsRepository } = buildService({});
    await expect(service.saveCredentials({ ...request, [field]: ' ' }, 'company-1')).rejects.toThrow('Los nombres y apellidos son obligatorios');
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });

  it('conserva el flujo de razón social para persona jurídica y limpia los nombres anteriores', async () => {
    const { service, integrationsRepository } = buildService({});
    await service.saveCredentials({ ...request, person_type: CompanyPersonType.LEGAL_ENTITY, business_name: 'Empresa SAS' }, 'company-1');
    const saved = integrationsRepository.save.mock.calls[0][0].credentials;
    expect(saved.business_name).toBe('Empresa SAS');
    expect(saved.given_names).toBeUndefined();
    expect(saved.surnames).toBeUndefined();
  });
});

describe('JarvisSetupService.saveResolution — type_document_id', () => {
  it('usa el typeDocumentId real que trajo el frontend en vez del id fijo por kind (bug real reportado: NextPyme rechazaba la clave técnica porque el id fijo no coincidía con el registrado para esa resolución)', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({ putConfigResolution });

    await service.saveResolution(
      buildRequest({ typeDocumentId: 42 }),
      'company-1',
    );

    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({ type_document_id: 42 }),
      "company-token",
    );
  });

  it('cae al id fijo por kind cuando el frontend no manda typeDocumentId (compatibilidad con el flujo viejo de cargar el PDF)', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({ putConfigResolution });

    await service.saveResolution(
      buildRequest({ kind: JarvisResolutionKind.SUPPORT_DOCUMENT, technicalKey: undefined }),
      'company-1',
    );

    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({ type_document_id: 11 }),
      "company-token",
    );
    expect(putConfigResolution.mock.calls[0][0]).not.toHaveProperty(
      'technical_key',
    );
  });

  it('no manda technical_key al guardar documento soporte aunque el frontend filtre una clave de factura (SETP/SEDS comparten resolución)', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({ putConfigResolution });

    await service.saveResolution(
      buildRequest({
        kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
        prefix: 'SEDS',
        technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
        documentTypeLabel: 'DOCUMENTO SOPORTE',
      }),
      'company-1',
    );

    expect(putConfigResolution.mock.calls[0][0]).not.toHaveProperty(
      'technical_key',
    );
    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({ type_document_id: 11, prefix: 'SEDS' }),
      'company-token',
    );
  });

  it('usa ResolutionNumber y TechnicalKey de la DIAN, no el UUID ni un número viejo de NextPyme', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const findByCompanyAndProvider = jest.fn().mockImplementation(
      async (_companyId: string, provider: string) => {
        if (provider !== 'JARVIS') {
          return null;
        }
        return {
          id: 'integration-1',
          credentials: {
            business_name: 'Empresa SAS',
            trade_name: 'Empresa',
            tax_regime: 'common',
            vat_regime: 'vat_responsible',
            tax_responsibility: 'R-99-PN',
            economic_activity: '1234',
            country: 'CO',
            department: 'Antioquia',
            municipality: 'Medellín',
            city: 'Medellín',
            email: 'a@a.com',
            address: 'Calle 1',
            phone: '3000000000',
            configured_at: new Date().toISOString(),
            technical_key: 'c1d58955-b1f5-4872-bd19-e93b85eea211',
          },
        };
      },
    );
    const { service } = buildService({
      putConfigResolution,
      findByCompanyAndProvider,
      listResolutions: jest.fn().mockResolvedValue([
        {
          prefix: 'FVJ',
          resolution: '18764113677438',
          resolution_date: '2026-08-05',
          from: 1,
          to: 10000,
          date_from: '2026-08-05',
          date_to: '2028-08-05',
          technical_key:
            'a2e4cf48298098fdd401d2e03b14ae13a048c58b6e6b2d122b39aca2a0250c1a',
          dianVigency: true,
        },
      ]),
    });

    await service.saveResolution(
      buildRequest({
        prefix: 'FVJ',
        formNumber: '13028144278805',
        technicalKey: 'c1d58955-b1f5-4872-bd19-e93b85eea211',
        dateFrom: '2026-08-05',
        dateTo: '2028-08-05',
        authorizedAt: '2026-08-05',
        fromNumber: 1,
        toNumber: 10000,
      }),
      'company-1',
    );

    expect(putConfigResolution).toHaveBeenCalledWith(
      {
        type_document_id: 1,
        prefix: 'FVJ',
        resolution: '18764113677438',
        resolution_date: '2026-08-05',
        technical_key:
          'a2e4cf48298098fdd401d2e03b14ae13a048c58b6e6b2d122b39aca2a0250c1a',
        from: 1,
        to: 10000,
        generated_to_date: 0,
        date_from: '2026-08-05',
        date_to: '2028-08-05',
      },
      'company-token',
    );
  });

  it('al guardar documento soporte usa el ResolutionNumber de la DIAN y no manda technical_key', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({
      putConfigResolution,
      listResolutions: jest.fn().mockResolvedValue([
        {
          prefix: 'DSJ',
          resolution: '18764113677707',
          resolution_date: '2026-08-05',
          from: 1,
          to: 10000,
          date_from: '2026-08-05',
          date_to: '2028-08-05',
          dianVigency: true,
        },
      ]),
    });

    await service.saveResolution(
      buildRequest({
        kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
        prefix: 'DSJ',
        formNumber: '13028144278805',
        technicalKey: 'c1d58955-b1f5-4872-bd19-e93b85eea211',
        documentTypeLabel: 'DOCUMENTO SOPORTE',
        dateFrom: '2026-08-05',
        dateTo: '2028-08-05',
        authorizedAt: '2026-08-05',
      }),
      'company-1',
    );

    expect(putConfigResolution.mock.calls[0][0]).not.toHaveProperty(
      'technical_key',
    );
    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({
        type_document_id: 11,
        prefix: 'DSJ',
        resolution: '18764113677707',
      }),
      'company-token',
    );
  });

  it('cae al id fijo de factura electrónica cuando no manda typeDocumentId', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({ putConfigResolution });

    await service.saveResolution(buildRequest(), 'company-1');

    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({ type_document_id: 1 }),
      "company-token",
    );
  });

  it('guarda support_document sin borrar la resolución de factura ya persistida', async () => {
    const findByCompanyAndProvider = jest.fn().mockResolvedValue({
      id: 'integration-1',
      credentials: {
        business_name: 'Empresa SAS',
        trade_name: 'Empresa',
        tax_regime: 'common',
        vat_regime: 'vat_responsible',
        tax_responsibility: 'R-99-PN',
        economic_activity: '1234',
        country: 'CO',
        department: 'Antioquia',
        municipality: 'Medellín',
        city: 'Medellín',
        email: 'a@a.com',
        address: 'Calle 1',
        phone: '3000000000',
        configured_at: new Date().toISOString(),
        resolutions: {
          electronic_invoice: {
            kind: JarvisResolutionKind.ELECTRONIC_INVOICE,
            prefix: 'SETP',
            formNumber: '18760000001',
            documentTypeLabel: 'Factura electrónica de Venta',
            fromNumber: 990000000,
            toNumber: 995000000,
            nextConsecutive: 990000008,
            technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
            dateFrom: '2019-01-19',
            dateTo: '2030-01-19',
          },
        },
      },
    });
    const { service, integrationsRepository } = buildService({
      findByCompanyAndProvider,
    });

    await service.saveResolution(
      buildRequest({
        kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
        prefix: 'SEDS',
        fromNumber: 984000000,
        toNumber: 985000000,
        technicalKey: undefined,
        documentTypeLabel: 'DOCUMENTO SOPORTE',
        dateFrom: '2019-01-19',
        dateTo: '2030-06-30',
      }),
      'company-1',
    );

    const saved = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(saved.credentials.resolutions.electronic_invoice.prefix).toBe('SETP');
    expect(saved.credentials.resolutions.support_document).toEqual(
      expect.objectContaining({
        kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
        prefix: 'SEDS',
        formNumber: '18760000001',
        fromNumber: 984000000,
        toNumber: 985000000,
        nextConsecutive: 984000000,
      }),
    );
  });

  it('typeDocumentId=0 (NEXTPYME_UNKNOWN_TYPE_DOCUMENT_ID) no se manda tal cual — cae al id fijo por kind (bug real reportado: NextPyme seguía rechazando la clave técnica porque 0 tampoco es "factura electrónica" para su catálogo)', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const { service } = buildService({ putConfigResolution });

    await service.saveResolution(
      buildRequest({ typeDocumentId: 0 }),
      'company-1',
    );

    expect(putConfigResolution).toHaveBeenCalledWith(
      expect.objectContaining({ type_document_id: 1 }),
      "company-token",
    );
  });
});

describe('JarvisSetupService.listAvailableResolutions — normalización de typeDocumentId', () => {
  it('normaliza type_document_id=0 (NEXTPYME_UNKNOWN_TYPE_DOCUMENT_ID, sentinel del parseo del sobre DIAN) a null en vez de reportarlo como si fuera un id real', async () => {
    const { service } = buildService({
      listResolutions: jest.fn().mockResolvedValue([
        {
          type_document_id: 0,
          prefix: 'FE',
          number: 1,
          from: 1,
          to: 10000,
        },
      ]),
    });

    const result = await service.listAvailableResolutions();

    expect(result.resolutions).toHaveLength(1);
    expect(result.resolutions[0].typeDocumentId).toBeNull();
    expect(result.resolutions[0].kind).toBeNull();
  });

  it('conserva un type_document_id real distinto de 0', async () => {
    const { service } = buildService({
      listResolutions: jest.fn().mockResolvedValue([
        {
          type_document_id: 1,
          prefix: 'FE',
          number: 1,
          from: 1,
          to: 10000,
        },
      ]),
    });

    const result = await service.listAvailableResolutions();

    expect(result.resolutions[0].typeDocumentId).toBe(1);
    expect(result.resolutions[0].kind).toBe(
      JarvisResolutionKind.ELECTRONIC_INVOICE,
    );
  });

  it('separa factura (1) y documento soporte (11) para los selectores de Configuración', async () => {
    const { service } = buildService({
      listResolutions: jest.fn().mockResolvedValue([
        {
          type_document_id: 1,
          prefix: 'FVJ',
          resolution: '18764113677438',
          number: 1,
          from: 1,
          to: 10000,
          date_from: '2026-08-05',
          date_to: '2028-08-05',
        },
        {
          type_document_id: 11,
          prefix: 'DSJ',
          resolution: '13028144278805',
          number: 1,
          from: 1,
          to: 10000,
          date_from: '2026-08-05',
          date_to: '2027-08-05',
        },
      ]),
    });

    const result = await service.listAvailableResolutions();

    expect(result.resolutions).toEqual([
      expect.objectContaining({
        prefix: 'FVJ',
        kind: JarvisResolutionKind.ELECTRONIC_INVOICE,
        typeDocumentId: 1,
      }),
      expect.objectContaining({
        prefix: 'DSJ',
        kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
        typeDocumentId: 11,
      }),
    ]);
  });
});

describe('Numeracion independiente de notas credito', () => {
  it('avanza a 2 después de un envío aceptado aunque no hubiera numeración previa', async () => {
    const { service, integrationsRepository } = buildService({});

    await service.commitResolutionNumber(
      'company-1',
      JarvisResolutionKind.CREDIT_NOTE,
      1,
    );

    const saved = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(saved.credentials.resolutions.credit_note.nextConsecutive).toBe(2);
    expect(saved.credentials.resolutions.credit_note.prefix).toBe('NC');
  });

  it('asigna NC desde 1 sin que el cliente configure la numeración', async () => {
    const { service, integrationsRepository } = buildService({});

    await expect(
      service.allocateResolutionNumber(
        'company-1',
        JarvisResolutionKind.CREDIT_NOTE,
      ),
    ).resolves.toEqual(
      expect.objectContaining({ prefix: 'NC', number: 1, formNumber: null }),
    );

    const saved = integrationsRepository.save.mock.calls[0][0];
    expect(saved.credentials.resolutions.credit_note).toEqual(
      expect.objectContaining({ prefix: 'NC', nextConsecutive: 1 }),
    );
  });

  it('guarda NC sin clave tecnica y conserva factura y soporte al avanzar', async () => {
    const {service, integrationsRepository, nextPymeApiClient} = buildService({});
    const saved = await service.saveResolution(buildRequest({ kind: JarvisResolutionKind.CREDIT_NOTE, prefix: 'NC', technicalKey: undefined }), 'company-1');
    expect(nextPymeApiClient.putConfigResolution).toHaveBeenCalledWith(expect.objectContaining({ type_document_id: 4 }), "company-token");
    expect(nextPymeApiClient.putConfigResolution.mock.calls[0][0]).not.toHaveProperty(
      'technical_key',
    );
    const integration = integrationsRepository.save.mock.calls[0][0];
    const invoice = { ...saved.resolution, kind: JarvisResolutionKind.ELECTRONIC_INVOICE, prefix: 'FV', nextConsecutive: 50 };
    integration.credentials.resolutions.electronic_invoice = invoice;
    integrationsRepository.findByCompanyAndProvider.mockResolvedValue(integration);
    expect(await service.allocateResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE)).toEqual(expect.objectContaining({ prefix: 'NC', number: 1 }));
    await service.commitResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE, 1);
    const updated = integrationsRepository.save.mock.calls.at(-1)![0].credentials.resolutions;
    expect(updated.credit_note.nextConsecutive).toBe(2);
    expect(updated.electronic_invoice.nextConsecutive).toBe(50);
  });
});

describe('Numeracion independiente de notas de ajuste', () => {
  it('asigna NDS desde 1 sin que el cliente configure la numeración', async () => {
    const { service, integrationsRepository } = buildService({});

    await expect(
      service.allocateResolutionNumber(
        'company-1',
        JarvisResolutionKind.SUPPORT_CREDIT_NOTE,
      ),
    ).resolves.toEqual(
      expect.objectContaining({ prefix: 'NDS', number: 1, formNumber: null }),
    );

    const saved = integrationsRepository.save.mock.calls[0][0];
    expect(saved.credentials.resolutions.support_credit_note).toEqual(
      expect.objectContaining({ prefix: 'NDS', nextConsecutive: 1 }),
    );
  });

  it('usa el resolution_number del documento soporte en la nota de ajuste', async () => {
    const { service } = buildService({
      findByCompanyAndProvider: jest.fn().mockResolvedValue({
        id: 'integration-1',
        credentials: {
          resolutions: {
            support_document: {
              kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
              documentTypeLabel: 'DOCUMENTO SOPORTE',
              prefix: 'DS',
              formNumber: '18764113677438',
              fromNumber: 1,
              toNumber: 1000,
              nextConsecutive: 2,
            },
          },
        },
      }),
    });

    await expect(
      service.allocateResolutionNumber(
        'company-1',
        JarvisResolutionKind.SUPPORT_CREDIT_NOTE,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        prefix: 'NDS',
        number: 1,
        formNumber: '18764113677438',
      }),
    );
  });

  it('avanza a 2 después de un envío aceptado aunque no hubiera numeración previa', async () => {
    const { service, integrationsRepository } = buildService({});

    await service.commitResolutionNumber(
      'company-1',
      JarvisResolutionKind.SUPPORT_CREDIT_NOTE,
      1,
    );

    const saved = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(saved.credentials.resolutions.support_credit_note.nextConsecutive).toBe(2);
    expect(saved.credentials.resolutions.support_credit_note.prefix).toBe('NDS');
  });

  it('registra NDS en NextPyme con type_document_id 13 y los datos DIAN del documento soporte', async () => {
    const putConfigResolution = jest.fn().mockResolvedValue({});
    const findByCompanyAndProvider = jest.fn().mockResolvedValue({
      id: 'integration-1',
      credentials: {
        business_name: 'Empresa SAS',
        trade_name: 'Empresa',
        tax_regime: 'common',
        vat_regime: 'vat_responsible',
        tax_responsibility: 'R-99-PN',
        economic_activity: '1234',
        country: 'CO',
        department: 'Antioquia',
        municipality: 'Medellín',
        city: 'Medellín',
        email: 'a@a.com',
        address: 'Calle 1',
        phone: '3000000000',
        configured_at: new Date().toISOString(),
        resolutions: {
          support_document: {
            kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
            documentTypeLabel: 'DOCUMENTO SOPORTE',
            prefix: 'DSJ',
            formNumber: '18764113677707',
            fromNumber: 1,
            toNumber: 10000,
            nextConsecutive: 2,
            authorizedAt: '2026-08-05',
            dateFrom: '2026-08-05',
            dateTo: '2028-08-05',
          },
        },
      },
    });
    const { service } = buildService({ putConfigResolution, findByCompanyAndProvider });

    await service.ensureSupportCreditNotePrefixOnNextPyme(
      'company-1',
      'nds',
      'company-token',
    );

    expect(putConfigResolution).toHaveBeenCalledWith(
      {
        type_document_id: 13,
        prefix: 'NDS',
        resolution: '18764113677707',
        resolution_date: '2026-08-05',
        from: 1,
        to: 9999999,
        generated_to_date: 0,
        date_from: '2026-08-05',
        date_to: '2028-08-05',
      },
      'company-token',
    );
    expect(putConfigResolution.mock.calls[0][0]).not.toHaveProperty('technical_key');
  });

  it('no registra NDS si falta la resolución de documento soporte', async () => {
    const putConfigResolution = jest.fn();
    const { service } = buildService({ putConfigResolution });
    await expect(
      service.ensureSupportCreditNotePrefixOnNextPyme(
        'company-1',
        'NDS',
        'company-token',
      ),
    ).rejects.toThrow('Documento soporte');
    expect(putConfigResolution).not.toHaveBeenCalled();
  });
});

describe('Numeracion independiente de notas debito', () => {
  it('avanza a 2 después de un envío aceptado aunque no hubiera numeración previa', async () => {
    const { service, integrationsRepository } = buildService({});

    await service.commitResolutionNumber(
      'company-1',
      JarvisResolutionKind.DEBIT_NOTE,
      1,
    );

    const saved = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(saved.credentials.resolutions.debit_note.nextConsecutive).toBe(2);
    expect(saved.credentials.resolutions.debit_note.prefix).toBe('ND');
  });

  it('asigna ND desde 1 sin que el cliente configure la numeración', async () => {
    const { service, integrationsRepository } = buildService({});

    await expect(
      service.allocateResolutionNumber(
        'company-1',
        JarvisResolutionKind.DEBIT_NOTE,
      ),
    ).resolves.toEqual(
      expect.objectContaining({ prefix: 'ND', number: 1, formNumber: null }),
    );

    const saved = integrationsRepository.save.mock.calls[0][0];
    expect(saved.credentials.resolutions.debit_note).toEqual(
      expect.objectContaining({ prefix: 'ND', nextConsecutive: 1 }),
    );
  });

  it('guarda ND sin clave tecnica y conserva factura y soporte al avanzar', async () => {
    const {service, integrationsRepository, nextPymeApiClient} = buildService({});
    const saved = await service.saveResolution(buildRequest({ kind: JarvisResolutionKind.DEBIT_NOTE, prefix: 'ND', technicalKey: undefined }), 'company-1');
    expect(nextPymeApiClient.putConfigResolution).toHaveBeenCalledWith(expect.objectContaining({ type_document_id: 5 }), "company-token");
    expect(nextPymeApiClient.putConfigResolution.mock.calls[0][0]).not.toHaveProperty(
      'technical_key',
    );
    const integration = integrationsRepository.save.mock.calls[0][0];
    const invoice = { ...saved.resolution, kind: JarvisResolutionKind.ELECTRONIC_INVOICE, prefix: 'FV', nextConsecutive: 50 };
    integration.credentials.resolutions.electronic_invoice = invoice;
    integrationsRepository.findByCompanyAndProvider.mockResolvedValue(integration);
    expect(await service.allocateResolutionNumber('company-1', JarvisResolutionKind.DEBIT_NOTE)).toEqual(expect.objectContaining({ prefix: 'ND', number: 1 }));
    await service.commitResolutionNumber('company-1', JarvisResolutionKind.DEBIT_NOTE, 1);
    const updated = integrationsRepository.save.mock.calls.at(-1)![0].credentials.resolutions;
    expect(updated.debit_note.nextConsecutive).toBe(2);
    expect(updated.electronic_invoice.nextConsecutive).toBe(50);
  });
});

describe('JarvisSetupService.allocateResolutionNumber — DS', () => {
  it('asigna el consecutivo local y no consulta ni restringe vigencia antes de emitir', async () => {
    const putConfigResolution = jest.fn();
    const listResolutions = jest.fn();
    const { service, integrationsRepository } = buildService({
      putConfigResolution,
      listResolutions,
    });

    integrationsRepository.findByCompanyAndProvider.mockResolvedValue({
      id: 'integration-1',
      credentials: {
        business_name: 'Empresa SAS',
        economic_activity: '1234',
        tax_regime: 'common',
        vat_regime: 'vat_responsible',
        tax_responsibility: 'R-99-PN',
        country: 'CO',
        department: 'Antioquia',
        municipality: 'Medellín',
        city: 'Medellín',
        email: 'a@a.com',
        address: 'Calle 1',
        phone: '3000000000',
        configured_at: new Date().toISOString(),
        resolutions: {
          support_document: {
            kind: JarvisResolutionKind.SUPPORT_DOCUMENT,
            prefix: 'DSJ',
            formNumber: '13028144278805',
            documentTypeLabel: 'DOCUMENTO SOPORTE',
            fromNumber: 1,
            toNumber: 10000,
            nextConsecutive: 1,
            dateFrom: '2026-08-05',
            dateTo: '2027-08-05',
          },
        },
      },
    });

    await expect(
      service.allocateResolutionNumber(
        'company-1',
        JarvisResolutionKind.SUPPORT_DOCUMENT,
      ),
    ).resolves.toEqual({
      prefix: 'DSJ',
      number: 1,
      toNumber: 10000,
      formNumber: '13028144278805',
    });
    expect(listResolutions).not.toHaveBeenCalled();
    expect(putConfigResolution).not.toHaveBeenCalled();
  });
});

describe('resoluciones con base de datos no disponible', () => {
  it.each(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'])('informa la causa %s sin ocultarla como error de resoluciones', async code => {
    const { service } = buildService({ listResolutions: jest.fn().mockRejectedValue(Object.assign(new Error('private connection details'), { code })) });
    await expect(service.listAvailableResolutions('company')).rejects.toThrow('No se pudo conectar con la base de datos');
  });
});

describe('el contador de resoluciones no retrocede', () => {
  it('mantiene el siguiente número reservado cuando llega una confirmación anterior', async () => {
    const { service, integrationsRepository } = buildService({});
    await service.commitResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE, 40);
    await service.commitResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE, 3);
    const saved = integrationsRepository.save.mock.calls.at(-1)![0];
    expect(saved.credentials.resolutions.credit_note.nextConsecutive).toBe(41);
  });
  it('no modifica una resolución nueva si el prefijo cambió durante la reserva', async () => {
    const { service, integrationsRepository } = buildService({});
    await service.commitResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE, 2);
    integrationsRepository.save.mockClear();
    await expect(service.commitResolutionNumber('company-1', JarvisResolutionKind.CREDIT_NOTE, 50, 'OTRO')).rejects.toThrow('prefijo cambió');
    expect(integrationsRepository.save).not.toHaveBeenCalled();
  });
});
