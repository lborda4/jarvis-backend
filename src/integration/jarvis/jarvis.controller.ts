import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { withBillingOperation } from './helpers/jarvis-billing-operation';
import { JarvisDashboardService } from './jarvis-dashboard.service';
import { JarvisRadianService } from './jarvis-radian.service';
import { JarvisInvoicePdfService } from './jarvis-invoice-pdf.service';
import { ParseUUIDPipe } from '@nestjs/common';
import { JarvisPaymentMethodsService } from './jarvis-payment-methods.service';
import { SaveJarvisPaymentMethodDto } from './dto/jarvis-payment-method.dto';
import { JarvisResolutionKind } from './enums/jarvis-resolution-kind.enum';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { getAuthenticatedCompanyId } from '../../auth/helpers/authenticated-company.helper';
import { JarvisCredentialsStatusResponseDto, JarvisSubscriptionStatusDto } from './dto/jarvis-credentials-status.dto';
import {
  CreateJarvisSupportDocumentRequestDto,
  CreateJarvisSupportDocumentResponseDto,
  CreateManualJarvisSupportDocumentRequestDto,
  CreateManualJarvisSupportDocumentResponseDto,
  JarvisCatalogsResponseDto,
} from './dto/create-jarvis-support-document.dto';
import {
  CreateJarvisInvoiceRequestDto,
  CreateJarvisInvoiceResponseDto,
} from './dto/create-jarvis-invoice.dto';
import {
  CreateJarvisTercerosBulkRequestDto,
  CreateJarvisTercerosBulkResponseDto,
  CreateJarvisTerceroRequestDto,
  CreateJarvisTerceroResponseDto,
  JarvisTercerosListResponseDto,
  ListJarvisMunicipalitiesResponseDto,
  ListJarvisTypeLiabilitiesResponseDto,
  ListJarvisTypeRegimesResponseDto,
  ListPendingJarvisSuppliersResponseDto,
  LookupJarvisTerceroNitRequestDto,
  LookupJarvisTerceroNitResponseDto,
} from './dto/jarvis-tercero.dto';
import {
  ListJarvisAvailableResolutionsResponseDto,
  ParseJarvisResolutionResponseDto,
  ParseJarvisResolutionUploadDto,
  SaveJarvisResolutionRequestDto,
  SaveJarvisResolutionResponseDto,
} from './dto/jarvis-resolution.dto';
import {
  SaveJarvisCredentialsRequestDto,
  SaveJarvisCredentialsResponseDto,
} from './dto/save-jarvis-credentials.dto';
import {
  CreateJarvisTaxRequestDto,
  CreateJarvisTaxResponseDto,
  DeleteJarvisTaxResponseDto,
  JarvisTaxesListResponseDto,
  UpdateJarvisTaxRequestDto,
  UpdateJarvisTaxResponseDto,
} from './dto/jarvis-tax.dto';
import { JarvisDocumentPreparationService } from './jarvis-document-preparation.service';
import { JarvisInvoiceHistoryService } from './jarvis-invoice-history.service';
import { JarvisInvoiceSendService } from './jarvis-invoice-send.service';
import { JarvisResolutionParserService } from './jarvis-resolution-parser.service';
import { JarvisSetupService } from './jarvis-setup.service';
import { JarvisSupportDocumentSendService } from './jarvis-support-document-send.service';
import { JarvisTaxesService } from './jarvis-taxes.service';
import { JarvisTercerosService } from './jarvis-terceros.service';

@ApiTags('integrations/jarvis')
@Controller('integrations/jarvis')
export class JarvisController {
  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthenticatedUser, @Query('month') month?: string) {
    return this.dashboardService.summary(getAuthenticatedCompanyId(user), month);
  }

  constructor(
    private readonly billingDataSource: DataSource,
    private readonly dashboardService: JarvisDashboardService,
    private readonly radian: JarvisRadianService,
    private readonly invoicePdf: JarvisInvoicePdfService,
    private readonly paymentMethodsService: JarvisPaymentMethodsService,
    private readonly jarvisSetupService: JarvisSetupService,
    private readonly jarvisTercerosService: JarvisTercerosService,
    private readonly jarvisSupportDocumentSendService: JarvisSupportDocumentSendService,
    private readonly jarvisInvoiceSendService: JarvisInvoiceSendService,
    private readonly jarvisInvoiceHistoryService: JarvisInvoiceHistoryService,
    private readonly jarvisDocumentPreparationService: JarvisDocumentPreparationService,
    private readonly jarvisResolutionParserService: JarvisResolutionParserService,
    private readonly jarvisTaxesService: JarvisTaxesService,
  ) {}

  @Post('radian/note-eligibility')
  @ApiOperation({ summary: 'Verificar en NextPyme la aceptación RADIAN antes de crear una nota.' })
  noteEligibility(@CurrentUser() user: AuthenticatedUser, @Body() request: { cufe: string }) {
    return this.radian.noteEligibility(getAuthenticatedCompanyId(user), request?.cufe);
  }

  @Post('radian/invoice')
  @ApiOperation({ summary: 'Consultar una factura recibida por CUFE para RADIAN.' })
  lookupRadianInvoice(@CurrentUser() user: AuthenticatedUser, @Body() request: { cufe: string }) {
    return this.radian.lookup(getAuthenticatedCompanyId(user), request?.cufe);
  }

  @Post('radian/events')
  @ApiOperation({ summary: 'Enviar un evento RADIAN de una factura recibida por CUFE.' })
  sendRadianEvent(@CurrentUser() user: AuthenticatedUser, @Body() request: { cufe?: string; eventId?: number; typeRejectionId?: number }) {
    return this.radian.send(getAuthenticatedCompanyId(user), request);
  }

  @Get('radian/invoices/:cufe/events')
  getRadianEvents(@CurrentUser() user: AuthenticatedUser, @Param('cufe') cufe: string) {
    return this.radian.history(getAuthenticatedCompanyId(user), cufe);
  }

  @Get('radian/invoices')
  listRadianInvoices(@CurrentUser() user: AuthenticatedUser, @Query('cursor') cursor?: string) {
    return this.radian.listInvoices(getAuthenticatedCompanyId(user), cursor);
  }

  @Post('credentials')
  @ApiOperation({
    summary: 'Guardar configuración inicial Jarvis',
    description:
      'Persiste razón social, nombre comercial, tipo de régimen, régimen IVA, responsabilidad tributaria y actividad económica en integrations.credentials.',
  })
  saveCredentials(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: SaveJarvisCredentialsRequestDto,
  ): Promise<SaveJarvisCredentialsResponseDto> {
    return this.jarvisSetupService.saveCredentials(
      request,
      getAuthenticatedCompanyId(user),
      user.userId,
    );
  }

  @Get('subscription/status')
  @ApiOperation({ summary: 'Consultar el cupo de JARVIS sin consultar resoluciones ni catálogos externos.' })
  getSubscriptionStatus(@CurrentUser() user: AuthenticatedUser): Promise<JarvisSubscriptionStatusDto> {
    return this.jarvisSetupService.getSubscriptionStatus(getAuthenticatedCompanyId(user));
  }

  @Get('credentials/status')
  @ApiOperation({
    summary: 'Estado de configuración Jarvis',
    description:
      'Indica si la empresa activa ya completó la configuración inicial de Jarvis.',
  })
  getCredentialsStatus(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<JarvisCredentialsStatusResponseDto> {
    return this.jarvisSetupService.getCredentialsStatus(
      getAuthenticatedCompanyId(user),
    );
  }

  @Post('resolutions/parse')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: ParseJarvisResolutionUploadDto })
  @ApiOperation({
    summary: 'Extraer datos de una resolución DIAN',
    description:
      'Lee el PDF de autorización de numeración (factura electrónica o documento soporte) y autocompleta el formulario.',
  })
  async parseResolution(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<ParseJarvisResolutionResponseDto> {
    return this.jarvisResolutionParserService.parse(file);
  }

  @Get('resolutions/available')
  @ApiOperation({
    summary: 'Resoluciones DIAN habilitadas',
    description:
      'Consulta en NextPyme las resoluciones vigentes de la empresa para elegir cuál usar en factura electrónica y en documento soporte.',
  })
  listAvailableResolutions(@CurrentUser() user: AuthenticatedUser): Promise<ListJarvisAvailableResolutionsResponseDto> {
    return this.jarvisSetupService.listAvailableResolutions(getAuthenticatedCompanyId(user));
  }

  @Post('resolutions')
  @ApiOperation({
    summary: 'Guardar resolución DIAN de Jarvis',
    description:
      'PUT /config/resolution en NextPyme con el rango elegido y, si responde bien, persiste la numeración automática desde el Desde del rango.',
  })
  saveResolution(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: SaveJarvisResolutionRequestDto,
  ): Promise<SaveJarvisResolutionResponseDto> {
    const companyId = getAuthenticatedCompanyId(user);
    return withBillingOperation(this.billingDataSource, companyId, 'configure', async () => {
      const [state] = await this.billingDataSource.query('SELECT configuration FROM jarvis_billing_environments WHERE company_id=$1', [companyId]);
      if (state?.configuration?.pending || (request.kind === JarvisResolutionKind.ELECTRONIC_INVOICE && state?.configuration?.current === 2))
        throw new ConflictException('Completa el cambio a producción desde Pruebas/producción facturación antes de cambiar la resolución.');
      return this.jarvisSetupService.saveResolution(request, companyId);
    });
  }

  @Get('catalogs/credit-note-discrepancy-responses')
  @ApiOperation({ summary: 'Motivos de nota credito y nota de ajuste desde credit_note_discrepancy_responses' })
  listCreditNoteReasons(@CurrentUser() user: AuthenticatedUser) {
    return this.jarvisSupportDocumentSendService.listNoteDiscrepancyResponses(getAuthenticatedCompanyId(user), 'credit');
  }

  @Get('catalogs/debit-note-discrepancy-responses')
  @ApiOperation({ summary: 'Motivos de nota debito desde debit_note_discrepancy_responses' })
  listDebitNoteReasons(@CurrentUser() user: AuthenticatedUser) {
    return this.jarvisSupportDocumentSendService.listNoteDiscrepancyResponses(getAuthenticatedCompanyId(user), 'debit');
  }
  @Get('catalogs/type-rejections')
  @ApiOperation({ summary: 'Motivos de reclamo RADIAN desde la tabla maestra type_rejections' })
  listTypeRejections(@CurrentUser() user: AuthenticatedUser) {
    return this.jarvisSupportDocumentSendService.listTypeRejections(getAuthenticatedCompanyId(user));
  }

  @Get('catalogs')
  @ApiOperation({
    summary: 'Catálogos NextPyme para documento soporte',
    description:
      'Devuelve impuestos, medios de pago y formas de pago desde las tablas maestras de NextPyme.',
  })
  listCatalogs(@CurrentUser() user: AuthenticatedUser): Promise<JarvisCatalogsResponseDto> {
    return this.jarvisSupportDocumentSendService.listCatalogs(getAuthenticatedCompanyId(user));
  }

  @Get('terceros')
  @ApiOperation({
    summary: 'Listar terceros Jarvis',
    description:
      'Devuelve los terceros creados para la empresa activa con integración Jarvis.',
  })
  listTerceros(
    @CurrentUser() user: AuthenticatedUser,
    @Query('search') search?: string,
  ): Promise<JarvisTercerosListResponseDto> {
    return this.jarvisTercerosService.list(
      getAuthenticatedCompanyId(user),
      search,
    );
  }

  @Get('terceros/payment-methods')
  @ApiOperation({ summary: 'Listar Efectivo y Consignación bancaria desde payment_methods de NextPyme' })
  listTerceroPaymentMethods(@CurrentUser() user: AuthenticatedUser) {
    return this.jarvisTercerosService.listPaymentMethods(getAuthenticatedCompanyId(user));
  }

  @Get('terceros/document-identifications')
  listTerceroDocumentIdentifications(@CurrentUser() user: AuthenticatedUser) {
    return this.jarvisTercerosService.listDocumentIdentifications(getAuthenticatedCompanyId(user));
  }
  @Get('terceros/type-liabilities')
  @ApiOperation({
    summary: 'Listar tipos de responsabilidad (NextPyme)',
    description:
      'Devuelve la tabla maestra type_liabilities de NextPyme para el desplegable al crear un tercero. El valor por defecto es R-99-PN (id 117).',
  })
  listTerceroTypeLiabilities(@CurrentUser() user: AuthenticatedUser): Promise<ListJarvisTypeLiabilitiesResponseDto> {
    return this.jarvisTercerosService.listTypeLiabilities(getAuthenticatedCompanyId(user));
  }

  @Get('terceros/municipalities')
  @ApiOperation({
    summary: 'Listar municipios (NextPyme)',
    description:
      'Devuelve la tabla maestra municipalities de NextPyme para el desplegable al crear un tercero.',
  })
  listTerceroMunicipalities(@CurrentUser() user: AuthenticatedUser): Promise<ListJarvisMunicipalitiesResponseDto> {
    return this.jarvisTercerosService.listMunicipalities(getAuthenticatedCompanyId(user));
  }

  @Get('terceros/type-regimes')
  @ApiOperation({
    summary: 'Listar tipos de régimen (NextPyme)',
    description:
      'Devuelve la tabla maestra type_regime de NextPyme para el desplegable al crear un tercero. El valor por defecto es id 2 (No Responsable de IVA).',
  })
  listTerceroTypeRegimes(@CurrentUser() user: AuthenticatedUser): Promise<ListJarvisTypeRegimesResponseDto> {
    return this.jarvisTercerosService.listTypeRegimes(getAuthenticatedCompanyId(user));
  }

  @Post('terceros/lookup-nit')
  @ApiOperation({
    summary: 'Consultar tercero por documento en NextPyme',
    description:
      'Resuelve el tipo de documento en el catálogo de NextPyme y consulta RUT/RUES para autocompletar el formulario.',
  })
  lookupTerceroNit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: LookupJarvisTerceroNitRequestDto,
  ): Promise<LookupJarvisTerceroNitResponseDto> {
    return this.jarvisTercerosService.lookupNit(
      getAuthenticatedCompanyId(user),
      request.document_type,
      request.identification_number,
      request.type_document_identification_id,
    );
  }

  @Get('terceros/pending')
  @ApiOperation({
    summary: 'Listar proveedores pendientes de crear como tercero',
    description:
      'Un candidato por cada proveedor distinto (NIT + tipo de documento) que aparece en documentos con estado "Requiere proveedor", enriquecido con la consulta a NextPyme — para el modal de creación masiva de terceros.',
  })
  listPendingTerceros(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ListPendingJarvisSuppliersResponseDto> {
    return this.jarvisTercerosService.listPendingSuppliers(
      getAuthenticatedCompanyId(user),
    );
  }

  @Post('terceros/bulk')
  @ApiOperation({
    summary: 'Crear terceros Jarvis en lote',
    description:
      'Crea varios terceros de una sola vez (modal de creación masiva) y reanuda la preparación de los documentos pendientes de cada proveedor creado.',
  })
  createTercerosBulk(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateJarvisTercerosBulkRequestDto,
  ): Promise<CreateJarvisTercerosBulkResponseDto> {
    return this.jarvisTercerosService.createBulk(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Patch('terceros/:id')
  updateTercero(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() request: CreateJarvisTerceroRequestDto) {
    return this.jarvisTercerosService.update(id, request, getAuthenticatedCompanyId(user));
  }

  @Delete('terceros/:id')
  removeTercero(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jarvisTercerosService.remove(id, getAuthenticatedCompanyId(user));
  }

  @Post('terceros')
  @ApiOperation({
    summary: 'Crear tercero Jarvis',
    description:
      'Crea un tercero asociado a la integración Jarvis de la empresa activa.',
  })
  createTercero(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateJarvisTerceroRequestDto,
  ): Promise<CreateJarvisTerceroResponseDto> {
    return this.jarvisTercerosService.create(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Post('support-documents')
  @ApiOperation({
    summary: 'Enviar documento soporte a DIAN vía NextPyme',
    description:
      'Construye el payload UBL de documento soporte y lo emite con NextPyme supportDocument.create.',
  })
  createSupportDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateJarvisSupportDocumentRequestDto,
  ): Promise<CreateJarvisSupportDocumentResponseDto> {
    return this.jarvisSupportDocumentSendService.sendSupportDocument(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Post('support-documents/manual')
  @ApiOperation({
    summary: 'Crear documento soporte individual',
    description:
      'Crea un Documento Soporte desde el formulario uno a uno. Con send=true también lo emite en NextPyme/DIAN.',
  })
  createManualSupportDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateManualJarvisSupportDocumentRequestDto,
  ): Promise<CreateManualJarvisSupportDocumentResponseDto> {
    return this.jarvisSupportDocumentSendService.createManualSupportDocument(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Get('support-documents')
  @ApiOperation({ summary: 'Historial de documentos soporte enviados de la empresa activa.' })
  listSupportDocuments(@CurrentUser() user: AuthenticatedUser, @Query('search') search?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page?: string) {
    return this.jarvisInvoiceHistoryService.list(getAuthenticatedCompanyId(user), { search, from, to, page }, JarvisResolutionKind.SUPPORT_DOCUMENT);
  }

  @Get('support-documents/:id')
  @ApiOperation({ summary: 'Detalle de un documento soporte enviado, para precargar la nota de ajuste.' })
  getSupportDocumentDetail(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jarvisInvoiceHistoryService.detail(getAuthenticatedCompanyId(user), id, JarvisResolutionKind.SUPPORT_DOCUMENT);
  }

  @Post('support-documents/issue')
  @ApiOperation({ summary: 'Crear y enviar documento soporte individual.' })
  issueSupportDocument(@CurrentUser() user: AuthenticatedUser, @Body() request: CreateJarvisInvoiceRequestDto): Promise<CreateJarvisInvoiceResponseDto> {
    return this.jarvisInvoiceSendService.createAndSendInvoice(request, getAuthenticatedCompanyId(user), JarvisResolutionKind.SUPPORT_DOCUMENT);
  }

  @Get('support-credit-notes')
  @ApiOperation({ summary: 'Historial de notas de ajuste de documento soporte.' })
  listSupportCreditNotes(@CurrentUser() user: AuthenticatedUser, @Query('search') search?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page?: string) {
    return this.jarvisInvoiceHistoryService.list(getAuthenticatedCompanyId(user), { search, from, to, page }, JarvisResolutionKind.SUPPORT_CREDIT_NOTE);
  }

  @Post('support-credit-notes')
  @ApiOperation({ summary: 'Crear y enviar nota de ajuste de documento soporte a NextPyme.' })
  createSupportCreditNote(@CurrentUser() user: AuthenticatedUser, @Body() request: CreateJarvisInvoiceRequestDto) {
    return this.jarvisInvoiceSendService.createAndSendInvoice(request, getAuthenticatedCompanyId(user), JarvisResolutionKind.SUPPORT_CREDIT_NOTE);
  }

  @Get('debit-notes')
  listDebitNotes(@CurrentUser() user: AuthenticatedUser, @Query('search') search?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page?: string) {
    return this.jarvisInvoiceHistoryService.list(getAuthenticatedCompanyId(user), { search, from, to, page }, JarvisResolutionKind.DEBIT_NOTE);
  }
  @Post('debit-notes')
  createDebitNote(@CurrentUser() user: AuthenticatedUser, @Body() request: CreateJarvisInvoiceRequestDto) {
    return this.jarvisInvoiceSendService.createAndSendInvoice(request, getAuthenticatedCompanyId(user), JarvisResolutionKind.DEBIT_NOTE);
  }

  @Get('credit-notes')
  listCreditNotes(@CurrentUser() user: AuthenticatedUser, @Query('search') search?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page?: string) {
    return this.jarvisInvoiceHistoryService.list(getAuthenticatedCompanyId(user), { search, from, to, page }, JarvisResolutionKind.CREDIT_NOTE);
  }

  @Post('credit-notes')
  createCreditNote(@CurrentUser() user: AuthenticatedUser, @Body() request: CreateJarvisInvoiceRequestDto) {
    return this.jarvisInvoiceSendService.createAndSendInvoice(request, getAuthenticatedCompanyId(user), JarvisResolutionKind.CREDIT_NOTE);
  }

  @Post('invoices/:id/send-email')
  @ApiOperation({ summary: 'Reenviar por correo un documento Jarvis emitido.' })
  sendInvoiceEmail(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() request: { recipientEmail?: string; recipientCopyEmails?: string[]; additionalEmails?: string[]; message?: string; includeAttachment?: boolean }) {
    return this.invoicePdf.sendEmail(getAuthenticatedCompanyId(user), id, request);
  }

  @Get('invoices/:id/xml')
  @ApiOperation({ summary: 'Descargar el XML de una factura de venta emitida.' })
  async downloadInvoiceXml(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const file = await this.invoicePdf.downloadInvoiceXml(getAuthenticatedCompanyId(user), id);
    return new StreamableFile(file.buffer, { type: 'application/xml', length: file.buffer.length, disposition: `attachment; filename="${file.filename}"` });
  }

  @Get('invoices/:id/adjustments')
  @ApiOperation({ summary: 'Notas emitidas asociadas a una factura o documento soporte de la empresa activa.' })
  getInvoiceAdjustments(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jarvisInvoiceHistoryService.adjustments(getAuthenticatedCompanyId(user), id);
  }

  @Get('invoices/:id/pdf-data')
  @ApiOperation({ summary: 'Datos para el PDF de un documento Jarvis emitido (factura, DS, NC, ND o nota de ajuste).' })
  getInvoicePdfData(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoicePdf.getData(getAuthenticatedCompanyId(user), id);
  }
  @Get('invoices/:id')
  getInvoiceDetail(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jarvisInvoiceHistoryService.detail(getAuthenticatedCompanyId(user), id);
  }

  @Get('invoices')
  @ApiOperation({ summary: 'Historial de facturas de venta enviadas de la empresa activa.' })
  listInvoices(@CurrentUser() user: AuthenticatedUser, @Query('search') search?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('page') page?: string, @Query('number') number?: string) {
    return this.jarvisInvoiceHistoryService.list(getAuthenticatedCompanyId(user), { search, from, to, page, number });
  }

  @Post('invoices')
  @ApiOperation({
    summary: 'Crear y enviar factura de venta',
    description:
      'Construye el payload UBL de factura electrónica de venta y la emite de una vez con NextPyme invoice.create.',
  })
  createInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateJarvisInvoiceRequestDto,
  ): Promise<CreateJarvisInvoiceResponseDto> {
    return this.jarvisInvoiceSendService.createAndSendInvoice(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Post('documents/prepare')
  @ApiOperation({
    summary: 'Preparar documentos soporte Jarvis en lote',
    description:
      'Valida existencia de terceros y deja los documentos listos para envío (sin cuenta contable).',
  })
  prepareDocuments(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { documentIds: string[] },
  ): { accepted: boolean } {
    this.jarvisDocumentPreparationService.prepareDocumentsInBackground(
      body.documentIds ?? [],
      getAuthenticatedCompanyId(user),
    );

    return { accepted: true };
  }

  @Post('documents/resume')
  @ApiOperation({
    summary: 'Reanudar preparación de un documento soporte Jarvis',
  })
  resumeDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { documentId: string },
  ) {
    return this.jarvisDocumentPreparationService.resume(
      body.documentId,
      getAuthenticatedCompanyId(user),
    );
  }

  @Get('taxes')
  @ApiOperation({
    summary: 'Listar impuestos y retenciones Jarvis',
    description:
      'Devuelve el catálogo de impuestos/retenciones de la empresa activa. `category` filtra IMPUESTO/RETENCION (las dos pestañas de la pantalla comparten la misma tabla).',
  })
  listTaxes(
    @CurrentUser() user: AuthenticatedUser,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('is_active') isActive?: string,
  ): Promise<JarvisTaxesListResponseDto> {
    return this.jarvisTaxesService.list(
      getAuthenticatedCompanyId(user),
      category,
      search,
      isActive === undefined ? undefined : isActive === 'true',
    );
  }

  @Post('taxes')
  @ApiOperation({
    summary: 'Crear impuesto o retención Jarvis',
  })
  createTax(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateJarvisTaxRequestDto,
  ): Promise<CreateJarvisTaxResponseDto> {
    return this.jarvisTaxesService.create(
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Patch('taxes/:id')
  @ApiOperation({
    summary: 'Actualizar impuesto o retención Jarvis',
  })
  updateTax(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() request: UpdateJarvisTaxRequestDto,
  ): Promise<UpdateJarvisTaxResponseDto> {
    return this.jarvisTaxesService.update(
      id,
      request,
      getAuthenticatedCompanyId(user),
    );
  }

  @Delete('taxes/:id')
  @ApiOperation({
    summary: 'Eliminar impuesto o retención Jarvis',
  })
  deleteTax(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<DeleteJarvisTaxResponseDto> {
    return this.jarvisTaxesService.remove(id, getAuthenticatedCompanyId(user));
  }

  @Get('payment-methods')
  listPaymentMethods(@CurrentUser() user: AuthenticatedUser) {
    return this.paymentMethodsService.list(getAuthenticatedCompanyId(user));
  }

  @Post('payment-methods')
  createPaymentMethod(@CurrentUser() user: AuthenticatedUser, @Body() request: SaveJarvisPaymentMethodDto) {
    return this.paymentMethodsService.save(getAuthenticatedCompanyId(user), request);
  }

  @Patch('payment-methods/:id')
  updatePaymentMethod(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() request: SaveJarvisPaymentMethodDto) {
    return this.paymentMethodsService.save(getAuthenticatedCompanyId(user), request, id);
  }

  @Delete('payment-methods/:id')
  deletePaymentMethod(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.paymentMethodsService.remove(getAuthenticatedCompanyId(user), id);
  }
}
