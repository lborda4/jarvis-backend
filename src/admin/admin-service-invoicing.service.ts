import { normalizeJarvisCredentials } from '../integration/jarvis/helpers/jarvis-credentials.helper';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Company } from '../company/entities/company.entity';
import { AdvisorSale } from '../advisor/advisor-sale.entity';
import { Product } from '../products/entities/product.entity';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { JarvisTercero } from '../integration/jarvis/entities/jarvis-tercero.entity';
import { JarvisTercerosService } from '../integration/jarvis/jarvis-terceros.service';
import { JarvisDraftNumberingService } from '../integration/jarvis/jarvis-draft-numbering.service';
import { JarvisPaymentMethodsService } from '../integration/jarvis/jarvis-payment-methods.service';
import { JarvisResolutionKind } from '../integration/jarvis/enums/jarvis-resolution-kind.enum';
import { JarvisDocumentType } from '../integration/jarvis/enums/jarvis-document-type.enum';
import { JarvisEntityType } from '../integration/jarvis/enums/jarvis-entity-type.enum';
import { BillingOrder } from '../billing/billing-order.entity';

export type PaymentSource = 'sale' | 'activity' | 'order';
export class PrepareServiceInvoiceDto {
  selections: { productId: string; priceId: string }[];
  recipientEmail: string;
  documentType: JarvisDocumentType;
  address: string;
  municipalityId: number;
  paymentMethodId: string;
}
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function serviceInvoiceDraftId(key: string) {
  const value = createHash('sha256')
    .update('jarvis-service-invoice-v1:' + key)
    .digest('hex');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-5${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`;
}
export function serviceProductLine(product: Product, priceId: string) {
  const prices = product.priceLists
    .filter((p) => p.enabled)
    .sort((a, b) => a.position - b.position);
  const price = prices.find((p) => p.id === priceId);
  if (
    !price ||
    !Number.isFinite(Number(price.price)) ||
    Number(price.price) <= 0
  )
    throw new BadRequestException('Selecciona un precio vigente del producto.');
  if (product.taxes.some((t) => !t.isActive || t.defaultRetired))
    throw new BadRequestException(
      'Revisa los impuestos inactivos de este producto en Jarvis.',
    );
  const taxes = product.taxes;
  // The regular editor supports the broader tax combinations; do not silently drop them here.
  if (taxes.some((t) => !['iva', 'retefuente'].includes(normalize(t.taxType))))
    throw new BadRequestException(
      'Este producto tiene impuestos especiales. Prepara la factura en el editor de Jarvis.',
    );
  const iva = taxes.filter((t) => normalize(t.taxType) === 'iva');
  const retentions = taxes.filter((t) => normalize(t.taxType) === 'retefuente');
  if (iva.length > 1 || retentions.length > 1)
    throw new BadRequestException(
      'Revisa los impuestos de este producto en Jarvis.',
    );
  const rate = Number(iva[0]?.rate ?? 0);
  const unitValue = round(
    Number(price.price) / (product.priceIncludesIva ? 1 + rate / 100 : 1),
  );
  const total = round(
    unitValue +
      round((unitValue * rate) / 100) -
      round((unitValue * Number(retentions[0]?.rate ?? 0)) / 100),
  );
  return {
    total,
    line: {
      id: product.id,
      productSearch: `${product.sku} — ${product.name}`,
      code: product.sku,
      description: product.description?.trim() || product.name,
      quantity: '1',
      unitValue: String(unitValue),
      priceOptions: prices.map((p) => ({
        id: p.id,
        name: p.name,
        unitValue: String(
          round(
            Number(p.price) / (product.priceIncludesIva ? 1 + rate / 100 : 1),
          ),
        ),
      })),
      selectedPriceId: price.id,
      discount: '0',
      taxChargeId: iva[0] ? `saved:${iva[0].id}` : '',
      taxPercent: String(rate),
      taxRetentionId: retentions[0] ? `saved:${retentions[0].id}` : '',
    },
  };
}

@Injectable()
export class AdminServiceInvoicingService {
  constructor(
    private readonly db: DataSource,
    private readonly terceros: JarvisTercerosService,
    private readonly numbering: JarvisDraftNumberingService,
    private readonly methods: JarvisPaymentMethodsService,
  ) {}

  private async load(
    userId: string,
    companyId: string,
    source: PaymentSource,
    paymentId: string,
  ) {
    const buyer = await this.db
      .getRepository(Company)
      .findOneBy({ id: companyId });
    if (!buyer || buyer.isDemo)
      throw new NotFoundException('Cliente no encontrado.');
    const key = `${source}:${paymentId}`;
    let purchases: { name: string; code: string; amountCop: number }[];
    if (source === 'sale') {
      const sale = await this.db
        .getRepository(AdvisorSale)
        .findOneBy({ id: paymentId, companyId });
      if (!sale?.paidAt || sale.activation !== 'APPLIED')
        throw new ConflictException(
          'Primero registra el pago y confirma la activación de esta venta.',
        );
      if (
        sale.operationKey.startsWith('billing-') ||
        sale.operationKey.startsWith('topup-billing-')
      ) {
        return this.load(
          userId,
          companyId,
          'order',
          sale.operationKey.replace(/^(topup-)?billing-/, ''),
        );
      }
      purchases = [
        {
          name: sale.productName,
          code: sale.productCode,
          amountCop: Number(sale.priceCop),
        },
      ];
    } else if (source === 'order') {
      const order = await this.db
        .getRepository(BillingOrder)
        .findOneBy({ id: paymentId, companyId });
      if (!order?.paidAt || order.status !== 'COMPLETED')
        throw new ConflictException(
          'Primero confirma el pago y la activación de la compra.',
        );
      purchases = order.items.map((item) => ({
        name: item.name,
        code: item.code,
        amountCop: item.amountCents / 100,
      }));
    } else if (source === 'activity') {
      const activity = buyer.commercialActivity?.find(
        (a) => a.id === paymentId && a.kind === 'PAYMENT',
      );
      if (!activity) throw new NotFoundException('Pago no encontrado.');
      if (activity.billingOrderId)
        return this.load(userId, companyId, 'order', activity.billingOrderId);
      if (activity.advisorSaleId)
        return this.load(userId, companyId, 'sale', activity.advisorSaleId);
      // Payment history and the sales card refer to the same payment: use one stable draft.
      const sales = await this.db
        .getRepository(AdvisorSale)
        .find({ where: { companyId } });
      const matching = sales.filter(
        (s) =>
          s.paidAt &&
          Math.abs(s.paidAt.getTime() - Date.parse(activity.createdAt)) <
            5000 &&
          Number(s.priceCop) === activity.amountCop &&
          s.productName === activity.planName,
      );
      if (matching.length === 1)
        return this.load(userId, companyId, 'sale', matching[0].id);
      if (matching.length > 1)
        throw new ConflictException(
          'Hay varias ventas para este pago. Abre Facturación desde la venta correspondiente.',
        );
      purchases = [
        {
          name: activity.planName || 'Servicio adquirido',
          code: '',
          amountCop: activity.amountCop ?? 0,
        },
      ];
    } else throw new BadRequestException('Origen del pago inválido.');
    const issuers = await this.db.query(
      `SELECT c.id, c.name, c.nit FROM companies c
      JOIN user_companies uc ON uc.company_id=c.id AND uc.user_id=$1
      JOIN integrations i ON i.company_id=c.id AND i.provider='JARVIS' AND i.active=true
      WHERE regexp_replace(split_part(c.nit,'-',1),'[^0-9]','','g')='902086460' AND c.is_demo=false`,
      [userId],
    );
    if (issuers.length > 1)
      throw new ConflictException(
        'Hay más de una empresa con el NIT del emisor. Revisa su configuración.',
      );
    const issuer = issuers[0];
    if (!issuer)
      throw new ForbiddenException(
        'Vincula JARVIS COLOMBIA S.A.S. al selector de empresas de este administrador.',
      );
    const draftId = serviceInvoiceDraftId(`${companyId}:${key}`);
    return {
      buyer,
      issuer: issuer as { id: string; name: string; nit: string },
      purchases,
      draftId,
    };
  }
  private async document(issuerId: string, draftId: string) {
    const [invoice] = await this.db.query(
      `SELECT id FROM jarvis_sales_invoices WHERE company_id=$1 AND source_request->>'draftId'=$2 LIMIT 1`,
      [issuerId, draftId],
    );
    if (invoice) return { id: invoice.id as string, issued: true };
    const [draft] = await this.db.query(
      'SELECT id FROM jarvis_invoice_drafts WHERE company_id=$1 AND id=$2',
      [issuerId, draftId],
    );
    return draft ? { id: draftId, issued: false } : null;
  }
  async context(
    userId: string,
    companyId: string,
    source: PaymentSource,
    paymentId: string,
  ) {
    const data = await this.load(userId, companyId, source, paymentId);
    const { buyer, issuer } = data;
    const [integration, existing, products, methods, municipalities] =
      await Promise.all([
        this.db
          .getRepository(Integration)
          .findOneBy({ companyId, provider: IntegrationProvider.JARVIS }),
        this.db.getRepository(JarvisTercero).find({
          where: {
            companyId: issuer.id,
            documentNumber: buyer.nit.split('-')[0].replace(/\D/g, ''),
            branchCode: 0,
          },
        }),
        this.db.getRepository(Product).find({
          where: { companyId: issuer.id },
          relations: { priceLists: true, taxes: true },
          order: { name: 'ASC' },
        }),
        this.methods.list(issuer.id),
        this.terceros.listMunicipalities(issuer.id),
      ]);
    const documentNumber = buyer.nit.split('-')[0].replace(/\D/g, '');
    const matches = existing.filter((t) => t.documentNumber === documentNumber);
    if (matches.length > 1)
      throw new ConflictException(
        'Hay varios tipos de documento para este cliente. Revisa sus terceros en Jarvis.',
      );
    const tercero = matches[0];
    const profile = (integration?.credentials ?? {}) as Record<string, unknown>;
    const city = municipalities.items.find((m) => m.code === buyer.cityCode);
    return {
      issuer,
      purchases: data.purchases,
      document: await this.document(issuer.id, data.draftId),
      buyer: {
        name: tercero?.name || buyer.name,
        documentNumber,
        existing: Boolean(tercero),
        documentType:
          tercero?.documentType ||
          (buyer.personType === 'NATURAL_PERSON' ? 'CC' : 'NIT'),
        email:
          buyer.registrationEmail ||
          buyer.responsible?.email ||
          tercero?.email ||
          '',
        address: tercero?.address || String(profile.address || ''),
        municipalityId: tercero?.municipalityId || city?.id || null,
      },
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        description: p.description,
        priceIncludesIva: p.priceIncludesIva,
        prices: p.priceLists
          .filter((l) => l.enabled)
          .sort((a, b) => a.position - b.position)
          .map((l) => ({ id: l.id, name: l.name, price: Number(l.price) })),
      })),
      methods: methods.items.filter((m) => m.negotiation !== 'CREDIT'),
      municipalities: municipalities.items,
    };
  }
  async prepare(
    userId: string,
    companyId: string,
    source: PaymentSource,
    paymentId: string,
    request: PrepareServiceInvoiceDto,
  ) {
    const data = await this.load(userId, companyId, source, paymentId);
    const { issuer, draftId, buyer, purchases } = data;
    const existing = await this.document(issuer.id, draftId);
    if (existing) return { issuer, document: existing };
    if (
      !request ||
      typeof request.recipientEmail !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.recipientEmail.trim()) ||
      request.recipientEmail.length > 254 ||
      !Array.isArray(request.selections) ||
      request.selections.length !== purchases.length ||
      request.selections.some(
        (s) =>
          !s ||
          typeof s.productId !== 'string' ||
          typeof s.priceId !== 'string',
      )
    )
      throw new BadRequestException(
        'Revisa el correo y selecciona un producto y precio por servicio.',
      );
    const products = await this.db.getRepository(Product).find({
      where: { companyId: issuer.id },
      relations: { priceLists: true, taxes: true },
    });
    const rows = request.selections.map((s) => {
      const product = products.find((p) => p.id === s.productId);
      if (!product)
        throw new BadRequestException(
          'El producto no pertenece al catálogo de JARVIS COLOMBIA.',
        );
      return serviceProductLine(product, s.priceId);
    });
    const total = round(rows.reduce((sum, row) => sum + row.total, 0));
    const methods = await this.methods.list(issuer.id);
    const method = methods.items.find(
      (m) => m.id === request.paymentMethodId && m.negotiation !== 'CREDIT',
    );
    if (!method)
      throw new BadRequestException('Selecciona el medio de pago recibido.');
    const number = buyer.nit.split('-')[0].replace(/\D/g, '');
    const findCustomer = async () => {
      const matches = await this.db.getRepository(JarvisTercero).find({
        where: {
          companyId: issuer.id,
          documentNumber: number,
          branchCode: 0,
        },
      });
      if (matches.length > 1)
        throw new ConflictException(
          'Hay varios tipos de documento para este cliente. Revisa sus terceros en Jarvis.',
        );
      return matches[0];
    };
    let customer = await findCustomer();
    if (!customer) {
      if (
        ![JarvisDocumentType.NIT, JarvisDocumentType.CC].includes(
          request.documentType,
        ) ||
        typeof request.address !== 'string' ||
        !request.address.trim() ||
        request.address.length > 255 ||
        !Number.isSafeInteger(request.municipalityId) ||
        request.municipalityId <= 0
      )
        throw new BadRequestException(
          'Completa el tipo de documento, dirección y municipio del cliente.',
        );
      const integration = await this.db
        .getRepository(Integration)
        .findOneBy({ companyId, provider: IntegrationProvider.JARVIS });
      const profile = normalizeJarvisCredentials(
        integration?.credentials ?? {},
      );
      try {
        await this.terceros.create(
          {
            document_type: request.documentType,
            document_number: number,
            name: buyer.name,
            tax_regime: profile.tax_regime,
            tax_responsibility: profile.tax_responsibility,
            entity_type:
              request.documentType === JarvisDocumentType.CC ||
              buyer.personType === 'NATURAL_PERSON'
                ? JarvisEntityType.NATURAL_PERSON
                : JarvisEntityType.LEGAL_ENTITY,
            email:
              buyer.registrationEmail ||
              buyer.responsible?.email ||
              profile.email ||
              undefined,
            phone: buyer.responsible?.phone || profile.phone,
            address: request.address.trim(),
            municipality_id: request.municipalityId,
          },
          issuer.id,
        );
      } catch (error) {
        if (
          !(error instanceof ConflictException) &&
          !(
            error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === '23505'
          )
        )
          throw error;
      }
      customer = await findCustomer();
    }
    if (!customer)
      throw new ConflictException(
        'No se pudo recuperar el tercero creado. Inténtalo nuevamente.',
      );
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Bogota',
    }).format(new Date());
    const state = {
      adminServiceInvoice: true,
      recipientEmail: request.recipientEmail.trim(),
      selectedCustomer: {
        id: customer.id,
        document_type: customer.documentType,
        document_number: customer.documentNumber,
        name: customer.name,
        branch_code: customer.branchCode,
        check_digit: customer.checkDigit,
      },
      customerQuery: customer.name,
      issueDate: today,
      dueDate: today,
      currency: 'COP',
      notes: '',
      headNote: '',
      footNote: '',
      discountIsPercent: false,
      generalDiscount: '0',
      lines: rows.map((r) => ({
        ...r.line,
        id: `${draftId}:${r.line.id}:${rows.indexOf(r)}`,
      })),
      documentTotal: total,
      paymentFormId: '1',
      paymentEntries: [
        {
          id: draftId,
          methodId: method.id,
          amount: String(total),
          automatic: true,
        },
      ],
      reteIcaId: '',
      reteIvaId: '',
      billingNumber: '',
      billingUuid: '',
      billingDate: '',
      reasonCode: '',
      reasonDescription: '',
      seze: '',
    };
    // Stable payment identity + insert-only retains manual edits and prevents duplicate drafts on retries.
    await this.db.query(
      `INSERT INTO jarvis_invoice_drafts(id,company_id,document_kind,state)
      VALUES($1,$2,'ELECTRONIC_INVOICE',$3::jsonb) ON CONFLICT(id) DO NOTHING`,
      [draftId, issuer.id, JSON.stringify(state)],
    );
    await this.numbering.reserve(
      issuer.id,
      JarvisResolutionKind.ELECTRONIC_INVOICE,
      draftId,
    );
    return { issuer, document: { id: draftId, issued: false } };
  }
}
