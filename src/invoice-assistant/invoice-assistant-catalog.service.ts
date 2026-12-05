import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, ILike } from 'typeorm';
import { Company } from '../company/entities/company.entity';
import { Product } from '../products/entities/product.entity';
import { JarvisTercero } from '../integration/jarvis/entities/jarvis-tercero.entity';
import { JarvisPaymentMethod } from '../integration/jarvis/entities/jarvis-payment-method.entity';
import type { AssistantSnapshot, InvoiceIntent } from './assistant.types';
import { colombiaToday, money, validDueDate } from './assistant-intent';

const escaped = (query: string) => query.replace(/[\\%_]/g, '\\$&');
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

@Injectable()
export class InvoiceAssistantCatalog {
  constructor(private readonly db: DataSource) {}

  async companies(userId: string): Promise<Array<{ id: string; name: string; isDemo: boolean }>> {
    return this.db.query(`SELECT DISTINCT c.id,c.name,c.is_demo AS "isDemo" FROM companies c
      JOIN user_companies uc ON uc.company_id=c.id JOIN users u ON u.id=uc.user_id
      WHERE uc.user_id=$1 AND u.active=true AND (NOT c.is_demo OR u.role IN ('admin','advisor'))
        AND (c.jarvis_modules IS NULL OR c.jarvis_modules ? 'BILLING') AND EXISTS
        (SELECT 1 FROM integrations i WHERE i.company_id=c.id AND i.provider='JARVIS' AND i.active=true)
      ORDER BY c.is_demo DESC,c.name`, [userId]);
  }

  async company(userId: string, companyId: string) {
    const available = await this.companies(userId);
    const company = available.find(item => item.id === companyId);
    if (!company) throw new NotFoundException('Selecciona una empresa Jarvis vinculada a tu usuario.');
    const configured = await this.db.getRepository(Company).findOne({ select: { id: true, jarvisModules: true }, where: { id: companyId } });
    if (!configured || (configured.jarvisModules && !configured.jarvisModules.includes('BILLING')))
      throw new BadRequestException('Esta empresa no tiene habilitada la facturación de venta.');
    return company;
  }

  async prepare(userId: string, companyId: string, intent: InvoiceIntent): Promise<{ snapshot: AssistantSnapshot | null; questions: string[] }> {
    const company = await this.company(userId, companyId);
    const questions = intent.unsupported.map(value => `Pendiente de resolver en el formulario de facturación: ${value}`);
    const customer = intent.customer ? await this.findCustomer(companyId, intent.customer, questions) : null;
    if (!intent.customer) questions.push('¿A qué cliente facturamos? Escribe su nombre completo o número de documento.');
    if (!intent.items.length) questions.push('¿Qué productos o servicios y qué cantidades quieres facturar?');
    const lines: AssistantSnapshot['lines'] = [];
    for (const item of intent.items) {
      const product = await this.findProduct(companyId, item.product, questions);
      if (!product) continue;
      if (item.quantity === null) { questions.push(`Indica la cantidad de ${product.name}.`); continue; }
      const enabled = product.priceLists.filter(price => price.enabled).sort((a, b) => a.position - b.position);
      const prices = enabled.filter(price => item.pricePosition === null || price.position === item.pricePosition);
      const uniquePrices = [...new Set(prices.map(price => Number(price.price)))];
      const price = item.unitPrice ?? (uniquePrices.length === 1 ? uniquePrices[0] : null);
      if (price === null || !Number.isFinite(price) || price <= 0) {
        questions.push(`Indica el precio unitario de ${product.name}${enabled.length ? ` o una lista: ${enabled.map(p => `${p.position}: ${p.name} ($${p.price} COP)`).join('; ')}` : ''}.`); continue;
      }
      if (product.taxes.some(tax => tax.companyId !== companyId || !tax.isActive || tax.category !== 'IMPUESTO' || normalize(tax.taxType) !== 'iva') || product.taxes.length > 1) {
        questions.push(`${product.name} tiene impuestos o retenciones que requieren revisión en el formulario. Esta primera versión admite un IVA por producto.`); continue;
      }
      const rate = product.taxes.length ? Number(product.taxes[0].rate) : 0;
      if (!Number.isFinite(rate) || rate < 0 || rate > 100 || (product.taxes.length && product.taxes[0].rate === null)) {
        questions.push(`Revisa la tarifa de IVA de ${product.name} en su configuración.`); continue;
      }
      const unitValue = product.priceIncludesIva ? money(price / (1 + rate / 100)) : money(price);
      const base = money(item.quantity * unitValue);
      const taxAmount = money(base * rate / 100);
      lines.push({ code: product.sku, name: product.name, quantity: item.quantity, unitValue, taxRate: rate, taxAmount, total: money(base + taxAmount) });
    }
    const methods = await this.db.getRepository(JarvisPaymentMethod).find({ where: { companyId }, order: { name: 'ASC' } });
    const exact = methods.filter(method => normalize(method.name) === normalize(intent.payment ?? ''));
    const matches = exact.length ? exact : intent.payment ? methods.filter(method => normalize(method.name).includes(normalize(intent.payment!))) : [];
    const method = matches.length === 1 ? matches[0] : null;
    if (!method) questions.push(`Selecciona una forma de pago${methods.length ? `: ${methods.slice(0, 12).map(m => `${m.name} (${m.negotiation === 'CREDIT' ? 'crédito' : 'contado'})`).join(', ')}` : '. Primero crea una en Jarvis'}.`);
    const today = colombiaToday();
    if (method?.negotiation === 'CREDIT' && !validDueDate(intent.dueDate, today)) questions.push('Indica una fecha de vencimiento válida para el crédito (AAAA-MM-DD), igual o posterior a hoy.');
    if (questions.length || !customer || !method) return { snapshot: null, questions };
    const subtotal = money(lines.reduce((sum, line) => sum + money(line.quantity * line.unitValue), 0));
    const taxes = money(lines.reduce((sum, line) => sum + line.taxAmount, 0));
    const total = money(subtotal + taxes);
    if (!Number.isFinite(total) || total <= 0 || total > 999999999999) return { snapshot: null, questions: ['El total no es válido. Revisa las cantidades y los precios.'] };
    const dueDate = method.negotiation === 'CREDIT' ? intent.dueDate! : today;
    return { questions: [], snapshot: { company, customer: { id: customer.id, name: customer.name, document: `${customer.documentType} ${customer.documentNumber}` }, lines, subtotal, taxes, total, payment: method.name, dueDate, observations: intent.observations,
      request: { issueDate: today, customerDocumentType: customer.documentType, customerIdentification: customer.documentNumber, customerName: customer.name,
        currency: 'COP', observations: intent.observations ?? undefined, sendmail: false, sendmailtome: false,
        items: lines.map(line => ({ description: line.name, code: line.code, quantity: line.quantity, unitValue: line.unitValue, discount: 0, taxAmount: line.taxAmount, taxId: 1 })),
        payment: { id: method.nextpymeMethodId, payment_form_id: method.negotiation === 'CREDIT' ? 2 : 1, due_date: dueDate },
        paymentBreakdown: [{ methodId: method.id, methodName: method.name, nextpymeMethodId: method.nextpymeMethodId, negotiation: method.negotiation, amount: total }],
      } } };
  }

  private async findCustomer(companyId: string, query: string, questions: string[]) {
    const repo = this.db.getRepository(JarvisTercero);
    const formatted = query.trim().match(/^(?:(?:NIT|CC|CE|TI)\s*)?([\d.\s]+)(?:-\d)?$/i);
    const document = formatted ? formatted[1].replace(/\D/g, '') : query.trim();
    const exact = await repo.find({ where: [{ companyId, documentNumber: document }, { companyId, name: ILike(escaped(query)) }], take: 6 });
    const matches = exact.length ? exact : await repo.find({ where: { companyId, name: ILike(`%${escaped(query)}%`) }, take: 6 });
    if (matches.length === 1) return matches[0];
    questions.push(matches.length ? `Hay varios clientes para «${query}»: ${matches.map(c => `${c.name} (${c.documentType} ${c.documentNumber})`).join('; ')}. Indica el documento.` : `No encontré el cliente «${query}». Indica su documento o créalo primero en Jarvis.`);
    return null;
  }

  private async findProduct(companyId: string, query: string, questions: string[]) {
    const repo = this.db.getRepository(Product);
    const options = { relations: { priceLists: true, taxes: true }, take: 6 };
    const exact = await repo.find({ ...options, where: [{ companyId, sku: ILike(escaped(query)) }, { companyId, name: ILike(escaped(query)) }] });
    const matches = exact.length ? exact : await repo.find({ ...options, where: [{ companyId, sku: ILike(`%${escaped(query)}%`) }, { companyId, name: ILike(`%${escaped(query)}%`) }] });
    if (matches.length === 1) return matches[0];
    questions.push(matches.length ? `Hay varios productos para «${query}»: ${matches.map(p => `${p.sku} — ${p.name}`).join('; ')}. Indica el código.` : `No encontré «${query}» en tus productos. Indica su código o créalo primero en Jarvis.`);
    return null;
  }
}
