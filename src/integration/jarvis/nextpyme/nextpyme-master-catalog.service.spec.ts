import { NextPymeMasterCatalogService } from './nextpyme-master-catalog.service';

describe('NextPyme company catalogs', () => {
  it('consulta type_regimes y solo devuelve los códigos 48/49 con los IDs reales del catálogo', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockResolvedValue([{ id: 81, code: '48', name: 'Responsable de IVA' }, { id: 82, code: '49', name: 'No responsable de IVA' }, { id: 3, code: 'common', name: 'Otro' }] as never);
    expect((await service.getTypeRegimes('a')).map(row => row.code)).toEqual(['48', '49']);
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_regimes', 'token-a');
    expect(await service.resolveRegimeId('49', 'a')).toBe(82);
    expect(await service.resolveRegimeId('48', 'a')).toBe(81);
    await expect(service.resolveRegimeId('149', 'a')).rejects.toThrow('código de régimen');
  });
  it('acepta el nombre anterior de la tabla cuando NextPyme no soporta el plural', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockImplementation(async table => {
      if (table === 'type_regimes') throw new Error('Tabla no disponible');
      return [{ id: 82, code: '49', name: 'No responsable de IVA' }] as never;
    });
    expect(await service.resolveRegimeId('49', 'a')).toBe(82);
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_regime', 'token-a');
  });
  it('resuelve responsabilidad por su código y rechaza códigos ajenos sin usar un ID por defecto', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockResolvedValue([{ id: 707, code: 'O-13', name: 'Gran contribuyente' }, { id: 917, code: 'R-99-PN', name: 'No responsable' }] as never);
    expect(await service.resolveLiabilityId('O-13', 'a')).toBe(707);
    await expect(service.resolveLiabilityId('O-999', 'a')).rejects.toThrow('responsabilidad tributaria');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_liabilities', 'token-a');
  });
  it('consulta deducciones de ley por empresa y excluye tipos eliminados o inactivos', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockResolvedValue([{ id: 31, name: 'Salud', code: '3' }, { id: 32, name: 'Inactivo', state: false }, { id: 33, name: 'Eliminado', deleted_at: '2026-01-01' }]);
    expect(await service.getPayrollLawDeductions('a')).toEqual([{ id: 31, name: 'Salud', code: '3' }]);
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_law_deductions', 'token-a');
    await service.getPayrollLawDeductions('b');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_law_deductions', 'token-b');
    client.fetchMasterTable.mockResolvedValue([]);
    await expect(service.getPayrollLawDeductions('empty')).rejects.toThrow('deducción de ley');
    client.fetchMasterTable.mockResolvedValue([{ id: 9, name: 'Fondo' }]);
    expect(await service.getPayrollLawDeductions('empty')).toEqual([{ id: 9, name: 'Fondo' }]);
  });
  it('consulta type_disabilities con el token de cada empresa y permite reintentar si está vacío', async () => {
    const { service, client } = setup();
    expect(await service.getPayrollDisabilityTypes('a')).toEqual([{ id: 1, name: 'token-a' }]);
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_disabilities', 'token-a');
    await service.getPayrollDisabilityTypes('b');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_disabilities', 'token-b');
    client.fetchMasterTable.mockResolvedValue([]);
    await expect(service.getPayrollDisabilityTypes('empty')).rejects.toThrow('tipos de incapacidad');
    client.fetchMasterTable.mockResolvedValue([{ id: 3, name: 'Profesional', code: '03' }]);
    expect(await service.getPayrollDisabilityTypes('empty')).toEqual([{ id: 3, name: 'Profesional', code: '03' }]);
  });
  it('carga recargos con el token de la empresa y rechaza una tabla vacía', async () => {
    const { service, client } = setup();
    await service.getPayrollOvertimeSurcharges('a');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_overtime_surcharges', 'token-a');
    client.fetchMasterTable.mockResolvedValueOnce([]);
    await expect(service.getPayrollOvertimeSurcharges('b')).rejects.toThrow('recargos');
  });
  it('consulta únicamente payroll_type_document_identifications si NextPyme devuelve vacío', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockImplementation(async (table: string, token: string) => table === 'payroll_type_document_identifications' ? [] : [{ id: 3, name: token }]);
    await expect(service.getPayrollWorkerCatalogs('a')).rejects.toThrow('tipos de documento');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('payroll_type_document_identifications', 'token-a');
    expect(client.fetchMasterTable).not.toHaveBeenCalledWith('payroll_type_document_identification', expect.anything());
    expect(client.fetchMasterTable).not.toHaveBeenCalledWith('type_document_identifications', expect.anything());
  });
  it('propaga el error de la tabla exacta sin consultar variantes', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockImplementation(async (table: string, token: string) => {
      if (table === 'payroll_type_document_identifications') throw new Error('Tabla no disponible');
      return [{ id: 3, name: token }];
    });
    await expect(service.getPayrollWorkerCatalogs('a')).rejects.toThrow('Tabla no disponible');
    expect(client.fetchMasterTable).not.toHaveBeenCalledWith('payroll_type_document_identification', expect.anything());
  });
  it('no acepta ni conserva en caché catálogos de documentos vacíos y permite reintentar', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockImplementation(async (table: string, token: string) => table.startsWith('payroll_type_document_identifications') ? [] : [{ id: 1, name: token }]);
    await expect(service.getPayrollWorkerCatalogs('a')).rejects.toThrow('tipos de documento');
    client.fetchMasterTable.mockImplementation(async (_table: string, token: string) => [{ id: 3, name: token }]);
    expect((await service.getPayrollWorkerCatalogs('a')).identifications).toEqual([{ id: 3, name: 'token-a' }]);
  });
  it('consulta la tabla específica de documentos de nómina con el token de cada empresa', async () => {
    const { service, client } = setup();
    const result = await service.getPayrollWorkerCatalogs('payroll-company');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('payroll_type_document_identifications', 'token-payroll-company');
    expect(client.fetchMasterTable).not.toHaveBeenCalledWith('type_document_identifications', expect.anything());
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_contracts', 'token-payroll-company');
    expect(result.identifications).toEqual([{ id: 1, name: 'token-payroll-company' }]);
    await service.getPayrollWorkerCatalogs('another-company');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('payroll_type_document_identifications', 'token-another-company');
    await expect(service.getPayrollWorkerCatalogs('missing')).rejects.toThrow('token de NextPyme');
  });
  it.each(['non_vat_responsible', 'No responsable de IVA', '49'])('resuelve %s como no responsable sin confundirlo con el responsable', async value => {
    const { service, client } = setup();
    client.fetchMasterTable.mockResolvedValue([{ id: 1, code: '48', name: 'Responsable de IVA' }, { id: 2, code: '49', name: 'No responsable de IVA' }] as never);
    expect(await service.resolveRegimeId(value, 'a')).toBe(2);
    expect(await service.resolveRegimeId('vat_responsible', 'a')).toBe(1);
  });

  it('no convierte un régimen no responsable en responsable si falta el registro del catálogo', async () => {
    const { service, client } = setup();
    client.fetchMasterTable.mockResolvedValue([{ id: 1, code: '48', name: 'Responsable de IVA' }] as never);
    await expect(service.resolveRegimeId('non_vat_responsible', 'a')).rejects.toThrow('no responsable de IVA');
  });
  it('in local/QA only requires the company token, even without IDSoftware', async () => {
    const { service, client, integrations } = setup();
    client.usesTestResolutionEndpoint.mockReturnValue(true);
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenCalledWith('', 'token-a');
    expect(integrations.findByCompanyAndProvider).not.toHaveBeenCalled();
  });
  it.each([
    ['credit', 'credit_note_discrepancy_responses'],
    ['debit', 'debit_note_discrepancy_responses'],
  ] as const)('consulta motivos %s en su tabla maestra con el token de la empresa', async (kind, table) => {
    const { service, client } = setup();
    await service.getNoteDiscrepancyResponses(kind, 'notes-company');
    expect(client.fetchMasterTable).toHaveBeenCalledWith(table, 'token-notes-company');
  });
  it('loads all identification types by company and resolves code to actual provider ID', async () => {
    const {service,client}=setup();
    client.fetchMasterTable.mockResolvedValue([{id:606,code:'31',name:'NIT'},{id:303,code:'13',name:'CC'},{id:808,code:'48',name:'PPT'}]);
    expect((await service.getDocumentIdentifications('a')).length).toBe(3);
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_document_identifications','token-a');
    expect(await service.resolveDocumentIdentificationId('NIT','a')).toBe(606);
    expect(await service.resolveDocumentIdentificationId('31','a')).toBe(606);
    expect(await service.resolveDocumentIdentificationId('48','a')).toBe(808);
    await expect(service.resolveDocumentIdentificationId('808','a')).rejects.toThrow('tipo de documento');
    await service.getDocumentIdentifications('b');
    expect(client.fetchMasterTable).toHaveBeenCalledWith('type_document_identifications','token-b');
  });
  it('validates the selected ID and derives its display code without using the submitted text as identity',async()=>{
    const {service,client}=setup();client.fetchMasterTable.mockResolvedValue([{id:606,code:'31',name:'NIT'},{id:808,code:'48',name:'PPT'}]);
    expect(await service.resolveDocumentIdentification('NIT','a',808)).toMatchObject({id:808,value:'48'});
    await expect(service.resolveDocumentIdentification('NIT','a',31)).rejects.toThrow('identificador');
    await expect(service.resolveDocumentIdentification('NIT','a',0)).rejects.toThrow('identificador');
  });
  function setup() {
    const companies = {
      findById: jest.fn(async (id: string) => ({
        nextPymeToken: id === 'missing' ? null : ` token-${id} `,
      })),
    };
    const integrations = {
      findByCompanyAndProvider: jest.fn(async (id: string) =>
        id === 'missing'
          ? null
          : { credentials: { id_software: ` software-${id} ` } },
      ),
    };
    const client = {
      usesTestResolutionEndpoint: jest.fn().mockReturnValue(false),
      listResolutions: jest.fn(async (idSoftware: string, token: string) => [
        { prefix: token, resolution: idSoftware },
      ]),
      fetchMasterTable: jest.fn(async (_table, token: string) => [
        { id: 1, name: token },
      ]),
    };
    const service = new NextPymeMasterCatalogService(
      client as any,
      companies as any,
      integrations as any,
    );
    return { service, client, integrations, companies };
  }

  it('reutiliza resoluciones por 24 horas y agrupa consultas simultáneas de una empresa', async () => {
    const { service, client } = setup();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const results = await Promise.all([service.listResolutions('a'), service.listResolutions('a'), service.listResolutions('a')]);
      expect(results[0]).toEqual(results[2]);
      await service.listResolutions('a');
      expect(client.listResolutions).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1000 + 24 * 60 * 60 * 1000 - 1);
      await service.listResolutions('a');
      expect(client.listResolutions).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1000 + 24 * 60 * 60 * 1000);
      await service.listResolutions('a');
      expect(client.listResolutions).toHaveBeenCalledTimes(2);
    } finally { now.mockRestore(); }
  });

  it('invalida una sola empresa y permite una consulta explícita actualizada', async () => {
    const { service, client } = setup();
    await service.listResolutions('a');
    await service.listResolutions('b');
    service.invalidateResolutionsCache('a');
    await service.listResolutions('b');
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenCalledTimes(3);
    await service.listResolutions('a', { force: true });
    expect(client.listResolutions).toHaveBeenCalledTimes(4);
  });

  it('no reutiliza resoluciones si cambian el token, IDSoftware o ambiente ni si se revoca el token', async () => {
    const { service, client, companies, integrations } = setup();
    await service.listResolutions('a');
    companies.findById.mockResolvedValue({ nextPymeToken: 'rotated-token' });
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenLastCalledWith('software-a', 'rotated-token');
    integrations.findByCompanyAndProvider.mockResolvedValue({ credentials: { id_software: 'new-software' } });
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenLastCalledWith('new-software', 'rotated-token');
    client.usesTestResolutionEndpoint.mockReturnValue(true);
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenLastCalledWith('', 'rotated-token');
    companies.findById.mockResolvedValue({ nextPymeToken: null });
    await expect(service.listResolutions('a')).rejects.toThrow('token de NextPyme');
    expect(client.listResolutions).toHaveBeenCalledTimes(4);
  });

  it('no guarda fallos en caché y permite reintentar', async () => {
    const { service, client } = setup();
    client.listResolutions.mockRejectedValueOnce(new Error('offline'));
    await expect(service.listResolutions('a')).rejects.toThrow('offline');
    await service.listResolutions('a');
    await service.listResolutions('a');
    expect(client.listResolutions).toHaveBeenCalledTimes(2);
  });

  it('una respuesta anterior a una invalidación no sobrescribe las nuevas resoluciones', async () => {
    const { service, client } = setup();
    let resolveOld!: (value: any[]) => void;
    const pending = new Promise<any[]>(resolve => { resolveOld = resolve; });
    client.listResolutions.mockReturnValueOnce(pending);
    const old = service.listResolutions('a');
    // Wait until credential validation has completed and the request is in flight.
    await new Promise(resolve => setImmediate(resolve));
    service.invalidateResolutionsCache('a');
    const current = await service.listResolutions('a');
    resolveOld([{ prefix: 'old', resolution: 'old' }]);
    await old;
    expect(await service.listResolutions('a')).toEqual(current);
    expect(client.listResolutions).toHaveBeenCalledTimes(2);
  });

  it('consults production resolutions with each company IDSoftware', async () => {
    const { service, client } = setup();
    const [a, b] = await Promise.all([
      service.listResolutions('a'),
      service.listResolutions('b'),
    ]);
    expect(a[0].resolution).toBe('software-a');
    expect(b[0].resolution).toBe('software-b');
    expect(client.listResolutions.mock.calls).toEqual([
      ['software-a', 'token-a'],
      ['software-b', 'token-b'],
    ]);
  });

  it('does not use a resolution technical key as IDSoftware', async () => {
    const { service, client, integrations } = setup();
    integrations.findByCompanyAndProvider.mockImplementation(
      async (_id: string, provider: string) =>
        provider === 'JARVIS'
          ? { credentials: { technical_key: ' fc8eac-clave ' } }
          : null,
    );

    await expect(service.listResolutions('a')).rejects.toThrow('IDSoftware');
    expect(client.listResolutions).not.toHaveBeenCalled();
  });

  it('rejects missing technical key even with a token', async () => {
    const { service, integrations } = setup();
    integrations.findByCompanyAndProvider.mockResolvedValue({
      credentials: {},
    });
    await expect(service.listResolutions('a')).rejects.toThrow(
      'IDSoftware',
    );
  });

  it('isolates cached and concurrent catalogs and rejects missing company tokens even with a warm cache', async () => {
    const { service, client } = setup();
    const [a, b] = await Promise.all([
      service.getTaxes('a'),
      service.getTaxes('b'),
    ]);
    expect(a[0].name).toBe('token-a');
    expect(b[0].name).toBe('token-b');
    await service.getTaxes('a');
    await expect(service.getTaxes('missing')).rejects.toThrow(
      'token de NextPyme',
    );
    expect(client.fetchMasterTable).toHaveBeenCalledTimes(2);
  });
});
