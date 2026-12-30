import { supportDocumentExchangeRate } from './helpers/support-document-exchange-rate';
import { nextPymePartyCheckDigit } from './helpers/nextpyme-party-check-digit';
import { terceroDocumentIdentificationId } from './helpers/tercero-document-identification-id';
import { invoiceResponseForLog } from './nextpyme/nextpyme-invoice-response-log';
import { creditUnlimitedNote } from './helpers/unlimited-note-credit';
import { withBillingOperation } from './helpers/jarvis-billing-operation';
import { checkInvoiceNoteEligibility } from './helpers/jarvis-invoice-note-eligibility.helper';
import { resolveInvoicePayments } from './helpers/jarvis-invoice-payments.helper';
import { loadDraftAttachment } from './helpers/jarvis-invoice-attachment.helper';
import { resolveInvoiceSellers } from './helpers/jarvis-invoice-sellers.helper';
import { buildJarvisDocumentEmail, type JarvisDocumentEmailData } from './helpers/jarvis-document-email.helper';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { extractNextPymeInvoiceXml } from './nextpyme/nextpyme-invoice-xml.helper';
import { withPostgresAdvisoryLock } from '../../common/helpers/postgres-advisory-lock.helper';
import { CompaniesRepository } from '../../company/repositories/companies.repository';
import { ElectronicDocumentType } from '../../electronic-document/enums/electronic-document-type.enum';
import { PlanSubscriptionService } from '../../plan/plan-subscription.service';
import { IntegrationProvider } from '../enums/integration-provider.enum';
import { IntegrationsRepository } from '../repositories/integrations.repository';
import { SiigoCreditNoteNumberingService } from '../siigo/siigo-credit-note-numbering.service';
import { JarvisDocumentType } from './enums/jarvis-document-type.enum';
import { JarvisEntityType } from './enums/jarvis-entity-type.enum';
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
import { JarvisTaxRegime } from './enums/jarvis-tax-regime.enum';
import { JarvisTaxResponsibility } from './enums/jarvis-tax-responsibility.enum';
import { JarvisVatRegime } from './enums/jarvis-vat-regime.enum';
import { normalizeJarvisCredentials } from './helpers/jarvis-credentials.helper';
import { jarvisBranchCode } from './helpers/jarvis-branch-code';
import {
  normalizeJarvisDocumentNumber,
  normalizeJarvisDocumentType,
} from './helpers/jarvis-document-number.helper';
import {
  daysBetweenLocalDates,
  formatMoney,
  readNextPymeCreatedConsecutive,
  readNextPymeCreatedId,
  readNextPymeCreatedNumber,
  readNextPymeCreatedUniqueCode,
  toMoney,
} from './helpers/jarvis-nextpyme-response.helper';
import { JarvisTercerosRepository } from './repositories/jarvis-terceros.repository';
import {
  CreateJarvisInvoiceRequestDto,
  CreateJarvisInvoiceResponseDto,
} from './dto/create-jarvis-invoice.dto';
import { JarvisInvoiceHistoryService } from './jarvis-invoice-history.service';
import { JarvisInvoicePdfService } from './jarvis-invoice-pdf.service';
import { JarvisSetupService } from './jarvis-setup.service';
import { JarvisDraftNumberingService } from './jarvis-draft-numbering.service';
import { JarvisDocumentRejectionException } from './helpers/jarvis-document-rejection.exception';
import { NextPymeApiClient } from './nextpyme/nextpyme-api.client';
import { NextPymeMasterCatalogService } from './nextpyme/nextpyme-master-catalog.service';

import { buildJarvisInvoiceChargeTaxTotals } from './helpers/jarvis-invoice-tax.helper';
import { toNextPymePartyName } from './helpers/nextpyme-party-name.helper';
import { calculateJarvisRetention } from './helpers/jarvis-tax-calculation.helper';
import { issuerTaxProfile } from './helpers/jarvis-issuer-tax-profile.helper';
import { captureIssuedSnapshot } from './helpers/jarvis-issued-snapshot.helper';
import { JarvisCredentials } from '../interfaces/integration-credentials.interface';
import { normalizePurchaseOrder } from './helpers/jarvis-purchase-order.helper';


/** Emite facturas de venta y registra los envios aceptados en el historial de la empresa. */
@Injectable()
export class JarvisInvoiceSendService {
  private readonly logger = new Logger(JarvisInvoiceSendService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly integrationsRepository: IntegrationsRepository,
    private readonly jarvisTercerosRepository: JarvisTercerosRepository,
    private readonly companiesRepository: CompaniesRepository,
    private readonly nextPymeApiClient: NextPymeApiClient,
    private readonly nextPymeMasterCatalogService: NextPymeMasterCatalogService,
    private readonly jarvisSetupService: JarvisSetupService,
    private readonly invoiceHistory: JarvisInvoiceHistoryService,
    private readonly siigoCreditNoteNumberingService: SiigoCreditNoteNumberingService,
    private readonly invoicePdf: JarvisInvoicePdfService,
    private readonly planSubscriptionService: PlanSubscriptionService,
    private readonly draftNumbering: JarvisDraftNumberingService,
  ) {}

  async createAndSendInvoice(
    request: CreateJarvisInvoiceRequestDto,
    companyId: string,
    kind = JarvisResolutionKind.ELECTRONIC_INVOICE,
  ): Promise<CreateJarvisInvoiceResponseDto> {
    return withBillingOperation(this.dataSource, companyId, 'send', () => this.performCreateAndSendInvoice(request, companyId, kind));
  }

  private async performCreateAndSendInvoice(request: CreateJarvisInvoiceRequestDto, companyId: string, kind: JarvisResolutionKind): Promise<CreateJarvisInvoiceResponseDto> {
    if (request.draftId !== undefined && (typeof request.draftId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.draftId)))
      throw new BadRequestException('El identificador del borrador no es válido.');
    if (request.supportNonResident !== undefined && typeof request.supportNonResident !== 'boolean')
      throw new BadRequestException('La condición de no residente debe ser verdadera o falsa.');
    const isDebitNote = kind === JarvisResolutionKind.DEBIT_NOTE;
    const isSupportCreditNote = kind === JarvisResolutionKind.SUPPORT_CREDIT_NOTE;
    const isNote =
      kind === JarvisResolutionKind.CREDIT_NOTE ||
      isDebitNote ||
      isSupportCreditNote;
    const isSupport = kind === JarvisResolutionKind.SUPPORT_DOCUMENT;
    const isSaleInvoice = kind === JarvisResolutionKind.ELECTRONIC_INVOICE;
    const documentLabel = isDebitNote ? "nota débito" : isSupportCreditNote ? "nota de ajuste" : isNote ? "nota crédito" : isSupport ? "documento soporte" : "factura de venta";
    const sellers = kind === JarvisResolutionKind.ELECTRONIC_INVOICE ? await resolveInvoiceSellers(this.dataSource, companyId, request.sellerIds) : [];
    if (isSaleInvoice || (isNote && !isSupportCreditNote)) {
      const today = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date());
      request = {
        ...request, issueDate: today,
        ...(isSaleInvoice && request.payment && (request.payment.payment_form_id ?? 1) === 1
          ? { payment: { ...request.payment, due_date: today } } : {}),
      };
    }
    const issueDate = request.issueDate?.trim();
    const customerIdentification = normalizeJarvisDocumentNumber(
      request.customerIdentification ?? '',
    );
    const currency = (request.currency?.trim() || 'COP').toUpperCase();
    const customerBranchCode = jarvisBranchCode(request.customerBranchCode);
    const items = Array.isArray(request.items) ? request.items : [];

    if (!issueDate) {
      throw new BadRequestException('La fecha de expedición es obligatoria.');
    }

    if (!customerIdentification) {
      throw new BadRequestException(isSupport || isSupportCreditNote ? "Debe seleccionar un proveedor." : "Debe seleccionar un cliente.");
    }

    if (items.length === 0) {
      throw new BadRequestException(
        'Debe agregar al menos un producto o servicio.',
      );
    }

    const order = isSaleInvoice && request.purchaseOrder !== undefined
      ? normalizePurchaseOrder(request.purchaseOrder) : null;
    if (isSaleInvoice && request.purchaseOrder !== undefined && !order) {
      throw new BadRequestException('Indique el prefijo, consecutivo y fecha válidos de la orden de compra.');
    }

    if (isNote) {
      const reference = request.billingReference;
      const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
      if (!reference?.number?.trim() || !/^[a-f0-9]{96}$/i.test(reference?.uuid?.trim() ?? '') || !validDate(reference?.issueDate ?? '') || !validDate(issueDate) || reference.issueDate > issueDate) {
        throw new BadRequestException(
          isSupportCreditNote
            ? 'Indique el número, CUDS y fecha válidos del documento soporte afectado.'
            : 'Indique el número, CUFE y fecha válidos de la factura afectada.',
        );
      }
      if (!Number.isSafeInteger(request.discrepancyResponseCode) || request.discrepancyResponseCode! < 1 || !request.discrepancyResponseDescription?.trim()) {
        throw new BadRequestException(
          isSupportCreditNote
            ? 'Indique el código y la descripción del motivo de la nota de ajuste.'
            : 'Indique el código y la descripción del motivo de la nota crédito.',
        );
      }
    }

    const documentType = normalizeJarvisDocumentType(
      request.customerDocumentType,
    );
    if (request.includeAttachmentInEmail !== undefined && typeof request.includeAttachmentInEmail !== 'boolean') throw new BadRequestException('La opción de envío del adjunto no es válida.');
    if (request.recipientEmail !== undefined && (typeof request.recipientEmail !== 'string' || request.recipientEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.recipientEmail.trim()))) throw new BadRequestException('Revisa el correo de envío de la factura.');
    const attachment = await loadDraftAttachment(this.dataSource, companyId, kind, request.attachmentDraftId);

    if (request.includeAttachmentInEmail && !attachment) throw new BadRequestException('Adjunta el archivo antes de elegir enviarlo por correo.');
    const jarvisIntegration =
      await this.integrationsRepository.findByCompanyAndProvider(
        companyId,
        IntegrationProvider.JARVIS,
      );
    const siigoIntegration =
      !jarvisIntegration && kind === JarvisResolutionKind.CREDIT_NOTE
        ? await this.integrationsRepository.findByCompanyAndProvider(
            companyId,
            IntegrationProvider.SIIGO,
          )
        : null;
    const usesSiigoCreditNote = Boolean(siigoIntegration) && !jarvisIntegration;

    if (!jarvisIntegration && !usesSiigoCreditNote) {
      throw new NotFoundException(
        kind === JarvisResolutionKind.CREDIT_NOTE
          ? 'La empresa activa no tiene integración Jarvis ni SIIGO configurada para notas crédito.'
          : 'La empresa activa no tiene integración Jarvis configurada.',
      );
    }

    if (jarvisIntegration) {
      await this.planSubscriptionService.withJarvisQuotaLock(companyId, () =>
        this.planSubscriptionService.assertCanCreateDocuments({
          companyId,
          provider: IntegrationProvider.JARVIS,
          documentType: (isSupport || isSupportCreditNote)
            ? ElectronicDocumentType.SUPPORT_DOCUMENT
            : ElectronicDocumentType.PURCHASE_INVOICE,
          quantity: isNote ? 0 : 1,
        }),
      );
    }

    const tercero =
      await this.jarvisTercerosRepository.findByCompanyAndDocument(
        companyId,
        documentType,
        customerIdentification,
        customerBranchCode,
      );

    if (!tercero) {
      throw new BadRequestException(
        `Debe crear el tercero antes de enviar el documento.`,
      );
    }

    if ((isSupport || isSupportCreditNote || documentType === 'NIT') && !/^[0-9]$/.test(String(tercero.checkDigit ?? '').trim())) {
      throw new BadRequestException('El tercero con NIT debe tener un dígito de verificación (DV). Completa o corrige el DV en sus datos antes de enviar la factura.');
    }

    const company = await this.companiesRepository.findById(companyId);
    if (!company) throw new NotFoundException('Empresa no encontrada.');
    const companyToken = company.nextPymeToken?.trim();
    if (!companyToken) {
      throw new BadRequestException(
        `Configura el token de NextPyme de esta empresa antes de emitir ${documentLabel}.`,
      );
    }
    if (isNote && !isSupportCreditNote) {
      const eligibility = await checkInvoiceNoteEligibility(this.nextPymeApiClient, request.billingReference!.uuid, companyToken);
      if (!eligibility.allowed) throw new BadRequestException(eligibility.blockReason!);
    }
    const credentials: JarvisCredentials = jarvisIntegration
      ? normalizeJarvisCredentials(jarvisIntegration.credentials)
      : {};
    const activity = credentials.economic_activity?.trim();
    const ciiu = isSaleInvoice ? activity?.match(/^(\d{4})(?=$|[\s\-–—])/)?.[1] : undefined;
    if (isSaleInvoice && activity && !ciiu) {
      this.logger.warn(`[companyId=${companyId}] No se envió la actividad económica: la configuración no contiene un código CIIU inicial de cuatro dígitos.`);
    }

    const defaultTaxId = this.nextPymeMasterCatalogService.getIvaTaxId();
    const allowedTaxIds = new Set([defaultTaxId]);
    if (items.some((item) => item.taxId != null && item.taxId !== defaultTaxId)) {
      const catalogTaxes = await this.nextPymeMasterCatalogService.getTaxes(companyId);
      for (const tax of catalogTaxes) allowedTaxIds.add(tax.id);
    }

    const parsedItems = items.map((item, index) => {
      const description = item.description?.trim();

      if (!description) {
        throw new BadRequestException(
          `La descripción del ítem ${index + 1} es obligatoria.`,
        );
      }

      const quantity = Number(item.quantity);
      const unitValue = Number(item.unitValue);
      const discount = Math.max(0, Number(item.discount ?? 0));
      const taxAmount = Math.max(0, Number(item.taxAmount ?? 0));
      const taxId = item.taxId ?? defaultTaxId;
      if (!Number.isSafeInteger(taxId) || !allowedTaxIds.has(taxId)) {
        throw new BadRequestException(`El impuesto del ítem ${index + 1} no está disponible en el catálogo de facturación.`);
      }

      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException(
          `La cantidad del ítem ${index + 1} debe ser mayor a 0.`,
        );
      }

      if (!Number.isFinite(unitValue) || unitValue < 0) {
        throw new BadRequestException(
          `El valor unitario del ítem ${index + 1} no es válido.`,
        );
      }

      if (isNote && (!Number.isFinite(discount) || !Number.isFinite(taxAmount) || discount > quantity * unitValue || Number(item.discount ?? 0) < 0 || Number(item.taxAmount ?? 0) < 0)) {
        throw new BadRequestException('El descuento o impuesto del ítem no es válido.');
      }
      return {
        description,
        quantity,
        unitValue,
        discount,
        taxAmount,
        taxId,
        retention: item.retention,
        code: item.code?.trim() || `ITEM-${index + 1}`,
        notes: item.notes?.trim(),
      };
    });

    const municipalityId =
      tercero.municipalityId ??
      (await this.nextPymeMasterCatalogService.resolveMunicipalityId(
        credentials.municipality,
        credentials.city ?? company?.name,
        undefined,
        companyId,
      ));
    const liabilityId =
      await this.nextPymeMasterCatalogService.resolveLiabilityId(
        tercero.taxResponsibility?.trim() ||
          JarvisTaxResponsibility.NOT_APPLICABLE,
        companyId,
      );
    const terceroVatRegime =
      tercero.taxRegime === JarvisTaxRegime.SIMPLIFIED
        ? JarvisVatRegime.NON_RESPONSIBLE
        : tercero.taxRegime
          ? JarvisVatRegime.RESPONSIBLE
          : JarvisVatRegime.NON_RESPONSIBLE;
    const regimeId = ['48', '49'].includes(tercero.taxRegime ?? '')
      ? await this.nextPymeMasterCatalogService.resolveRegimeId(tercero.taxRegime, companyId)
      : tercero.typeRegimeId ??
      (await this.nextPymeMasterCatalogService.resolveRegimeId(
        terceroVatRegime ?? JarvisVatRegime.RESPONSIBLE,
        companyId,
      ));
    const currencyId =
      await this.nextPymeMasterCatalogService.resolveCurrencyId(currency, companyId);
    const exchangeRatePayload = isSupport || isSupportCreditNote ? supportDocumentExchangeRate(currency, currencyId, request.exchangeRate) : {};
    const organizationTypeId =
      tercero.entityType === JarvisEntityType.NATURAL_PERSON ||
      (!tercero.entityType && documentType !== JarvisDocumentType.NIT)
        ? 2
        : 1;

    const explicitCreditNumber =
      kind === JarvisResolutionKind.CREDIT_NOTE && request.number != null;
    if (
      explicitCreditNumber &&
      (!Number.isSafeInteger(request.number) || request.number! < 1)
    ) {
      throw new BadRequestException(
        'Indique un consecutivo entero positivo para la nota crédito.',
      );
    }

    const documentDiscount = Math.max(
      0,
      Number(request.discountAmount ?? 0),
    );

    const lineExtensionTotal = parsedItems.reduce(
      (sum, item) =>
        sum + toMoney(item.quantity * item.unitValue - item.discount),
      0,
    );
    if (isNote && (!Number.isFinite(Number(request.discountAmount ?? 0)) || Number(request.discountAmount ?? 0) < 0 || documentDiscount > lineExtensionTotal + parsedItems.reduce((sum, item) => sum + item.taxAmount, 0))) {
      throw new BadRequestException('El descuento general no puede ser negativo ni superar el total de la nota.');
    }
    const taxableBase = toMoney(lineExtensionTotal - (isDebitNote ? 0 : documentDiscount));
    const ivaTotal = toMoney(
      parsedItems.reduce((sum, item) => sum + item.taxAmount, 0),
    );
    const payable = toMoney(taxableBase + ivaTotal - (isDebitNote ? documentDiscount : 0));

    const taxTotals = isNote || isSupport
      ? buildJarvisInvoiceChargeTaxTotals(parsedItems, { includeZeroAmount: true })
      : buildJarvisInvoiceChargeTaxTotals(parsedItems, {
          includeZeroAmount: isSaleInvoice,
        });
    const withholdingTotals: typeof taxTotals = [];
    const retentionEntries = [
      ...(request.retentions ?? []).map(retention => ({ retention, base: taxableBase, iva: ivaTotal })),
      ...parsedItems.filter(item => item.retention).map(item => ({
        retention: item.retention!, base: toMoney(item.quantity * item.unitValue - item.discount), iva: item.taxAmount,
      })),
    ];

    for (const { retention, base, iva } of retentionEntries) {
      if (!retention?.id || !Number.isFinite(retention.id)) {
        continue;
      }

      const percentage = Number(retention.percentage ?? 0);
      if (!Number.isFinite(percentage) || percentage < 0) throw new BadRequestException('La tarifa de retención no es válida.');
      const calculated = calculateJarvisRetention(retention.type ?? '', percentage, base, iva);

      const existing = withholdingTotals.find(tax => tax.tax_id === retention.id && Number(tax.percent) === calculated.percent);
      if (existing) {
        existing.tax_amount = formatMoney(Number(existing.tax_amount) + calculated.amount);
        existing.taxable_amount = formatMoney(Number(existing.taxable_amount) + calculated.base);
        continue;
      }
      withholdingTotals.push({
        tax_id: retention.id,
        tax_amount: formatMoney(calculated.amount),
        taxable_amount: formatMoney(calculated.base),
        percent: String(calculated.percent),
      });
    }

    const paymentBreakdown = isSaleInvoice
      ? await resolveInvoicePayments(this.dataSource, companyId, request, toMoney(payable - withholdingTotals.reduce((sum, tax) => sum + Number(tax.tax_amount), 0)))
      : undefined;

    const resolutionLockKey = `jarvis-resolution:${companyId}:${kind}`;
    let reservedDraft = false;
    let providerAttempted = false;

    try {
      const numbering = await withPostgresAdvisoryLock(
        this.dataSource,
        resolutionLockKey,
        async () => {
          if (request.draftId) {
            const reserved = await this.draftNumbering.claim(companyId, kind, request.draftId);
            reservedDraft = true;
            return reserved;
          }
          const allocated = explicitCreditNumber
            ? {
                number: request.number!,
                prefix:
                  request.prefix?.trim() ||
                  (usesSiigoCreditNote ? 'NC' : ''),
                formNumber: null as string | null,
              }
            : usesSiigoCreditNote
              ? await this.siigoCreditNoteNumberingService.allocateNumber(
                  companyId,
                )
              : await this.jarvisSetupService.allocateResolutionNumber(
                  companyId,
                  kind,
                );

          const lastIssued = await this.invoiceHistory.lastIssuedNumber(companyId, kind, allocated.prefix);
          const lastReserved = await this.draftNumbering.lastReserved(companyId, kind, allocated.prefix);
          if (explicitCreditNumber && allocated.number <= Math.max(lastIssued, lastReserved))
            throw new BadRequestException('El consecutivo indicado ya fue utilizado en este prefijo. Usa un número mayor al último enviado.');
          if (!explicitCreditNumber) allocated.number = Math.max(allocated.number, lastIssued + 1, lastReserved + 1);
          if (!Number.isSafeInteger(allocated.number) || allocated.number < 1 ||
              ('toNumber' in allocated && typeof allocated.toNumber === 'number' && allocated.number > allocated.toNumber))
            throw new BadRequestException('Se agotó el rango de numeración del prefijo. Revisa la resolución configurada.');

          if (!explicitCreditNumber) {
            if (usesSiigoCreditNote) {
              await this.siigoCreditNoteNumberingService.commitNumber(
                companyId,
                allocated.number,
              );
            } else {
              await this.jarvisSetupService.commitResolutionNumber(
                companyId,
                kind,
                allocated.number,
                allocated.prefix,
              );
            }
          }

          return allocated;
        },
      );

          this.logger.log(
            `[companyId=${companyId}] Numeración local ${documentLabel} ${JSON.stringify(
              {
                prefix: numbering.prefix,
                number: numbering.number,
                municipalityId,
                liabilityId,
                regimeId,
              },
            )}`,
          );

          if (isSupportCreditNote) {
            await this.jarvisSetupService.ensureSupportCreditNotePrefixOnNextPyme(
              companyId,
              numbering.prefix,
              companyToken,
            );
          }

          const invoiceLines = parsedItems.map((item) => {
            const lineExtension = toMoney(
              item.quantity * item.unitValue - item.discount,
            );
            const lineTax = {
              tax_id: item.taxId,
              tax_amount: formatMoney(item.taxAmount),
              taxable_amount: formatMoney(lineExtension),
              percent: formatMoney(
                lineExtension > 0
                  ? (item.taxAmount / lineExtension) * 100
                  : 0,
              ),
            };
            const lineTaxTotals =
              isNote || isSupport || item.taxAmount > 0 || isSaleInvoice
                ? [lineTax]
                : undefined;

            // Orden UBL CreditNoteLine: AllowanceCharge → TaxTotal → Item/Price.
            return {
              unit_measure_id:
                this.nextPymeMasterCatalogService.getDefaultUnitMeasureId(),
              invoiced_quantity: isNote && !isDebitNote ? String(item.quantity) : item.quantity,
              line_extension_amount: formatMoney(lineExtension),
              free_of_charge_indicator: false,
              ...(isNote && item.discount > 0
                ? {
                    allowance_charges: [
                      {
                        charge_indicator: false,
                        allowance_charge_reason: 'DESCUENTO',
                        amount: formatMoney(item.discount),
                        base_amount: formatMoney(item.quantity * item.unitValue),
                      },
                    ],
                  }
                : {}),
              ...(lineTaxTotals ? { tax_totals: lineTaxTotals } : {}),
              description: item.description,
              ...(item.notes ? { notes: item.notes } : {}),
              code: item.code,
              type_item_identification_id:
                this.nextPymeMasterCatalogService.getDefaultItemIdentificationId(),
              price_amount: formatMoney(toMoney(item.unitValue)),
              base_quantity: isNote && !isDebitNote ? String(item.quantity) : item.quantity,
              ...(isSupport
                ? { type_generation_transmition_id: 1, start_date: issueDate }
                : {}),
            };
          });

          const paymentDueDate = request.payment?.due_date?.trim() || issueDate;

          const payload = {
            ...exchangeRatePayload,
            // NextPyme ID 24 is distinct from DIAN CustomizationID 11.
            // https://developers.nextpyme.plus/docs/casuistics/05
            ...((isSupport || isSupportCreditNote) && (tercero.isNonResident ?? request.supportNonResident) === true ? { type_operation_id: 24 } : {}),
            type_document_id:
              isSupportCreditNote ? 13 : isDebitNote ? 5 : isNote ? 4 : isSupport ? this.nextPymeMasterCatalogService.getSupportDocumentTypeId() : this.nextPymeMasterCatalogService.getElectronicInvoiceTypeId(),
            number: numbering.number,
            date: issueDate,
            ...(isSaleInvoice && order ? { order_reference: {
              id_order: `${order.prefix}${order.consecutive}`,
              issue_date_order: order.issueDate,
            } } : {}),
            ...(ciiu ? { actividadeconomica: ciiu } : {}),
            sendmail: false,
            sendmailtome: false,
            ...((isSupport || isNote) ? { time: new Date().toLocaleTimeString("en-GB", { timeZone: "America/Bogota", hour12: false }) } : {}),
            ...(isNote ? {
              billing_reference: { number: request.billingReference!.number.trim(), uuid: request.billingReference!.uuid.trim(), issue_date: request.billingReference!.issueDate },
              discrepancyresponsecode: request.discrepancyResponseCode,
              discrepancyresponsedescription: request.discrepancyResponseDescription!.trim(),
              ...(request.seze?.trim() ? { seze: request.seze.trim() } : {}),
            } : {}),
            prefix: numbering.prefix,
            ...(numbering.formNumber ? { resolution_number: numbering.formNumber } : {}),
            ...(currencyId ? { type_currency_id: currencyId } : {}),
            ...(request.observations?.trim()
              ? { notes: request.observations.trim() }
              : {}),
            ...(request.headNote?.trim()
              ? { head_note: request.headNote.trim() }
              : {}),
            ...(request.footNote?.trim()
              ? { foot_note: request.footNote.trim() }
              : {}),
            customer: {
              ...(isNote ? { merchant_registration: '0000000-00' } : {}),
              identification_number: Number(tercero.documentNumber),
              ...nextPymePartyCheckDigit(isSupport || isSupportCreditNote ? 'NIT' : tercero.documentType ?? documentType, tercero.checkDigit),
              name: isSupport
                ? (request.customerName?.trim() || tercero.name).trim()
                : toNextPymePartyName(
                    request.customerName?.trim() || tercero.name,
                    organizationTypeId,
                  ),
              phone: tercero.phone || credentials.phone || '0000000000',
              address:
                tercero.address || credentials.address || 'SIN DIRECCION',
              email:
                tercero.email || credentials.email || 'sin-email@example.com',
              type_document_identification_id:
                isSupport || isSupportCreditNote
                  ? await this.nextPymeMasterCatalogService.resolveDocumentIdentificationId('NIT', companyId)
                  : await terceroDocumentIdentificationId(tercero, companyId, this.nextPymeMasterCatalogService, this.jarvisTercerosRepository),
              type_organization_id: organizationTypeId,
              municipality_id: municipalityId,
              type_liability_id: liabilityId,
              type_regime_id: regimeId,
            },
            ...(!isNote && request.payment?.id
              ? {
                  payment_form: {
                    payment_form_id: request.payment.payment_form_id ?? 1,
                    payment_method_id: request.payment.id,
                    payment_due_date: paymentDueDate,
                    duration_measure: String(
                      daysBetweenLocalDates(issueDate, paymentDueDate),
                    ),
                  },
                }
              : {}),
            ...(documentDiscount > 0
              ? {
                  allowance_charges: [
                    {
                      discount_id: 1,
                      charge_indicator: false,
                      allowance_charge_reason: 'DESCUENTO GENERAL',
                      amount: formatMoney(documentDiscount),
                      base_amount: formatMoney(isDebitNote ? lineExtensionTotal + ivaTotal : lineExtensionTotal),
                    },
                  ],
                }
              : {}),
            // UBL exige TaxTotal antes de LegalMonetaryTotal / RequestedMonetaryTotal.
            ...(taxTotals.length > 0 ? { tax_totals: taxTotals } : {}),
            // Notas crédito/débito DIAN no admiten WithholdingTaxTotal en esa secuencia (ZB01).
            ...(withholdingTotals.length && !isNote
              ? { with_holding_tax_total: withholdingTotals }
              : {}),
            legal_monetary_totals: isNote && !isDebitNote && !isSupportCreditNote
              ? {
                  line_extension_amount: formatMoney(lineExtensionTotal),
                  tax_exclusive_amount: formatMoney(taxableBase),
                  tax_inclusive_amount: formatMoney(payable),
                  payable_amount: formatMoney(payable),
                }
              : {
                  line_extension_amount: formatMoney(lineExtensionTotal),
                  tax_exclusive_amount: formatMoney(taxableBase),
                  tax_inclusive_amount: formatMoney(payable),
                  payable_amount: formatMoney(payable),
                  allowance_total_amount: formatMoney(documentDiscount),
                  charge_total_amount: '0.00',
                },
            invoice_lines: invoiceLines,
          };

          const emissionSnapshot = await captureIssuedSnapshot(this.dataSource, {
            companyId, company, credentials, items,
            buyer: {
              name: isSupportCreditNote ? (request.customerName?.trim() || tercero.name).trim() : payload.customer.name,
              documentType, documentNumber: tercero.documentNumber, checkDigit: tercero.checkDigit || null,
              address: payload.customer.address, phone: payload.customer.phone, email: payload.customer.email,
            },
          });

          this.logger.log(
            `[companyId=${companyId}] Body ${documentLabel} -> NextPyme ${JSON.stringify(
              payload,
              null,
              2,
            )}`,
          );

          const { customer, ...supportPayload } = payload;
          const { invoice_lines, ...creditPayload } = payload;
          providerAttempted = true;
          const created = await (isDebitNote
            ? this.nextPymeApiClient.createDebitNote((() => {
                const {
                  invoice_lines: _lines,
                  legal_monetary_totals,
                  with_holding_tax_total: _withholding,
                  payment_form: _payment,
                  prefix: _prefix,
                  resolution_number: _resolution,
                  type_currency_id: _currency,
                  ...debitBody
                } = payload;
                return {
                  ...debitBody,
                  requested_monetary_totals: {
                    ...legal_monetary_totals,
                    tax_exclusive_amount: formatMoney(lineExtensionTotal),
                    tax_inclusive_amount: formatMoney(lineExtensionTotal + ivaTotal),
                  },
                  debit_note_lines: invoice_lines,
                };
              })(), companyToken)
            : isSupportCreditNote
            ? this.nextPymeApiClient.createSupportCreditNote((() => {
                const {
                  customer,
                  invoice_lines: _lines,
                  with_holding_tax_total: _withholding,
                  payment_form: _payment,
                  type_currency_id: _currency,
                  ...creditBody
                } = payload;
                return {
                  ...creditBody,
                  seller: {
                    ...customer,
                    name: (request.customerName?.trim() || tercero.name).trim(),
                    merchant_registration:
                      customer.merchant_registration || '0000000-00',
                    postal_zone_code: '000000',
                  },
                  credit_note_lines: invoice_lines,
                };
              })(), companyToken)
            : isNote
            ? this.nextPymeApiClient.createCreditNote((() => {
                const {
                  invoice_lines: _lines,
                  with_holding_tax_total: _withholding,
                  allowance_charges: _allowance,
                  payment_form: _payment,
                  resolution_number: _resolution,
                  type_currency_id: _currency,
                  ...creditBody
                } = payload;
                return {
                  ...creditBody,
                  credit_note_lines: invoice_lines,
                };
              })(), companyToken)
            : isSupport
            ? this.nextPymeApiClient.createSupportDocument({
                ...supportPayload,
                seller: {
                  ...customer,
                  name: (request.customerName?.trim() || tercero.name).trim(),
                },
              }, companyToken)
            : this.nextPymeApiClient.createInvoice(payload, companyToken)).catch(async failure => {
              // A lost response is not a rejection. Read back this reserved number before reporting uncertainty.
              if (!isSaleInvoice || !request.draftId || failure instanceof JarvisDocumentRejectionException) throw failure;
              try {
                const recovered = await this.nextPymeApiClient.recoverAcceptedInvoiceByNumber({
                  prefix: numbering.prefix, number: numbering.number, issuerNit: company.nit,
                  customerIdentification, issueDate, currency, payableAmount: formatMoney(payable),
                }, companyToken);
                if (recovered) return recovered;
              } catch { /* Preserve the original uncertainty when confirmation is unavailable. */ }
              throw failure;
            });

          this.logger.log(
            `[companyId=${companyId}] Respuesta NextPyme ${JSON.stringify(isSaleInvoice ? invoiceResponseForLog(created, companyToken) : created)}`,
          );

          const createdId = readNextPymeCreatedId(
            created,
            numbering.prefix,
            numbering.number,
          );
          const createdConsecutive = readNextPymeCreatedConsecutive(
            created,
            numbering.prefix,
            numbering.number,
          );
          const createdNumber = readNextPymeCreatedNumber(
            created,
            numbering.number,
            createdConsecutive,
          );
          const createdCufe = readNextPymeCreatedUniqueCode(created);
          if (request.draftId) {
            try { await this.draftNumbering.complete(companyId, kind, request.draftId); }
            catch (reservationError) { this.logger.error('No se pudo confirmar la reserva del documento aceptado ' + createdConsecutive, reservationError); }
          }

          const noteDocumentCredit = isNote
            ? await creditUnlimitedNote(this.dataSource, this.nextPymeApiClient, companyId,
              `${kind}:${numbering.prefix}:${createdNumber}`)
            : undefined;
          let historyId: string | undefined;
          let invoiceXml: string | null = null;
          try { invoiceXml = extractNextPymeInvoiceXml(created); } catch { /* Retrieve by CUFE/CUDE/CUDS when opening the PDF if emission did not include XML. */ }
          // Un fallo de historial no convierte una emision aceptada en un error ni invita a reenviarla.
          try {
            historyId = await this.invoiceHistory.record({
              invoiceXml,
              sourceRequest: JSON.parse(JSON.stringify({ ...request, ...(order ? { purchaseOrder: order } : {}), emissionSnapshot, recipientCopyEmails: tercero.copyEmails ?? [], issuerTaxProfile: issuerTaxProfile(credentials, 'emission'), attachmentDraftId: undefined, attachment, paymentBreakdown, sellers: sellers.length ? sellers : undefined })) as CreateJarvisInvoiceRequestDto,
              companyId, documentKind: kind, providerId: createdId, prefix: numbering.prefix, number: String(createdNumber),
              issueDate, customerName: request.customerName?.trim() || tercero.name,
              customerIdentification, currency, total: formatMoney(payable), cufe: createdCufe,
            });
          } catch (historyError) {
            this.logger.error('No se pudo registrar la factura aceptada ' + createdConsecutive, historyError);
          }
          if (request.draftId && historyId) {
            try { await this.draftNumbering.complete(companyId, kind, request.draftId, historyId); }
            catch (reservationError) { this.logger.error('No se pudo vincular el historial de la reserva aceptada ' + createdConsecutive, reservationError); }
          }

          if (!explicitCreditNumber && createdNumber !== numbering.number) {
            // La respuesta puede llegar después de que otro envío haya reservado un número mayor.
            try {
              await withPostgresAdvisoryLock(this.dataSource, resolutionLockKey, async () => {
                if (usesSiigoCreditNote) await this.siigoCreditNoteNumberingService.commitNumber(companyId, createdNumber);
                else await this.jarvisSetupService.commitResolutionNumber(companyId, kind, createdNumber, numbering.prefix);
              });
            } catch (numberingError) {
              this.logger.error('No se pudo actualizar el contador del documento ya aceptado ' + createdConsecutive, numberingError);
            }
          }

          this.logger.log(
            `[companyId=${companyId}] ${documentLabel} enviado a NextPyme (id=${createdId}, consecutive=${createdConsecutive}, number=${createdNumber}, cufe=${createdCufe ?? 'n/a'})`,
          );

          let emailWarning: string | undefined;
          let emailSent = false;
          try {
          // Match resend behavior: saved attachments are shared by link unless explicitly omitted.
          if (attachment && request.includeAttachmentInEmail !== false) {
            if (!historyId) throw new Error('No se pudo guardar el historial para enviar el anexo.');
            await this.invoicePdf.sendEmail(companyId, historyId, {
              recipientEmail: request.recipientEmail?.trim() || tercero.email || undefined,
              additionalEmails: [...(tercero.copyEmails ?? []), ...(credentials.email ? [credentials.email] : [])],
              includeAttachment: true,
            });
          } else await this.sendIssuedDocumentEmail({
            emailData: {
              issuerName: credentials.business_name || company.name,
              issuerNit: company.nit,
              receiverName: request.customerName?.trim() || tercero.name,
              documentNumber: `${numbering.prefix}${createdNumber}`,
              issueDate, total: payable, currency, documentKind: kind, cufe: createdCufe,
            },
            companyId,
            documentLabel,
            token: companyToken,
            prefix: numbering.prefix,
            number: createdNumber,
            customerEmail: request.recipientEmail?.trim() || tercero.email,
            copyEmails: tercero.copyEmails ?? [],
            companyEmail: credentials.email,
            historyId,
            invoiceXml,
            cufe: createdCufe,
            documentKind: kind,
            purchaseOrder: order ?? undefined,
          });
          emailSent = true;
          } catch {
            emailWarning = 'El documento fue creado correctamente, pero no se pudo confirmar el envio del correo. Puedes reintentar desde Visualizar → Enviar correo. No vuelvas a crear el documento.';
          }

          return {
            success: true,
            noteDocumentCredit,
            emailSent,
            ...(emailWarning ? { emailWarning } : {}),
            invoice: {
              historyId,
              id: createdId,
              number: createdNumber,
              consecutive: createdConsecutive,
              prefix: numbering.prefix,
              date: issueDate,
              cufe: createdCufe,
            },
          };
    } catch (error) {
      if (reservedDraft && request.draftId) {
        try { await this.draftNumbering.fail(companyId, kind, request.draftId, providerAttempted && !(error instanceof JarvisDocumentRejectionException)); }
        catch (reservationError) { this.logger.error('No se pudo actualizar el estado de la reserva del borrador.', reservationError); }
      }
      this.logger.error(
        `[companyId=${companyId}] Error al enviar ${documentLabel} a NextPyme`,
        error instanceof Error ? error.stack : String(error),
      );

      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof BadGatewayException ||
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      throw new BadGatewayException(
        error instanceof Error
          ? error.message
          : `Error inesperado al crear ${documentLabel}.`,
      );
    }
  }

  /**
   * El documento ya está en la DIAN: un fallo de correo no debe invitar a
   * reemitirlo. NextPyme envía el ZIP al cliente del documento; el correo
   * de la empresa va en copia.
   */
  private async sendIssuedDocumentEmail(input: {
    emailData: JarvisDocumentEmailData;
    companyId: string;
    documentLabel: string;
    token: string;
    prefix: string;
    number: number;
    customerEmail?: string | null;
    copyEmails?: string[];
    companyEmail?: string | null;
    historyId?: string;
    invoiceXml?: string | null;
    cufe?: string | null;
    documentKind?: string | null;
    purchaseOrder?: import('./dto/create-jarvis-invoice.dto').JarvisPurchaseOrderDto;
  }): Promise<void> {
    const prefix = input.prefix?.trim();
    if (!prefix) {
      this.logger.warn(
        `[companyId=${input.companyId}] ${input.documentLabel} ${input.number} sin prefijo; no se envió correo.`,
      );
      throw new BadGatewayException('Falta el prefijo para enviar el correo.');
    }
    const copies = (input.copyEmails ?? []).map(usableEmail).filter((email): email is string => Boolean(email));
    const customerEmail = usableEmail(input.customerEmail) ?? copies[0];
    const companyEmail = usableEmail(input.companyEmail);
    const ccList = [...new Set([...copies, ...(companyEmail ? [companyEmail] : [])])]
      .filter(email => email !== customerEmail).map(email => ({ email }));
    const graphic = await this.invoicePdf.renderGraphicBase64({
      companyId: input.companyId,
      historyId: input.historyId,
      invoiceXml: input.invoiceXml,
      cufe: input.cufe,
      documentKind: input.documentKind,
      purchaseOrder: input.purchaseOrder,
      token: input.token,
    });
    try {
      const response = await this.nextPymeApiClient.sendDocumentEmail(
        {
          prefix,
          number: String(input.number),
          base64graphicrepresentation: graphic,
          showacceptrejectbuttons: false,
          ...buildJarvisDocumentEmail(input.emailData),
          send_email_cc_list_as_email_cc: ccList.length > 0,
          ...(customerEmail ? { alternate_email: customerEmail } : {}),
          ...(ccList.length > 0 ? { email_cc_list: ccList } : {}),
        },
        input.token,
      );
      if (response.success === false) throw new BadGatewayException('El proveedor no confirmó el envío del correo.');
      if (input.historyId && customerEmail) {
        try {
          await this.invoicePdf.recordEmailDelivery(input.companyId, input.historyId, [customerEmail, ...ccList.map(copy => copy.email)]);
        } catch {
          this.logger.warn(`[companyId=${input.companyId}] Correo enviado; no se pudo registrar su historial.`);
        }
      }
    } catch (error) {
      this.logger.warn(
        `[companyId=${input.companyId}] ${input.documentLabel} ${prefix}${input.number} emitido, pero NextPyme no envió el correo: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }
}

function usableEmail(value: string | null | undefined): string | undefined {
  const email = value?.trim().toLowerCase();
  if (
    !email ||
    email === 'sin-email@example.com' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return undefined;
  }
  return email;
}
