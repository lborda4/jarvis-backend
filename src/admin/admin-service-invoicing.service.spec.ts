import { Integration } from '../integration/entities/integration.entity';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Company } from '../company/entities/company.entity';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { Product } from '../products/entities/product.entity';
import { JarvisTercero } from '../integration/jarvis/entities/jarvis-tercero.entity';
import { BillingOrder } from '../billing/billing-order.entity';
import { AdminServiceInvoicingController } from './admin-service-invoicing.controller';
import { AdminGuard } from './guards/admin.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import {
  AdminServiceInvoicingService,
  serviceInvoiceDraftId,
  serviceProductLine,
} from './admin-service-invoicing.service';

function product() {
  return {
    id: 'product',
    companyId: 'issuer',
    sku: 'INICIAL',
    name: 'Plan Inicial',
    description: 'Activación y 50 documentos',
    priceIncludesIva: false,
    priceLists: [
      {
        id: 'price',
        enabled: true,
        position: 1,
        name: 'Principal',
        price: '139900',
      },
    ],
    taxes: [],
  } as unknown as Product;
}
function setup() {
  const buyer = {
    id: 'buyer',
    name: 'Cliente',
    nit: '900123456-1',
    personType: 'LEGAL_ENTITY',
    registrationEmail: 'cliente@example.com',
    responsible: { phone: '3001234567' },
    commercialActivity: [],
  } as unknown as Company;
  const sale = {
    id: 'sale',
    companyId: buyer.id,
    paidAt: new Date('2026-12-14T12:00:00Z'),
    activation: 'APPLIED',
    operationKey: 'initial',
    productName: 'Plan Inicial',
    productCode: 'INICIAL',
    priceCop: '139900',
  };
  const customer = {
    id: 'customer',
    companyId: 'issuer',
    documentType: 'NIT',
    documentNumber: '900123456',
    name: 'Cliente existente',
    branchCode: 0,
    email: 'original@example.com',
  };
  const companies = { findOneBy: jest.fn().mockResolvedValue(buyer) };
  const sales = {
    findOneBy: jest.fn().mockResolvedValue(sale),
    find: jest.fn().mockResolvedValue([sale]),
  };
  const products = { find: jest.fn().mockResolvedValue([product()]) };
  const customers = { find: jest.fn().mockResolvedValue([customer]) };
  const orders = { findOneBy: jest.fn() };
  let saved: Record<string, any> | undefined;
  let invoice: { id: string } | undefined;
  const query = jest.fn(async (sql: string, params: any[]) => {
    if (sql.includes('JOIN user_companies'))
      return [{ id: 'issuer', name: 'JARVIS COLOMBIA', nit: '902086460-6' }];
    if (sql.includes('FROM jarvis_sales_invoices'))
      return invoice ? [invoice] : [];
    if (sql.startsWith('SELECT id FROM jarvis_invoice_drafts'))
      return saved ? [{ id: params[1] }] : [];
    if (sql.startsWith('INSERT INTO jarvis_invoice_drafts')) {
      saved ??= JSON.parse(params[2]);
      return [];
    }
    throw new Error('Unexpected query: ' + sql);
  });
  const db = {
    query,
    getRepository: jest.fn((entity) => {
      if (entity === Integration)
        return {
          findOneBy: jest
            .fn()
            .mockResolvedValue({
              credentials: { tax_regime: '49', tax_responsibility: 'O-13' },
            }),
        };
      if (entity === Company) return companies;
      if (entity === AdvisorSale) return sales;
      if (entity === Product) return products;
      if (entity === JarvisTercero) return customers;
      if (entity === BillingOrder) return orders;
      throw new Error('Unexpected repository');
    }),
  };
  const terceros = { create: jest.fn() },
    numbering = { reserve: jest.fn() };
  const methods = {
    list: jest.fn().mockResolvedValue({
      items: [
        { id: 'bank', name: 'Transferencia bancaria', negotiation: 'CASH' },
      ],
    }),
  };
  const service = new AdminServiceInvoicingService(
    db as never,
    terceros as never,
    numbering as never,
    methods as never,
  );
  const request = {
    selections: [{ productId: 'product', priceId: 'price' }],
    recipientEmail: 'envio@example.com',
    paymentMethodId: 'bank',
  } as any;
  return {
    service,
    query,
    products,
    customers,
    sales,
    orders,
    buyer,
    customer,
    request,
    terceros,
    numbering,
    saved: () => saved,
    markIssued: () => {
      invoice = { id: 'issued' };
    },
  };
}
it('reserva un único borrador por pago y conserva las ediciones y el correo del tercero', async () => {
  const s = setup();
  const result = await s.service.prepare(
    'admin',
    'buyer',
    'sale',
    'sale',
    s.request,
  );
  expect(result.document.issued).toBe(false);
  expect(s.saved()).toMatchObject({
    recipientEmail: 'envio@example.com',
    selectedCustomer: { id: 'customer' },
    documentTotal: 139900,
    lines: [
      {
        code: 'INICIAL',
        description: 'Activación y 50 documentos',
        quantity: '1',
        unitValue: '139900',
      },
    ],
  });
  expect(s.customer.email).toBe('original@example.com');
  s.saved()!.notes = 'Edición manual';
  expect(
    await s.service.prepare('admin', 'buyer', 'sale', 'sale', {
      ...s.request,
      recipientEmail: 'otro@example.com',
    }),
  ).toEqual(result);
  expect(s.saved()!.notes).toBe('Edición manual');
  expect(s.saved()!.recipientEmail).toBe('envio@example.com');
  expect(
    s.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT')),
  ).toHaveLength(1);
  expect(s.terceros.create).not.toHaveBeenCalled();
  expect(s.query.mock.calls[0][1]).toEqual(['admin']);
});
it('reabre la factura emitida sin crear otro borrador ni consumir numeración', async () => {
  const s = setup();
  s.markIssued();
  expect(
    (await s.service.prepare('admin', 'buyer', 'sale', 'sale', s.request))
      .document,
  ).toEqual({ id: 'issued', issued: true });
  expect(s.products.find).not.toHaveBeenCalled();
  expect(s.numbering.reserve).not.toHaveBeenCalled();
});
it('rechaza ventas sin pago o activación y administradores sin vínculo con el emisor', async () => {
  const s = setup();
  s.sales.findOneBy.mockResolvedValueOnce({ paidAt: null } as any);
  await expect(
    s.service.prepare('admin', 'buyer', 'sale', 'sale', s.request),
  ).rejects.toBeInstanceOf(ConflictException);
  s.query.mockResolvedValueOnce([]);
  await expect(
    s.service.prepare('admin', 'buyer', 'sale', 'sale', s.request),
  ).rejects.toBeInstanceOf(ForbiddenException);
});
it('valida correo, producto de la empresa y precio habilitado antes de guardar', async () => {
  const s = setup();
  await expect(
    s.service.prepare('admin', 'buyer', 'sale', 'sale', {
      ...s.request,
      recipientEmail: 'no-email',
    }),
  ).rejects.toThrow('correo');
  await expect(
    s.service.prepare('admin', 'buyer', 'sale', 'sale', {
      ...s.request,
      selections: [{ productId: 'foreign', priceId: 'price' }],
    }),
  ).rejects.toThrow('catálogo');
  await expect(
    s.service.prepare('admin', 'buyer', 'sale', 'sale', {
      ...s.request,
      selections: [{ productId: 'product', priceId: 'disabled' }],
    }),
  ).rejects.toThrow('precio vigente');
  expect(s.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(
    false,
  );
});
it('crea el tercero con los datos del cliente y conserva el correo alternativo solo en el borrador', async () => {
  const s = setup();
  s.customers.find.mockResolvedValueOnce([]);
  await s.service.prepare('admin', 'buyer', 'sale', 'sale', {
    ...s.request,
    documentType: 'NIT',
    address: 'Calle 10',
    municipalityId: 149,
  });
  expect(s.terceros.create).toHaveBeenCalledWith(
    expect.objectContaining({
      document_number: '900123456',
      name: 'Cliente',
      email: 'cliente@example.com',
      address: 'Calle 10',
    }),
    'issuer',
  );
});
it('unifica el historial y la tarjeta de la misma venta en un solo borrador', async () => {
  const s = setup();
  s.buyer.commercialActivity = [
    {
      id: 'activity',
      kind: 'PAYMENT',
      createdAt: '2026-12-14T12:00:00Z',
      planName: 'Plan Inicial',
      amountCop: 139900,
    },
  ];
  const activity = await s.service.prepare(
    'admin',
    'buyer',
    'activity',
    'activity',
    s.request,
  );
  expect(
    await s.service.prepare('admin', 'buyer', 'sale', 'sale', s.request),
  ).toEqual(activity);
});
it('unifica las ventas de una transferencia confirmada con su pedido completo', async () => {
  const s = setup();
  s.sales.findOneBy.mockResolvedValueOnce({
    ...(await s.sales.findOneBy()),
    operationKey: 'billing-order-id',
  });
  s.orders.findOneBy.mockResolvedValue({
    paidAt: new Date(),
    status: 'COMPLETED',
    items: [{ name: 'Plan Inicial', code: 'INICIAL', amountCents: 13990000 }],
  });
  const sale = await s.service.prepare(
    'admin',
    'buyer',
    'sale',
    'sale',
    s.request,
  );
  expect(
    await s.service.prepare('admin', 'buyer', 'order', 'order-id', s.request),
  ).toEqual(sale);
});
it('obtiene base e IVA desde el producto y no inventa precios ni omite impuestos especiales', () => {
  const p = product();
  p.priceIncludesIva = true;
  p.priceLists[0].price = '119000';
  p.taxes = [{ id: 'iva', isActive: true, taxType: 'IVA', rate: '19' }] as any;
  expect(serviceProductLine(p, 'price')).toMatchObject({
    total: 119000,
    line: { unitValue: '100000', taxChargeId: 'saved:iva', taxPercent: '19' },
  });
  p.taxes.push({
    id: 'special',
    isActive: true,
    taxType: 'Imconsumo',
    rate: '8',
  } as any);
  expect(() => serviceProductLine(p, 'price')).toThrow('impuestos especiales');
});
it('el identificador es estable por pago y las rutas exigen AdminGuard', () => {
  expect(serviceInvoiceDraftId('buyer:sale:1')).toBe(
    serviceInvoiceDraftId('buyer:sale:1'),
  );
  expect(serviceInvoiceDraftId('buyer:sale:1')).not.toBe(
    serviceInvoiceDraftId('buyer:sale:2'),
  );
  expect(
    Reflect.getMetadata(GUARDS_METADATA, AdminServiceInvoicingController),
  ).toContain(AdminGuard);
});
