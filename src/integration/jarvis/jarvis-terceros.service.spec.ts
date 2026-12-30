import { SHARED_DEMO_COMPANY_ID, SHARED_DEMO_TOKEN } from '../../advisor/shared-demo.constants';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { JarvisTercerosService } from './jarvis-terceros.service';
import { JarvisDocumentType } from './enums/jarvis-document-type.enum';
import { JarvisTaxRegime } from './enums/jarvis-tax-regime.enum';

describe('códigos tributarios de la tabla maestra', () => {
  const request = { document_type: JarvisDocumentType.NIT, document_number: '900123456', name: 'Cliente', tax_regime: JarvisTaxRegime.VAT_NON_RESPONSIBLE, tax_responsibility: 'O-13', type_regime_id: 1 };
  it('conserva el código seleccionado aunque el ID antiguo no corresponda y guarda el ID real consultado', async () => {
    const { service, nextPymeMasterCatalogService, jarvisTercerosRepository } = buildService({ save: jest.fn(async entity => ({ ...entity, id: 'new', createdAt: new Date(), updatedAt: new Date() })) });
    nextPymeMasterCatalogService.getTypeRegimes.mockResolvedValue([{ id: 82, code: '49', name: 'No responsable' }]);
    const result = await service.create(request, 'company-1');
    expect(result.tercero).toMatchObject({ tax_regime: '49', type_regime_id: 82, tax_responsibility: 'O-13' });
    expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({ taxRegime: '49', typeRegimeId: 82, taxResponsibility: 'O-13' }));
  });
  it.each(['regime', 'liability'])('rechaza un %s ausente de la tabla maestra antes de guardar', async kind => {
    const { service, nextPymeMasterCatalogService, jarvisTercerosRepository } = buildService({});
    if (kind === 'regime') nextPymeMasterCatalogService.getTypeRegimes.mockResolvedValue([]);
    else nextPymeMasterCatalogService.getTypeLiabilities.mockResolvedValue([]);
    await expect(service.create(request, 'company-1')).rejects.toThrow('tabla maestra');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
});

describe('sucursales del tercero', () => {
  const request = { document_type: JarvisDocumentType.NIT, document_number: '900123456', name: 'Cliente' };
  it('crea sucursal 0 por defecto, bloquea el duplicado y permite el mismo NIT en sucursal 1', async () => {
    const rows: any[] = [];
    const { service } = buildService({
      findByCompanyAndDocument: jest.fn(async (companyId, documentType, documentNumber, branchCode) => rows.find(row => row.companyId === companyId && row.documentType === documentType && row.documentNumber === documentNumber && row.branchCode === branchCode)),
      save: jest.fn(async entity => { const row = { ...entity, id: 'third-' + rows.length, createdAt: new Date(), updatedAt: new Date() }; rows.push(row); return row; }),
    });
    const principal = await service.create(request, 'company-1');
    expect(principal.tercero.branch_code).toBe(0);
    await expect(service.create(request, 'company-1')).rejects.toThrow('sucursal 0');
    const branch = await service.create({ ...request, branch_code: 1 }, 'company-1');
    expect(branch.tercero).toMatchObject({ document_number: '900123456', branch_code: 1 });
    expect(branch.tercero.id).not.toBe(principal.tercero.id);
    await expect(service.create({ ...request, branch_code: 1 }, 'company-1')).rejects.toThrow('sucursal 1');
    expect(rows).toHaveLength(2);
  });
  it('conserva la sucursal al editar si el cliente antiguo omite el campo', async () => {
    const target = { id: 'third-7', branchCode: 7, createdAt: new Date(), updatedAt: new Date() };
    const { service } = buildService({ findByIdAndCompany: jest.fn().mockResolvedValue(target) });
    expect((await service.update('third-7', request, 'company-1')).tercero.branch_code).toBe(7);
  });
  it('convierte la carrera de dos guardados en el aviso de tercero duplicado', async () => {
    const { service } = buildService({ save: jest.fn().mockRejectedValue({ driverError: { code: '23505', constraint: 'IDX_jarvis_terceros_company_document' } }) });
    await expect(service.create({ ...request, branch_code: 3 }, 'company-1')).rejects.toThrow('sucursal 3');
  });
  it('rechaza la sucursal negativa antes de guardar', async () => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.create({ ...request, branch_code: -1 }, 'company-1')).rejects.toThrow('sucursal');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
});

function buildService(overrides: {
  findByIdAndCompany?: jest.Mock;
  deleteByIdAndCompany?: jest.Mock;
  findPendingSupplierCandidates?: jest.Mock;
  lookupDocument?: jest.Mock;
  findByCompanyAndDocument?: jest.Mock;
  save?: jest.Mock;
  create?: jest.Mock;
  prepareDocumentsInBackground?: jest.Mock;
  resolveSiblingsForSupplier?: jest.Mock;
  findByCompanyAndProvider?: jest.Mock;
  findCompanyById?: jest.Mock;
  findCompanyByNit?: jest.Mock;
}) {
  const integrationsRepository = {
    findByCompanyAndProvider:
      overrides.findByCompanyAndProvider ??
      jest.fn().mockResolvedValue({ id: 'integration-1', credentials: null }),
  };
  const jarvisTercerosRepository = {
    findByIdAndCompany: overrides.findByIdAndCompany ?? jest.fn().mockResolvedValue(null),
    deleteByIdAndCompany: overrides.deleteByIdAndCompany ?? jest.fn().mockResolvedValue({ affected: 0 }),
    findByCompanyAndDocument:
      overrides.findByCompanyAndDocument ?? jest.fn().mockResolvedValue(null),
    save: overrides.save ?? jest.fn().mockImplementation((entity) => ({ ...entity, createdAt: entity.createdAt ?? new Date(), updatedAt: entity.updatedAt ?? new Date() })),
    create:
      overrides.create ?? jest.fn().mockImplementation((entity) => entity),
  };
  const nextPymeRutService = {
    lookupDocument:
      overrides.lookupDocument ??
      jest.fn().mockResolvedValue({ found: false, document_number: '' }),
  };
  const electronicDocumentsRepository = {
    findPendingSupplierCandidates:
      overrides.findPendingSupplierCandidates ?? jest.fn().mockResolvedValue([]),
  };
  const jarvisDocumentPreparationService = {
    prepareDocumentsInBackground:
      overrides.prepareDocumentsInBackground ?? jest.fn(),
    resolveSiblingsForSupplier:
      overrides.resolveSiblingsForSupplier ?? jest.fn().mockResolvedValue(undefined),
  };
  const nextPymeMasterCatalogService = {
    resolveDocumentIdentification: jest.fn(async (value: string, _company: string, id?: number) => {
      const rows = [{ id: 6, code: '31', value: 'NIT' }, { id: 3, code: '13', value: 'CC' }, { id: 5, code: '22', value: 'CE' }, { id: 7, code: '41', value: 'PA' }, { id: 808, code: '48', value: '48' }, { id: 991, code: '50', value: '50' }];
      const row=rows.find(row=>id!=null?row.id===id:row.value===value||row.code===value);
      if(!row) throw new Error('Tipo ausente del catálogo'); return row;
    }),
    getTypeLiabilities: jest.fn().mockResolvedValue([{ id: 117, code: 'R-99-PN', name: 'No responsable' }, { id: 7, code: 'O-13', name: 'Gran contribuyente' }]),
    getMunicipalities: jest.fn().mockResolvedValue([]),
    getTypeRegimes: jest.fn().mockResolvedValue([{ id: 1, code: '48', name: 'Responsable de IVA' }, { id: 2, code: '49', name: 'No responsable de IVA' }]),
  };
  const companiesRepository = {
    findByNit: overrides.findCompanyByNit ?? jest.fn().mockResolvedValue(null),
    findById:
      overrides.findCompanyById ??
      jest.fn().mockResolvedValue({ nextPymeToken: null }),
  };

  const service = new JarvisTercerosService(
    integrationsRepository as any,
    jarvisTercerosRepository as any,
    nextPymeRutService as any,
    electronicDocumentsRepository as any,
    jarvisDocumentPreparationService as any,
    nextPymeMasterCatalogService as any,
    companiesRepository as any,
  );

  return {
    service,
    integrationsRepository,
    jarvisTercerosRepository,
    nextPymeRutService,
    electronicDocumentsRepository,
    jarvisDocumentPreparationService,
    companiesRepository,
    nextPymeMasterCatalogService,
  };
}

describe('DV obligatorio para terceros con NIT', () => {
  const request = { document_type: JarvisDocumentType.NIT, document_number: '900123456', name: 'Empresa' };
  it('consulta el DV faltante con el token de la empresa y lo guarda', async () => {
    const { service, nextPymeRutService, jarvisTercerosRepository } = buildService({
      findCompanyById: jest.fn().mockResolvedValue({ nextPymeToken: 'owner-token' }),
      lookupDocument: jest.fn().mockResolvedValue({ found: true, document_number: '900123456', check_digit: '8' }),
    });
    const result = await service.create(request, 'company-1');
    expect(nextPymeRutService.lookupDocument).toHaveBeenCalledWith(JarvisDocumentType.NIT, '900123456', 'owner-token');
    expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({ checkDigit: '8' }));
    expect(result.tercero.check_digit).toBe('8');
  });
  it.each([undefined, ''])('calcula y guarda el DV si NextPyme falla y el campo viene %s', async check_digit => {
    const { service } = buildService({ lookupDocument: jest.fn().mockRejectedValue(new Error('NextPyme no disponible')) });
    expect((await service.create({ ...request, check_digit }, 'company-1')).tercero.check_digit).toBe('8');
  });
  it('no usa el DV de un resultado de otro documento', async () => {
    const { service } = buildService({ lookupDocument: jest.fn().mockResolvedValue({ found: true, document_number: '800197268', check_digit: '4' }) });
    expect((await service.create(request, 'company-1')).tercero.check_digit).toBe('8');
  });
  it('preserva el cero digitado sin hacer una consulta innecesaria', async () => {
    const { service, nextPymeRutService } = buildService({});
    expect((await service.create({ ...request, check_digit: '0' }, 'company-1')).tercero.check_digit).toBe('0');
    expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
  });
  it('mantiene el DV existente al editar el mismo NIT sin enviarlo', async () => {
    const { service, nextPymeRutService } = buildService({ findByIdAndCompany: jest.fn().mockResolvedValue({ id: 'third', documentType: 'NIT', documentNumber: '900123456', checkDigit: '0' }) });
    expect((await service.update('third', request, 'company-1')).tercero.check_digit).toBe('0');
    expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
  });
  it('no agrega DV ni consulta NextPyme para una cédula', async () => {
    const { service, nextPymeRutService } = buildService({});
    expect((await service.create({ ...request, document_type: JarvisDocumentType.CC }, 'company-1')).tercero.check_digit).toBeNull();
    expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
  });
  it('completa también el DV en la creación masiva de proveedores pendientes', async () => {
    const { service, jarvisTercerosRepository } = buildService({});
    await service.createBulk({ suppliers: [{ ...request, document_id: 'doc' }] }, 'company-1');
    expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({ checkDigit: '8' }));
  });
  it.each(['ABC123', '1234567890123456'])('no guarda un NIT no calculable: %s', async document_number => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.create({ ...request, document_number }, 'company-1')).rejects.toThrow('El NIT');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
});

describe('JarvisTercerosService.listPendingSuppliers', () => {
  it('enriquece cada proveedor pendiente con el nombre/correo de NextPyme cuando lo encuentra', async () => {
    const { service } = buildService({
      findPendingSupplierCandidates: jest.fn().mockResolvedValue([
        {
          documentId: 'doc-1',
          documentNumberThird: '900123456',
          documentTypeThird: 'NIT',
          supplierName: 'Nombre del documento importado',
        },
      ]),
      lookupDocument: jest.fn().mockResolvedValue({
        found: true,
        document_number: '900123456',
        name: 'Nombre NextPyme SAS',
        email: 'contacto@nextpyme.com',
      }),
    });

    const result = await service.listPendingSuppliers('company-1');

    expect(result.items).toEqual([
      {
        document_id: 'doc-1',
        document_type: JarvisDocumentType.NIT,
        document_number: '900123456',
        name: 'Nombre NextPyme SAS',
        email: 'contacto@nextpyme.com',
      },
    ]);
  });

  it('si NextPyme no encuentra nada, conserva el nombre que ya traía el documento importado y deja el correo vacío', async () => {
    const { service } = buildService({
      findPendingSupplierCandidates: jest.fn().mockResolvedValue([
        {
          documentId: 'doc-1',
          documentNumberThird: '900123456',
          documentTypeThird: 'NIT',
          supplierName: 'Nombre del documento importado',
        },
      ]),
      lookupDocument: jest.fn().mockResolvedValue({
        found: false,
        document_number: '900123456',
      }),
    });

    const result = await service.listPendingSuppliers('company-1');

    expect(result.items).toEqual([
      {
        document_id: 'doc-1',
        document_type: JarvisDocumentType.NIT,
        document_number: '900123456',
        name: 'Nombre del documento importado',
        email: null,
      },
    ]);
  });

  it('un fallo de NextPyme en un proveedor puntual no tumba el resto del listado', async () => {
    const lookupDocument = jest
      .fn()
      .mockRejectedValueOnce(new Error('NextPyme caído'))
      .mockResolvedValueOnce({
        found: true,
        document_number: '900654321',
        name: 'Proveedor 2 SAS',
        email: 'p2@correo.com',
      });

    const { service } = buildService({
      findPendingSupplierCandidates: jest.fn().mockResolvedValue([
        {
          documentId: 'doc-1',
          documentNumberThird: '900123456',
          documentTypeThird: 'NIT',
          supplierName: 'Proveedor 1 (del documento)',
        },
        {
          documentId: 'doc-2',
          documentNumberThird: '900654321',
          documentTypeThird: 'NIT',
          supplierName: 'Proveedor 2 (del documento)',
        },
      ]),
      lookupDocument,
    });

    const result = await service.listPendingSuppliers('company-1');

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toEqual({
      document_id: 'doc-1',
      document_type: JarvisDocumentType.NIT,
      document_number: '900123456',
      name: 'Proveedor 1 (del documento)',
      email: null,
    });
    expect(result.items[1]).toEqual({
      document_id: 'doc-2',
      document_type: JarvisDocumentType.NIT,
      document_number: '900654321',
      name: 'Proveedor 2 SAS',
      email: 'p2@correo.com',
    });
  });
});

describe('JarvisTercerosService.create', () => {
  it('guarda el tercero sin buscar documentos pendientes del proveedor', async () => {
    const resolveSiblingsForSupplier = jest.fn().mockResolvedValue(undefined);
    const save = jest.fn().mockImplementation((entity) => ({
      ...entity,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    }));
    const { service } = buildService({
      resolveSiblingsForSupplier,
      save,
    });

    await service.create(
      {
        document_type: JarvisDocumentType.NIT,
        document_number: '900123456',
        name: 'Proveedor Nuevo SAS',
      },
      'company-1',
    );

    expect(resolveSiblingsForSupplier).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ municipalityId: null }),
    );
  });

  it('guarda la ciudad del tercero cuando el usuario la elige', async () => {
    const save = jest.fn().mockImplementation((entity) => ({
      ...entity,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    }));
    const { service } = buildService({
      save,
    });

    await service.create(
      {
        document_type: JarvisDocumentType.NIT,
        document_number: '900123456',
        name: 'Proveedor Nuevo SAS',
        municipality_id: 1,
      },
      'company-1',
    );

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ municipalityId: 1 }),
    );
  });
});

describe('JarvisTercerosService.createBulk', () => {
  it('crea los proveedores nuevos y reanuda la preparación de su documento pendiente', async () => {
    const save = jest.fn().mockImplementation((entity) => entity);
    const prepareDocumentsInBackground = jest.fn();

    const { service, jarvisTercerosRepository } = buildService({
      findByCompanyAndDocument: jest.fn().mockResolvedValue(null),
      save,
      prepareDocumentsInBackground,
    });

    const result = await service.createBulk(
      {
        suppliers: [
          {
            document_id: 'doc-1',
            document_type: JarvisDocumentType.NIT,
            document_number: '900123456',
            name: 'Proveedor 1 SAS',
            email: 'p1@correo.com',
          },
        ],
      },
      'company-1',
    );

    expect(result).toEqual({ created: 1, skipped: 0 });
    expect(jarvisTercerosRepository.save).toHaveBeenCalledTimes(1);
    expect(prepareDocumentsInBackground).toHaveBeenCalledWith(
      ['doc-1'],
      'company-1',
    );
  });

  it('un proveedor que ya tiene tercero se cuenta como "skipped" en vez de romper el lote — y su documento igual se reanuda', async () => {
    const findByCompanyAndDocument = jest
      .fn()
      .mockResolvedValueOnce({ id: 'existing-tercero' })
      .mockResolvedValueOnce(null);
    const save = jest.fn().mockImplementation((entity) => entity);
    const prepareDocumentsInBackground = jest.fn();

    const { service } = buildService({
      findByCompanyAndDocument,
      save,
      prepareDocumentsInBackground,
    });

    const result = await service.createBulk(
      {
        suppliers: [
          {
            document_id: 'doc-1',
            document_type: JarvisDocumentType.NIT,
            document_number: '900123456',
            name: 'Ya existe SAS',
          },
          {
            document_id: 'doc-2',
            document_type: JarvisDocumentType.NIT,
            document_number: '900654321',
            name: 'Nuevo proveedor SAS',
          },
        ],
      },
      'company-1',
    );

    expect(result).toEqual({ created: 1, skipped: 1 });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'existing-tercero', checkDigit: '8' }));
    expect(prepareDocumentsInBackground).toHaveBeenCalledWith(
      ['doc-1', 'doc-2'],
      'company-1',
    );
  });

  it('ignora filas sin número de documento o sin nombre en vez de fallar el lote entero', async () => {
    const save = jest.fn().mockImplementation((entity) => entity);
    const prepareDocumentsInBackground = jest.fn();

    const { service } = buildService({
      findByCompanyAndDocument: jest.fn().mockResolvedValue(null),
      save,
      prepareDocumentsInBackground,
    });

    const result = await service.createBulk(
      {
        suppliers: [
          {
            document_id: 'doc-1',
            document_type: JarvisDocumentType.NIT,
            document_number: '',
            name: 'Sin número',
          },
          {
            document_id: 'doc-2',
            document_type: JarvisDocumentType.NIT,
            document_number: '900123456',
            name: '',
          },
        ],
      },
      'company-1',
    );

    expect(result).toEqual({ created: 0, skipped: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(prepareDocumentsInBackground).not.toHaveBeenCalled();
  });

  it('no reanuda nada si el lote llega vacío', async () => {
    const { service, jarvisDocumentPreparationService } = buildService({});

    const result = await service.createBulk(
      { suppliers: [] },
      'company-1',
    );

    expect(result).toEqual({ created: 0, skipped: 0 });
    expect(
      jarvisDocumentPreparationService.prepareDocumentsInBackground,
    ).not.toHaveBeenCalled();
  });
});

describe('JarvisTercerosService.lookupNit', () => {
  it('consulta terceros de la demo con el token del emisor Jarvis sin modificar la empresa demo', async () => {
    const lookupDocument = jest.fn().mockResolvedValue({ found: true, name: 'Empresa real' });
    const findCompanyByNit = jest.fn().mockResolvedValue({ nextPymeToken: ' issuer-token ' });
    const { service, companiesRepository } = buildService({ lookupDocument, findCompanyByNit });
    await service.lookupNit(SHARED_DEMO_COMPANY_ID, JarvisDocumentType.NIT, '900123456-7');
    expect(findCompanyByNit).toHaveBeenCalledWith('902086460');
    expect(lookupDocument).toHaveBeenCalledWith(JarvisDocumentType.NIT, '900123456', 'issuer-token');
    expect(companiesRepository.findById).not.toHaveBeenCalled();
  });

  it.each([null, { nextPymeToken: ' ' }, { nextPymeToken: SHARED_DEMO_TOKEN }])(
    'rechaza la consulta demo sin credencial real del emisor: %j', async issuer => {
      const { service, nextPymeRutService } = buildService({ findCompanyByNit: jest.fn().mockResolvedValue(issuer) });
      await expect(service.lookupNit(SHARED_DEMO_COMPANY_ID, JarvisDocumentType.NIT, '900123456')).rejects.toThrow('token de NextPyme de Jarvis');
      expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
    },
  );

  it('no usa la credencial del emisor para empresas reales', async () => {
    const { service, companiesRepository } = buildService({ findCompanyById: jest.fn().mockResolvedValue({ nextPymeToken: 'company-token' }) });
    await service.lookupNit('company-1', JarvisDocumentType.CC, '1016100663');
    expect(companiesRepository.findByNit).not.toHaveBeenCalled();
  });

  it('usa el token de la empresa aunque existan credenciales Jarvis con otro token', async () => {
    const lookupDocument = jest
      .fn()
      .mockResolvedValue({ found: true, document_number: '900123456' });
    const { service } = buildService({
      lookupDocument,
      findByCompanyAndProvider: jest.fn().mockResolvedValue({
        id: 'integration-1',
        credentials: { token_nextpyme: 'token-jarvis' },
      }),
      findCompanyById: jest
        .fn()
        .mockResolvedValue({ nextPymeToken: 'token-empresa' }),
    });

    await service.lookupNit('company-1', JarvisDocumentType.NIT, '900123456');

    expect(lookupDocument).toHaveBeenCalledWith(
      JarvisDocumentType.NIT,
      '900123456',
      'token-empresa',
    );
  });

  it('cae al token de la empresa cuando no hay integración Jarvis — modal de crear tercero de empresas SIIGO', async () => {
    const lookupDocument = jest
      .fn()
      .mockResolvedValue({ found: true, document_number: '900123456' });
    const { service } = buildService({
      lookupDocument,
      findByCompanyAndProvider: jest.fn().mockResolvedValue(null),
      findCompanyById: jest
        .fn()
        .mockResolvedValue({ nextPymeToken: 'token-empresa' }),
    });

    await service.lookupNit('company-1', JarvisDocumentType.NIT, '900123456');

    expect(lookupDocument).toHaveBeenCalledWith(
      JarvisDocumentType.NIT,
      '900123456',
      'token-empresa',
    );
  });

  it('no manda token si la empresa no tiene ninguno configurado — el cliente cae al token global', async () => {
    const lookupDocument = jest
      .fn()
      .mockResolvedValue({ found: false, document_number: '900123456' });
    const { service } = buildService({
      lookupDocument,
      findByCompanyAndProvider: jest.fn().mockResolvedValue(null),
      findCompanyById: jest.fn().mockResolvedValue({ nextPymeToken: null }),
    });

    await service.lookupNit('company-1', JarvisDocumentType.NIT, '900123456');

    expect(lookupDocument).toHaveBeenCalledWith(
      JarvisDocumentType.NIT,
      '900123456',
      undefined,
    );
  });
});

describe('JarvisTercerosService edit and delete', () => {
  const request = { document_type: JarvisDocumentType.CC, document_number: '1016100663', name: 'Nombre actualizado' };
  const target = () => ({ id: 'third-1', companyId: 'company-1', createdAt: new Date(), updatedAt: new Date(), email: 'old@example.com' });
  it('guarda y devuelve las copias normalizadas al crear un tercero', async () => {
    const { service, jarvisTercerosRepository } = buildService({ save: jest.fn(async entity => ({ ...entity, id: 'new', createdAt: new Date(), updatedAt: new Date() })) });
    const result = await service.create({ ...request, email: 'main@example.com', copy_emails: [' CC@example.com ', 'cc@example.com', 'MAIN@example.com'] }, 'company-1');
    expect(result.tercero.copy_emails).toEqual(['cc@example.com']);
    expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({ copyEmails: ['cc@example.com'] }));
  });
  it('conserva las copias omitidas al editar y permite borrarlas explícitamente', async () => {
    const { service } = buildService({ findByIdAndCompany: jest.fn().mockResolvedValue({ ...target(), copyEmails: ['cc@example.com'] }) });
    expect((await service.update('third-1', request, 'company-1')).tercero.copy_emails).toEqual(['cc@example.com']);
    expect((await service.update('third-1', { ...request, copy_emails: [] }, 'company-1')).tercero.copy_emails).toEqual([]);
  });
  it.each([['invalid'], Array.from({ length: 11 }, () => 'cc@example.com')])('rechaza copias inválidas antes de guardar: %j', async (...copy_emails) => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.create({ ...request, copy_emails }, 'company-1')).rejects.toThrow('hasta 10 correos válidos');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
  it('actualiza el tercero existente, conserva su identidad y permite vaciar contacto', async () => {
    const { service, jarvisTercerosRepository } = buildService({
      findByIdAndCompany: jest.fn().mockResolvedValue(target()),
      findByCompanyAndDocument: jest.fn().mockResolvedValue({ id: 'third-1' }),
    });
    const result = await service.update('third-1', request, 'company-1');
    expect(result.tercero).toMatchObject({ id: 'third-1', name: request.name, email: null });
    expect(jarvisTercerosRepository.create).not.toHaveBeenCalled();
    expect(jarvisTercerosRepository.findByIdAndCompany).toHaveBeenCalledWith('third-1', 'company-1');
  });
  it('no modifica un tercero ajeno o inexistente', async () => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.update('foreign', request, 'company-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
  it('rechaza un documento que ya tiene otro tercero', async () => {
    const { service, jarvisTercerosRepository } = buildService({
      findByIdAndCompany: jest.fn().mockResolvedValue(target()),
      findByCompanyAndDocument: jest.fn().mockResolvedValue({ id: 'other' }),
    });
    await expect(service.update('third-1', request, 'company-1')).rejects.toBeInstanceOf(ConflictException);
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
  it('elimina usando el id y la empresa activa', async () => {
    const { service, jarvisTercerosRepository } = buildService({
      deleteByIdAndCompany: jest.fn().mockResolvedValue({ affected: 1 }),
    });
    await expect(service.remove('third-1', 'company-1')).resolves.toEqual({ success: true });
    expect(jarvisTercerosRepository.deleteByIdAndCompany).toHaveBeenCalledWith('third-1', 'company-1');
  });
  it('no informa exito al eliminar un tercero ajeno o inexistente', async () => {
    const { service } = buildService({});
    await expect(service.remove('foreign', 'company-1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

it('creates an additional catalog identification type without substituting NIT',async()=>{
  const {service,nextPymeMasterCatalogService,jarvisTercerosRepository}=buildService({save:jest.fn(async entity=>({...entity,id:'new',createdAt:new Date(),updatedAt:new Date()}))});
  const resolve=jest.fn().mockResolvedValue(808);Object.assign(nextPymeMasterCatalogService,{resolveDocumentIdentificationId:resolve});
  const result=await service.create({document_type:'48',document_number:'12345678',name:'Persona'},'company-1');
  expect(nextPymeMasterCatalogService.resolveDocumentIdentification).toHaveBeenCalledWith('48','company-1',undefined);
  expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({documentType:'48'}));
  expect(result.tercero.document_type).toBe('48');
});
it('does not save an additional type rejected by the provider catalog',async()=>{
  const {service,nextPymeMasterCatalogService,jarvisTercerosRepository}=buildService({});
  Object.assign(nextPymeMasterCatalogService,{resolveDocumentIdentificationId:jest.fn().mockRejectedValue(new Error('Tipo ausente del catálogo'))});
  await expect(service.create({document_type:'999',document_number:'12345678',name:'Persona'},'company-1')).rejects.toThrow('catálogo');
  expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
});

it('stores and returns the selected NextPyme ID as the authoritative identity',async()=>{
  const {service,jarvisTercerosRepository}=buildService({save:jest.fn(async entity=>({...entity,id:'new',createdAt:new Date(),updatedAt:new Date()}))});
  const result=await service.create({document_type:'NIT',type_document_identification_id:808,document_number:'12345678',name:'Persona'},'company-1');
  expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({documentType:'48',typeDocumentIdentificationId:808}));
  expect(result.tercero).toMatchObject({document_type:'48',type_document_identification_id:808});
});
it('passes the numeric identification ID to the RUT lookup',async()=>{
  const {service,nextPymeRutService}=buildService({findCompanyById:jest.fn().mockResolvedValue({nextPymeToken: String(1234)})});
  await service.lookupNit('company-1','NIT','12345678',808);
  expect(nextPymeRutService.lookupDocument).toHaveBeenCalledWith('48','12345678',expect.any(String),808);
});

it('clears a foreign supplier DV on edit without requiring a successful autocomplete', async () => {
  const {service,jarvisTercerosRepository,nextPymeRutService}=buildService({
    findByIdAndCompany:jest.fn().mockResolvedValue({id:'foreign',documentType:'50',documentNumber:'76351287',checkDigit:'8'}),
  });
  const result=await service.update('foreign',{
    document_type:'50',type_document_identification_id:991,document_number:'76351287',name:'Proveedor extranjero',check_digit:'8',
  },'company-1');
  expect(result.tercero.check_digit).toBeNull();
  expect(jarvisTercerosRepository.save).toHaveBeenCalledWith(expect.objectContaining({checkDigit:null,typeDocumentIdentificationId:991}));
  expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
});

describe('residencia fiscal opcional del tercero', () => {
  const request = { document_type: JarvisDocumentType.CC, document_number: '1016100663', name: 'Proveedor' };
  it.each([true, false, null, undefined])('guarda y devuelve %s sin inferir por identificación', async is_non_resident => {
    const { service } = buildService({});
    const result = await service.create({ ...request, is_non_resident }, 'company-1');
    expect(result.tercero.is_non_resident).toBe(is_non_resident ?? null);
  });
  it('conserva la residencia al omitirla y permite borrarla explícitamente', async () => {
    const target = { id: 'third', documentType: 'CC', documentNumber: request.document_number, isNonResident: true };
    const { service } = buildService({ findByIdAndCompany: jest.fn().mockResolvedValue(target) });
    expect((await service.update('third', request, 'company-1')).tercero.is_non_resident).toBe(true);
    expect((await service.update('third', { ...request, is_non_resident: null }, 'company-1')).tercero.is_non_resident).toBeNull();
  });
  it('rechaza texto en lugar de booleano antes de guardar', async () => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.create({ ...request, is_non_resident: 'false' as never }, 'company-1')).rejects.toThrow('residencia fiscal');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
});

describe('DV opcional de cedula', () => {
  const request = { document_type: JarvisDocumentType.CC, document_number: '1016100663', name: 'Persona' };
  it.each(['8', '0'])('guarda el DV ingresado %s sin calcular ni consultar otro', async check_digit => {
    const { service, nextPymeRutService } = buildService({});
    expect((await service.create({ ...request, check_digit }, 'company-1')).tercero.check_digit).toBe(check_digit);
    expect(nextPymeRutService.lookupDocument).not.toHaveBeenCalled();
  });
  it('conserva el DV guardado si una edicion del mismo documento lo omite', async () => {
    const { service } = buildService({ findByIdAndCompany: jest.fn().mockResolvedValue({ id: 'third', documentType: 'CC', documentNumber: request.document_number, checkDigit: '8' }) });
    expect((await service.update('third', request, 'company-1')).tercero.check_digit).toBe('8');
  });
  it('rechaza un DV mal formado antes de guardar', async () => {
    const { service, jarvisTercerosRepository } = buildService({});
    await expect(service.create({ ...request, check_digit: '88' }, 'company-1')).rejects.toThrow('un solo número');
    expect(jarvisTercerosRepository.save).not.toHaveBeenCalled();
  });
});
