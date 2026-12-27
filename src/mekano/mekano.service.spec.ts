import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { MekanoService } from './mekano.service';
import { DEFAULT_MEKANO_SETTINGS } from './mekano.types';

const company = '11111111-1111-4111-8111-111111111111';
const docId = '22222222-2222-4222-8222-222222222222';
const actor = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
function harness() {
  const query = jest.fn().mockResolvedValue([]);
  const db = {
    query,
    manager: { query },
    transaction: jest.fn(async (work) => work({ query })),
  };
  const service = new MekanoService(db as unknown as DataSource);
  return { query, db, service };
}
const validAccess = {
  nit: '900123456',
  active: true,
  product_active: true,
  expires_at: '2099-01-01',
};
const settings = () => ({
  ...structuredClone(DEFAULT_MEKANO_SETTINGS),
  configured: true,
  taxReferences: { NONE: 'PROD_0' },
});
const source = () => ({
  id: docId,
  detail: {
    documentKind: 'INVOICE',
    invoiceNumber: 'FV01',
    cufe: 'a'.repeat(96),
    issueDate: '2026-12-25',
    dueDate: null,
    currency: 'COP',
    issuer: { documentNumber: '890903939', name: 'Proveedor' },
    buyer: { documentNumber: '900123456' },
    items: [
      {
        description: 'Producto',
        quantity: 1,
        total: 100,
        unitValue: 100,
        taxes: [],
        ivaAmount: null,
        ivaPercentage: null,
      },
    ],
    taxes: [],
    subtotal: 100,
    total: 100,
    withholdings: [],
    discount: 0,
    surcharge: 0,
  },
});
function exportQueries(query: jest.Mock, extra?: (sql: string) => unknown) {
  query.mockImplementation(async (sql: string) => {
    const additional = extra?.(sql);
    if (additional !== undefined) return additional;
    if (sql.includes('JOIN mekano_company_access')) return [validAccess];
    if (sql.startsWith('SELECT id,detail')) return [source()];
    if (sql.startsWith('SELECT settings'))
      return [{ settings: settings(), next_number: 100 }];
    if (sql.startsWith('SELECT code,name,reference')) return [];
    if (sql.startsWith('SELECT party_nit'))
      return [
        {
          party_nit: '890903939',
          party_name: 'Proveedor',
          classification: 'MERCHANDISE',
          account_code: null,
        },
      ];
    return [];
  });
}

describe('Plantilla Mekano: acceso y aislamiento', () => {
  it('el producto cuesta 105000 COP y se informa como adicional de Jarvis', async () => {
    const { service, query } = harness();
    query.mockResolvedValueOnce([
      {
        code: 'MEKANO_TEMPLATE',
        name: 'Plantilla Mekano',
        priceCop: '105000.00',
        billingMode: 'ANNUAL',
        active: true,
      },
    ]);
    expect(await service.catalog()).toMatchObject({
      priceCop: 105000,
      billingMode: 'ANNUAL',
      provider: 'JARVIS',
    });
  });
  it('no habilita el producto por tener otro plan ni por no tener activación', async () => {
    const { service, query } = harness();
    query
      .mockResolvedValueOnce([
        { code: 'MEKANO_TEMPLATE', priceCop: '105000', active: true },
      ])
      .mockResolvedValueOnce([]);
    expect(await service.status(company)).toMatchObject({
      enabled: false,
      canRead: false,
    });
    await expect(service.state(company)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('una activación vencida no permite guardar cuentas', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.includes('JOIN mekano_company_access')
        ? [{ ...validAccess, expires_at: '2000-01-01' }]
        : [],
    );
    await expect(
      service.saveAccount(company, {
        code: '5195',
        name: 'Gasto',
        reference: 'G_5195',
        active: true,
      }),
    ).rejects.toThrow('vencida');
    expect(
      query.mock.calls.some(([sql]) =>
        sql.startsWith('INSERT INTO mekano_accounts'),
      ),
    ).toBe(false);
  });
  it('las cuentas se guardan bajo la empresa autenticada', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.includes('JOIN mekano_company_access') ? [validAccess] : [],
    );
    await service.saveAccount(company, {
      code: '5195',
      name: 'Gasto',
      reference: 'G_5195',
      active: true,
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO mekano_accounts'),
      [company, '5195', 'Gasto', 'G_5195', true],
    );
  });
  it('una regla de gasto no puede apuntar a una cuenta de otra empresa', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.includes('JOIN mekano_company_access') ? [validAccess] : [],
    );
    await expect(
      service.saveParty(company, {
        partyNit: '890903939',
        partyName: 'Proveedor',
        classification: 'EXPENSE',
        accountCode: '5195',
      }),
    ).rejects.toThrow('cuenta activa de esta empresa');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining(
        'FROM mekano_accounts WHERE company_id=$1 AND code=$2',
      ),
      [company, '5195'],
    );
  });
  it('no consulta ni exporta IDs que no pertenecen a esta empresa', async () => {
    const { service, query } = harness();
    await expect(
      service.preview(company, { ids: [docId] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE company_id=$1 AND id=ANY($2::uuid[])'),
      [company, [docId]],
    );
  });
  it('una corrección individual verifica la propiedad del documento antes de escribir', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.includes('JOIN mekano_company_access') ? [validAccess] : [],
    );
    await expect(
      service.saveOverride(company, docId, { classification: 'MERCHANDISE' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      query.mock.calls.some(([sql]) =>
        sql.startsWith('INSERT INTO mekano_document_overrides'),
      ),
    ).toBe(false);
  });
  it('rechaza selecciones vacías, repetidas o fuera del límite', async () => {
    const { service } = harness();
    await expect(service.preview(company, { ids: [] })).rejects.toThrow(
      'Selecciona entre',
    );
    await expect(
      service.preview(company, { ids: [docId, docId] }),
    ).rejects.toThrow('repetidos');
    await expect(
      service.preview(company, { ids: Array(1001).fill(docId) }),
    ).rejects.toThrow('Selecciona entre');
  });
});

describe('Plantilla Mekano: generación y numeración', () => {
  it('un pendiente bloquea el lote completo sin reservar números', async () => {
    const { service, query } = harness();
    exportQueries(query, (sql) =>
      sql.startsWith('SELECT party_nit') ? [] : undefined,
    );
    await expect(
      service.export(company, actor, { ids: [docId] }),
    ).rejects.toThrow('pendientes');
    expect(
      query.mock.calls.some(([sql]) =>
        sql.startsWith('INSERT INTO mekano_document_numbers'),
      ),
    ).toBe(false);
  });
  it('exporta sin consultar NextPyme ni actualizar planes o cuotas', async () => {
    const { service, query } = harness();
    exportQueries(query);
    const file = await service.export(company, actor, { ids: [docId] });
    expect(file.getHeaders().type).toContain('spreadsheetml');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO mekano_document_numbers'),
      [company, docId, 'FC1', '_', 100],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE mekano_settings'),
      [company, 101],
    );
    expect(
      query.mock.calls.some(([sql]) =>
        /UPDATE (plans|integrations|purchase_download_accounts|purchase_download_documents)/.test(
          sql,
        ),
      ),
    ).toBe(false);
  });
  it('una reexportación reutiliza los números y no consume otro consecutivo', async () => {
    const { service, query } = harness();
    exportQueries(query, (sql) =>
      sql.startsWith('SELECT document_id,document_type')
        ? [
            {
              document_id: docId,
              document_type: 'FC1',
              prefix: '_',
              number: '99',
            },
          ]
        : undefined,
    );
    await service.export(company, actor, { ids: [docId] });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.startsWith('INSERT INTO mekano_document_numbers'),
      ),
    ).toBe(false);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE mekano_settings'),
      [company, 100],
    );
  });
  it('no permite cambiar inadvertidamente el tipo de un comprobante ya numerado', async () => {
    const { service, query } = harness();
    exportQueries(query, (sql) =>
      sql.startsWith('SELECT document_id,document_type')
        ? [
            {
              document_id: docId,
              document_type: 'GF1',
              prefix: '_',
              number: '99',
            },
          ]
        : undefined,
    );
    await expect(
      service.export(company, actor, { ids: [docId] }),
    ).rejects.toThrow('reservados');
  });
  it('no permite retroceder el consecutivo después de exportar', async () => {
    const { service, query } = harness();
    exportQueries(query, (sql) =>
      sql.startsWith('SELECT max(number)') ? [{ last: 100 }] : undefined,
    );
    await expect(
      service.saveSettings(company, { settings: settings(), nextNumber: 100 }),
    ).rejects.toThrow('superar');
  });
});

describe('Plantilla Mekano: activación anual', () => {
  it('activa un año por empresa sin modificar su suscripción actual', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.startsWith('SELECT id FROM companies')
        ? [{ id: company }]
        : sql.startsWith('SELECT price_cop')
          ? [{ price_cop: '105000', active: true }]
          : [],
    );
    const now = Date.now();
    const result = await service.activate(company, actor, {
      active: true,
      requestId,
    });
    expect(result.priceCop).toBe(105000);
    expect(result.expiresAt!.getTime() - now).toBeGreaterThan(364 * 86400000);
    expect(
      query.mock.calls.some(([sql]) =>
        /UPDATE (integrations|plans|companies)/.test(sql),
      ),
    ).toBe(false);
  });
  it('la renovación suma un año desde el vencimiento vigente', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.startsWith('SELECT id FROM companies')
        ? [{ id: company }]
        : sql.startsWith('SELECT price_cop')
          ? [{ price_cop: '105000', active: true }]
          : sql.startsWith('SELECT active,expires_at')
            ? [{ active: true, expires_at: '2099-06-20T10:00:00.000Z' }]
            : [],
    );
    const result = await service.activate(company, actor, {
      active: true,
      renew: true,
      requestId,
    });
    expect(result.expiresAt!.toISOString()).toBe('2100-06-20T10:00:00.000Z');
  });
  it('reintentar la misma renovación no agrega otro año ni otro evento', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) =>
      sql.startsWith('SELECT id FROM companies')
        ? [{ id: company }]
        : sql.startsWith('SELECT action,price_cop')
          ? [{ action: 'RENEW', price_cop: '105000', expires_at: '2099-06-20' }]
          : [],
    );
    expect(
      await service.activate(company, actor, {
        active: true,
        renew: true,
        requestId,
      }),
    ).toMatchObject({ active: true, expiresAt: '2099-06-20' });
    expect(query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(
      false,
    );
  });
});

describe('Mekano como plan independiente o adicional', () => {
  it.each([false, true])('informa si tiene un plan principal: %s', async hasPrimary => {
    const { service, query } = harness();
    query.mockResolvedValueOnce([{ code: 'MEKANO_TEMPLATE', active: true, priceCop: 105000 }])
      .mockResolvedValueOnce([{ active: true, expires_at: '2099-01-01' }])
      .mockResolvedValueOnce([{ has_primary_plan: hasPrimary }]);
    expect(await service.status(company)).toMatchObject({ enabled: true, standalone: !hasPrimary });
  });
  it('añadir Mekano conserva la vigencia de cualquier plan existente y solo escribe el adicional', async () => {
    const { service, query } = harness();
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT id FROM companies')) return [{ id: company }];
      if (sql.startsWith('SELECT price_cop,active')) return [{ price_cop: 105000, active: true }];
      if (sql.startsWith('SELECT active,expires_at FROM mekano_company_access')) return [{ active: false, expires_at: '2099-01-01' }];
      return [];
    });
    const result = await service.activate(company, actor, { active: true, renew: false, requestId });
    expect(result.expiresAt?.toISOString().slice(0, 10)).toBe('2099-01-01');
    const writes = query.mock.calls.map(([sql]) => sql as string).filter(sql => /^(INSERT|UPDATE|DELETE)/.test(sql));
    expect(writes).toHaveLength(2);
    expect(writes.every(sql => sql.startsWith('INSERT INTO mekano_'))).toBe(true);
    expect(query.mock.calls.some(([sql]) => /UPDATE (companies|integrations|plans|purchase_download_accounts)/.test(sql))).toBe(false);
  });
});
