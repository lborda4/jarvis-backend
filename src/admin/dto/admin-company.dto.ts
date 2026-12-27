import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompanyPersonType } from '../../company/enums/company-person-type.enum';
import { ElectronicDocumentType } from '../../electronic-document/enums/electronic-document-type.enum';
import { IntegrationProvider } from '../../integration/enums/integration-provider.enum';
import { JarvisCredentialsSeedDto } from '../../integration/jarvis/dto/jarvis-credentials-seed.dto';
import { SubscriptionStatus } from '../../plan/enums/subscription-status.enum';
import type { JarvisModule } from '../../company/jarvis-modules';
import type { PlanCommercialTerms } from '../../plan/plan-commercial-terms';
import type { JarvisTopUp } from '../../plan/jarvis-top-ups';
import type { JarvisDocumentCycle, JarvisTopUpOperation } from '../../plan/jarvis-subscription';
import type { JarvisCertificateTerm } from '../../plan/jarvis-certificate-term';

export class UpdateCompanyJarvisModulesDto {
  @ApiProperty({ enum: ['BILLING', 'PAYROLL'], isArray: true })
  jarvisModules: JarvisModule[];
}

export { JarvisCredentialsSeedDto };

export class AdminCompanyResponsibleDto {
  @ApiProperty({ example: 'María García' })
  name: string;

  @ApiProperty({ example: '3001234567' })
  phone: string;

  @ApiProperty({ example: 'maria.garcia@empresa.com' })
  email: string;
}

export class AdminPlanDto {
  commissionClass?: 'BASIC' | 'PLUS' | 'PRO' | 'CUSTOM' | null;
  commissionPercentage?: number | null;
  salePriceCop?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Precio en COP, periodicidad y alcance del plan. No incluye recargas.' })
  commercialTerms: PlanCommercialTerms | null;

  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  code: string;

  @ApiProperty({ enum: IntegrationProvider })
  provider: IntegrationProvider;

  @ApiPropertyOptional({ nullable: true })
  documentLimit: number | null;

  @ApiProperty({
    enum: ElectronicDocumentType,
    isArray: true,
    example: [ElectronicDocumentType.SUPPORT_DOCUMENT],
  })
  includedDocumentTypes: ElectronicDocumentType[];
}

export class AdminIntegrationItemDto {
  @ApiPropertyOptional({ nullable: true, description: 'Período de cupo nuevo, independiente del historial anterior.' })
  jarvisDocumentCycle?: JarvisDocumentCycle | null;
  @ApiPropertyOptional({ nullable: true, description: 'Vigencia del certificado consultada al asignar un plan Jarvis o al completar fechas faltantes en seguimiento.' })
  jarvisCertificateTerm?: JarvisCertificateTerm | null;
  @ApiPropertyOptional({ description: 'Paquete inicial pendiente de asignar en NextPyme, incluida su reserva.' })
  pendingInitialDocuments?: number;
  @ApiPropertyOptional({ description: 'Historial de recargas acumulativas y su confirmación en NextPyme.' })
  topUpOperations?: JarvisTopUpOperation[];
  @ApiPropertyOptional({ description: 'Recargas comerciales elegidas y sus precios, separadas del plan.' })
  commercialTopUps?: JarvisTopUp[];

  @ApiPropertyOptional({ description: 'Cupo actual calculado con el consumo del plan. remaining null significa sin límite.' })
  documentQuota?: { documentLimit: number | null; documentsUsed: number; remaining: number | null };

  @ApiProperty()
  id: string;

  @ApiProperty({ enum: IntegrationProvider })
  provider: IntegrationProvider;

  @ApiProperty()
  active: boolean;

  @ApiPropertyOptional({ enum: SubscriptionStatus, nullable: true })
  subscriptionStatus: SubscriptionStatus | null;

  @ApiPropertyOptional({ nullable: true })
  subscriptionStartedAt: string | null;

  @ApiProperty({
    enum: ElectronicDocumentType,
    isArray: true,
    example: [ElectronicDocumentType.SUPPORT_DOCUMENT],
  })
  includedDocumentTypes: ElectronicDocumentType[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Cupos manuales SIIGO por tipo (null = ilimitado). Solo aplica a Siigo.',
    example: { PURCHASE_INVOICE: 100, SUPPORT_DOCUMENT: 50 },
  })
  documentLimits?: Partial<
    Record<ElectronicDocumentType, number | null>
  > | null;

  @ApiPropertyOptional({ type: AdminPlanDto, nullable: true })
  plan: AdminPlanDto | null;
}

export class AdminCompanyListItemDto {
  @ApiPropertyOptional()
  isDemo?: boolean;
  @ApiPropertyOptional({ nullable: true, enum: ['VERIFY_PAYMENT', 'PAID', 'ACTIVE'] })
  clientStatus?: 'VERIFY_PAYMENT' | 'PAID' | 'ACTIVE' | null;

  advisorId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  registrationEmail?: string | null;
  @ApiProperty({ enum: ['BILLING', 'PAYROLL'], isArray: true })
  jarvisModules: JarvisModule[];
  @ApiPropertyOptional({
    nullable: true,
    description: 'Correo de la primera cuenta activa de usuario vinculada a la empresa.',
  })
  email?: string | null;

  @ApiPropertyOptional({ nullable: true })
  commercial?: string | null;
  @ApiPropertyOptional({ enum: ['MONTHLY', 'ANNUAL'], nullable: true })
  billingCycle?: 'MONTHLY' | 'ANNUAL' | null;
  @ApiPropertyOptional({ minimum: 1, maximum: 1200, nullable: true })
  billingMonths?: number | null;
  @ApiPropertyOptional({ nullable: true })
  subscriptionDueDate?: string | null;
  @ApiPropertyOptional({ nullable: true })
  trackingPeriodStart?: string | null;
  @ApiPropertyOptional({ nullable: true })
  trackingLastPaidAt?: string | null;

  @ApiProperty()
  id: string;

  @ApiProperty()
  nit: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'A qué se dedica la empresa. Se envía a la IA al clasificar facturas de compra.',
    example: 'Comercializadora de elementos de aseo y cafetería.',
  })
  description: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  aiRules?: string[];

  @ApiPropertyOptional({ enum: CompanyPersonType, nullable: true })
  personType: CompanyPersonType | null;

  @ApiPropertyOptional({ type: AdminCompanyResponsibleDto, nullable: true })
  responsible: AdminCompanyResponsibleDto | null;

  @ApiProperty()
  createdAt: string;

  @ApiProperty({
    description:
      'Código que deben ingresar los nuevos usuarios junto con el NIT para vincularse a esta empresa.',
    example: 'AB3DEFGH2K',
  })
  inviteCode: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Token Bearer propio de la empresa para NextPyme. Si es null, no se pueden consultar documentos en NextPyme.',
  })
  nextPymeToken: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Clave técnica DIAN persistida en integrations.credentials.technical_key.',
    example: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
  })
  technicalKey: string | null;

  @ApiPropertyOptional({ nullable: true })
  idSoftware?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Código DANE de la ciudad de la empresa. Se usa como default de ciudad al crear un tercero en SIIGO cuando el proveedor no trae dirección propia.',
    example: '11001',
  })
  cityCode: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Bogotá, D.C.' })
  cityName: string | null;

  @ApiProperty({ type: [AdminIntegrationItemDto] })
  integrations: AdminIntegrationItemDto[];
}

export class CreateAdminCompanyRequestDto {
  @ApiPropertyOptional({ type: [String], enum: ['MEKANO_TEMPLATE'], description: 'Planes adicionales independientes de las integraciones.' })
  addonCodes?: string[];
  @ApiProperty({ description: 'Correo que recibirá el enlace de creación de usuario.' })
  registrationEmail?: string;
  @ApiPropertyOptional({ enum: ['BILLING', 'PAYROLL'], isArray: true })
  jarvisModules?: JarvisModule[];
  @ApiPropertyOptional({ maxLength: 120 })
  commercial?: string;
  @ApiPropertyOptional({ enum: ['MONTHLY', 'ANNUAL'], default: 'MONTHLY' })
  billingCycle?: 'MONTHLY' | 'ANNUAL';
  @ApiPropertyOptional({ minimum: 1, maximum: 1200, default: 1 })
  billingMonths?: number;

  @ApiProperty({ example: '900123456' })
  nit: string;

  @ApiProperty({ example: 'Empresa Demo SAS' })
  name: string;

  @ApiPropertyOptional({
    description:
      'A qué se dedica la empresa (rubro, actividad). Se usa en los prompts de IA.',
    example: 'Comercializadora de elementos de aseo y cafetería.',
  })
  description?: string;

  @ApiProperty({
    enum: CompanyPersonType,
    description: 'Tipo de contribuyente según el RUT.',
  })
  personType: CompanyPersonType;

  @ApiPropertyOptional({
    type: AdminCompanyResponsibleDto,
    description: 'Persona a cargo (opcional).',
  })
  responsible?: AdminCompanyResponsibleDto;

  @ApiProperty({
    enum: IntegrationProvider,
    isArray: true,
    example: [IntegrationProvider.SIIGO, IntegrationProvider.JARVIS],
  })
  integrations: IntegrationProvider[];

  @ApiProperty({
    example: '11111111-1111-4111-8111-111111111102',
    description:
      'Plan asignado a la integración SIIGO (requerido si SIIGO está seleccionado).',
  })
  siigoPlanId?: string;

  @ApiPropertyOptional({
    example: '21111111-1111-4111-8111-111111111102',
    description:
      'Plan asignado a la integración Jarvis (requerido si Jarvis está seleccionado).',
  })
  jarvisPlanId?: string;

  @ApiPropertyOptional({ type: [String], description: 'Recargas acumulables de documentos y/o empleados. Cada codigo se selecciona una vez.' })
  jarvisTopUpCodes?: string[];

  @ApiPropertyOptional({
    enum: ElectronicDocumentType,
    isArray: true,
    example: [ElectronicDocumentType.SUPPORT_DOCUMENT],
    description:
      'Tipos de documento habilitados. Si se omite, se usan los del plan.',
  })
  includedDocumentTypes?: ElectronicDocumentType[];

  @ApiPropertyOptional({
    type: JarvisCredentialsSeedDto,
    description:
      'Datos tributarios extraídos del RUT para prellenar la configuración Jarvis.',
  })
  jarvisCredentials?: JarvisCredentialsSeedDto;

  @ApiPropertyOptional({
    description: 'Código DANE de la ciudad de la empresa.',
    example: '11001',
  })
  cityCode?: string;

  @ApiPropertyOptional({ example: 'Bogotá, D.C.' })
  cityName?: string;

  @ApiPropertyOptional({
    description:
      'Token Bearer propio de la empresa para NextPyme. Sin token se crea solo en Jarvis y el paquete inicial queda pendiente de asignación desde la recarga.',
  })
  nextPymeToken?: string;

  @ApiPropertyOptional({
    description:
      'Clave técnica DIAN. Se guarda en integrations.credentials.technical_key.',
    example: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
  })
  technicalKey?: string;
}

export class UpdateIntegrationSubscriptionRequestDto {
  @ApiPropertyOptional({ type: [String], description: 'Recargas seleccionadas. Un arreglo vacío las quita; solo aplica a Jarvis.' })
  topUpCodes?: string[];

  @ApiPropertyOptional({
    example: '11111111-1111-4111-8111-111111111102',
    description: 'Nuevo plan para la integración.',
  })
  planId?: string;

  @ApiPropertyOptional({
    enum: SubscriptionStatus,
    description: 'ACTIVE habilita servicios; SUSPENDED/CANCELLED los quita.',
  })
  subscriptionStatus?: SubscriptionStatus;

  @ApiPropertyOptional({
    enum: ElectronicDocumentType,
    isArray: true,
    description: 'Tipos de documento habilitados para esta integración.',
  })
  includedDocumentTypes?: ElectronicDocumentType[];

  @ApiPropertyOptional({
    description:
      'Si es true, reinicia la fecha de inicio de suscripción al asignar plan.',
  })
  restartSubscription?: boolean;
}

export class ApplyJarvisTopUpRequestDto {
  @ApiProperty({ description: 'Identificador estable de esta recarga. Reintentos con el mismo identificador no duplican documentos.' })
  operationId: string;

  @ApiProperty({ type: [String] })
  topUpCodes: string[];
}

export class UpdateSiigoDocumentQuotasRequestDto {
  @ApiPropertyOptional({
    nullable: true,
    example: 100,
    description:
      'Cupo de facturas de compra. null = ilimitado. 0 = bloqueado.',
  })
  purchaseInvoice?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 50,
    description:
      'Cupo de documentos soporte. null = ilimitado. 0 = bloqueado.',
  })
  supportDocument?: number | null;
}

export class UpdateSiigoDocumentQuotasResponseDto {
  @ApiProperty({ type: AdminIntegrationItemDto })
  integration: AdminIntegrationItemDto;
}

export class CreateAdminCompanyResponseDto {
  @ApiPropertyOptional({ description: 'Resultado de la asignación del cupo inicial en NextPyme. PENDING requiere vincular la empresa y asignar el paquete desde la recarga.' })
  nextPymePackage?: { status: 'ASSIGNED' | 'PENDING'; message: string };
  @ApiPropertyOptional()
  welcome?: { status: 'SENT' | 'FAILED'; message: string };
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class UpdateIntegrationSubscriptionResponseDto {
  @ApiPropertyOptional({ type: AdminCompanyListItemDto })
  company?: AdminCompanyListItemDto;

  @ApiProperty({ type: AdminIntegrationItemDto })
  integration: AdminIntegrationItemDto;
}

export class ApplyJarvisTopUpResponseDto extends UpdateIntegrationSubscriptionResponseDto {
  @ApiProperty()
  operation: JarvisTopUpOperation;
}

export class ListAdminCompaniesResponseDto {
  @ApiProperty({ type: [AdminCompanyListItemDto] })
  items: AdminCompanyListItemDto[];
}

export class ListAdminPlansResponseDto {
  @ApiProperty({ type: [AdminPlanDto] })
  items: AdminPlanDto[];
}

export class RegenerateCompanyInviteCodeResponseDto {
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class UpdateCompanyNextPymeTokenRequestDto {
  @ApiProperty({
    description:
      'Token Bearer propio de NextPyme para esta empresa. Enviar vacío/null elimina la vinculación. Guardar el token no asigna documentos; usa la recarga para asignar el paquete pendiente.',
    example: 'e7f162aab2e81ec13840102d744c31eb6504f5d7a94cc8ca5709acdcaef16c30',
  })
  nextPymeToken: string | null;
}

export class UpdateCompanyNextPymeTokenResponseDto {
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class UpdateCompanySoftwareRequestDto {
  @ApiProperty({ nullable: true, description: 'IDSoftware DIAN de la empresa.' })
  idSoftware: string | null;
}

export class UpdateCompanyTechnicalKeyRequestDto {
  @ApiProperty({
    nullable: true,
    description:
      'Clave técnica DIAN. Vacío/null la elimina de integrations.credentials.',
    example: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
  })
  technicalKey: string | null;
}

export class UpdateCompanyTechnicalKeyResponseDto {
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class UpdateCompanyCityRequestDto {
  @ApiPropertyOptional({
    description:
      'Código DANE de la ciudad. Enviar vacío/null para quitar la ciudad configurada.',
    example: '11001',
    nullable: true,
  })
  cityCode: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Bogotá, D.C.' })
  cityName: string | null;
}

export class UpdateCompanyCityResponseDto {
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class UpdateCompanyDescriptionRequestDto {
  @ApiPropertyOptional({
    nullable: true,
    description:
      'A qué se dedica la empresa. Enviar vacío/null para quitarla.',
    example: 'Comercializadora de elementos de aseo y cafetería.',
  })
  description: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  aiRules?: string[];
}

export class UpdateCompanyDescriptionResponseDto {
  @ApiProperty({ type: AdminCompanyListItemDto })
  company: AdminCompanyListItemDto;
}

export class AdminCityOptionDto {
  @ApiProperty({ description: 'Código DANE de la ciudad.', example: '11001' })
  code: string;

  @ApiProperty({ example: 'Bogotá, D.C.' })
  name: string;
}

export class ListAdminCitiesResponseDto {
  @ApiProperty({ type: [AdminCityOptionDto] })
  items: AdminCityOptionDto[];
}

export class LookupAdminCompanyNameResponseDto {
  @ApiPropertyOptional({
    nullable: true,
    example: 'Empresa Ejemplo SAS',
    description:
      'Razón social encontrada en el RUT/RUES de la DIAN. Null si no se encontró.',
  })
  name: string | null;
}

export class UpdateCompanyTrackingDto {
  @ApiPropertyOptional({ nullable: true, description: 'Último pago visto al abrir el seguimiento; evita registrar dos veces el mismo pago aunque el certificado no cambie.' })
  expectedLastPaidAt?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Período Jarvis visto al registrar el pago; evita renovar dos veces.' })
  expectedJarvisCycleId?: string | null;
  @ApiPropertyOptional({ description: 'Registrar el pago y renovar un período. Omitir o false al editar otros campos.' })
  paymentReceived?: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'Vencimiento visto por el administrador; impide registrar dos veces el mismo pago.' })
  expectedDueDate?: string | null;
  @ApiPropertyOptional({ maxLength: 120, nullable: true })
  commercial?: string | null;
  @ApiPropertyOptional({ enum: ['MONTHLY', 'ANNUAL'] })
  billingCycle?: 'MONTHLY' | 'ANNUAL';
  @ApiPropertyOptional({ minimum: 1, maximum: 1200 })
  billingMonths?: number;
}
