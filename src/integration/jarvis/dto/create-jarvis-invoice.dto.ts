import { JarvisDocumentExchangeRateDto } from './jarvis-document-exchange-rate.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CreateJarvisSupportDocumentPaymentDto,
  CreateJarvisSupportDocumentRetentionDto,
} from './create-jarvis-support-document.dto';

export class CreateJarvisInvoiceItemDto {
  @ApiPropertyOptional({ type: CreateJarvisSupportDocumentRetentionDto })
  retention?: CreateJarvisSupportDocumentRetentionDto;
  @ApiProperty({ example: 'Comisión por servicios' })
  description: string;

  @ApiProperty({ example: 1 })
  quantity: number;

  @ApiProperty({ example: 100000 })
  unitValue: number;

  @ApiPropertyOptional({ example: 0 })
  discount?: number;

  @ApiPropertyOptional({
    example: 19000,
    description: 'IVA u otro impuesto a cargo de la línea',
  })
  taxAmount?: number;

  @ApiPropertyOptional({ description: 'ID del tipo de impuesto en el catálogo de facturación; por defecto IVA.' })
  taxId?: number;

  @ApiPropertyOptional({ example: 'COMISION' })
  code?: string;

  @ApiPropertyOptional()
  notes?: string;
}

export class JarvisInvoicePaymentAllocationDto {
  methodId: string;
  methodName: string;
  nextpymeMethodId: number;
  negotiation: 'CASH' | 'CREDIT';
  amount: number;
}

export class JarvisPurchaseOrderDto {
  @ApiProperty({ example: 'OC-' })
  prefix: string;

  @ApiProperty({ example: '12345' })
  consecutive: string;

  @ApiProperty({ example: '2024-01-10' })
  issueDate: string;
}

export class CreateJarvisInvoiceRequestDto {
  @ApiPropertyOptional({ type: JarvisDocumentExchangeRateDto, description: 'Tasa aplicada y fecha para documento soporte en moneda extranjera.' })
  exchangeRate?: JarvisDocumentExchangeRateDto;
  @ApiPropertyOptional({ default: false, description: 'Solo documento soporte y nota de ajuste: proveedor no residente fiscal en Colombia. No depende del tipo de identificación.' })
  supportNonResident?: boolean;
  @ApiPropertyOptional({ description: 'Correo de envío para esta factura; no modifica el tercero.' })
  recipientEmail?: string;
  @ApiPropertyOptional({ description: 'Borrador de la empresa cuyo consecutivo reservado se debe emitir.' })
  draftId?: string;
  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 2147483647, description: 'Sucursal del tercero seleccionado en Jarvis.' })
  customerBranchCode?: number;
  @ApiPropertyOptional({ default: true, description: 'Incluir el enlace al archivo adjunto guardado en el correo inicial. Se incluye por defecto; false permite omitirlo expresamente.' })
  includeAttachmentInEmail?: boolean;
  @ApiPropertyOptional({ description: 'Borrador de esta empresa que contiene el adjunto interno.' })
  attachmentDraftId?: string;
  attachment?: import('../helpers/jarvis-invoice-attachment.helper').StoredInvoiceAttachment;
  @ApiPropertyOptional({ type: [JarvisInvoicePaymentAllocationDto], description: 'Distribución interna de pagos. No agrega campos al payload DIAN.' })
  paymentBreakdown?: JarvisInvoicePaymentAllocationDto[];
  @ApiPropertyOptional({ description: 'Vendedores internos de Jarvis. No se incluyen en el payload DIAN.' })
  sellerIds?: string[];
  sellers?: Array<{ id: string; name: string }>;
  @ApiPropertyOptional({ description: 'Consecutivo explícito de la nota crédito.' })
  number?: number;
  @ApiPropertyOptional({ description: 'Prefijo de la nota crédito enviado a NextPyme.' })
  prefix?: string;
  @ApiPropertyOptional()
  billingReference?: { number: string; uuid: string; issueDate: string };
  @ApiPropertyOptional({ type: JarvisPurchaseOrderDto, description: 'Orden de compra opcional para factura de venta.' })
  purchaseOrder?: JarvisPurchaseOrderDto;
  @ApiPropertyOptional()
  discrepancyResponseCode?: number;
  @ApiPropertyOptional()
  discrepancyResponseDescription?: string;
  @ApiPropertyOptional()
  seze?: string;
  @ApiPropertyOptional()
  sendmail?: boolean;
  @ApiPropertyOptional()
  sendmailtome?: boolean;

  @ApiProperty({ example: '2026-08-05' })
  issueDate: string;

  @ApiProperty({ example: 'NIT' })
  customerDocumentType: string;

  @ApiProperty({ example: '901249232' })
  customerIdentification: string;

  @ApiPropertyOptional({ example: 'Cliente Ejemplo SAS' })
  customerName?: string;

  @ApiPropertyOptional({
    example: 'COP',
    description: 'Código ISO de moneda (tabla maestra type_currencies)',
  })
  currency?: string;

  @ApiPropertyOptional()
  observations?: string;

  @ApiPropertyOptional({
    description: 'Texto libre para el encabezado de la representación gráfica',
  })
  headNote?: string;

  @ApiPropertyOptional({
    description:
      'Texto libre para el pie de página de la representación gráfica',
  })
  footNote?: string;

  @ApiProperty({ type: [CreateJarvisInvoiceItemDto] })
  items: CreateJarvisInvoiceItemDto[];

  @ApiPropertyOptional({
    example: 0,
    description: 'Descuento general a nivel de documento (no por ítem)',
  })
  discountAmount?: number;

  @ApiPropertyOptional({ type: [CreateJarvisSupportDocumentRetentionDto] })
  retentions?: CreateJarvisSupportDocumentRetentionDto[];

  @ApiPropertyOptional({ type: CreateJarvisSupportDocumentPaymentDto })
  payment?: CreateJarvisSupportDocumentPaymentDto;
}

export class CreateJarvisInvoiceResponseDto {
  @ApiPropertyOptional({ description: 'Confirma el envio del correo tras la aceptacion DIAN.' })
  emailSent?: boolean;
  @ApiPropertyOptional()
  emailWarning?: string;
  @ApiPropertyOptional()
  noteDocumentCredit?: string;

  @ApiProperty()
  success: boolean;

  @ApiProperty()
  invoice: {
    historyId?: string;
    id: string;
    number?: number | string;
    consecutive?: string;
    prefix?: string;
    date: string;
    cufe?: string | null;
  };
}
