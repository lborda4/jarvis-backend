import { CreateAdminPlanRequestDto, UpdateAdminPlanRequestDto } from './dto/admin-plan.dto';
import { AdminAssignPackageDto } from './dto/admin-package.dto';
import { UpdateCompanySoftwareRequestDto } from './dto/admin-company.dto';
import { UpdateCompanyJarvisModulesDto } from './dto/admin-company.dto';
import { UpdateCompanyTrackingDto } from './dto/admin-company.dto';
import { SaveAdminBoldCredentialsDto } from './dto/admin-bold-credentials.dto';
import {
  Delete,
  Put,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  ParseEnumPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { AdminService } from './admin.service';
import { RegistrationInvitationService } from '../auth/services/registration-invitation.service';
import {
  CreateAdminCompanyRequestDto,
  ApplyJarvisTopUpRequestDto,
  ApplyJarvisTopUpResponseDto,
  CreateAdminCompanyResponseDto,
  ListAdminCitiesResponseDto,
  ListAdminCompaniesResponseDto,
  ListAdminPlansResponseDto,
  LookupAdminCompanyNameResponseDto,
  RegenerateCompanyInviteCodeResponseDto,
  UpdateCompanyCityRequestDto,
  UpdateCompanyCityResponseDto,
  UpdateCompanyDescriptionRequestDto,
  UpdateCompanyDescriptionResponseDto,
  UpdateCompanyNextPymeTokenRequestDto,
  UpdateCompanyNextPymeTokenResponseDto,
  UpdateCompanyTechnicalKeyRequestDto,
  UpdateCompanyTechnicalKeyResponseDto,
  UpdateIntegrationSubscriptionRequestDto,
  UpdateIntegrationSubscriptionResponseDto,
  UpdateSiigoDocumentQuotasRequestDto,
  UpdateSiigoDocumentQuotasResponseDto,
} from './dto/admin-company.dto';
import { ParseRutResponseDto, ParseRutUploadDto } from './dto/parse-rut.dto';
import { AdminGuard } from './guards/admin.guard';
import { RutParserService } from './rut-parser.service';

@ApiTags('admin')
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  @Delete('companies/:companyId')
  @ApiOperation({ summary: 'Eliminar una empresa y todos sus datos guardados en Jarvis' })
  deleteCompany(@Param('companyId', ParseUUIDPipe) companyId: string, @Body() request: { confirmationNit?: string }) {
    return this.adminService.deleteCompany(companyId, request?.confirmationNit);
  }

  @Get('companies/:companyId/details')
  companyDetails(@Param('companyId') companyId: string) { return this.adminService.companyDetails(companyId); }

  @Post('companies/:companyId/comments')
  addCompanyComment(@Param('companyId') companyId: string, @Body() request: { text: string }) { return this.adminService.addCompanyComment(companyId, request?.text); }

  @Patch('companies/:companyId/profile')
  updateCompanyProfile(@Param('companyId') companyId: string, @Body() request: Parameters<AdminService['updateCompanyProfile']>[1]) { return this.adminService.updateCompanyProfile(companyId, request); }
  @Patch('companies/:companyId/jarvis-modules')
  @ApiOperation({ summary: 'Actualizar módulos de Jarvis de una empresa' })
  updateJarvisModules(@Param('companyId') companyId: string, @Body() request: UpdateCompanyJarvisModulesDto) {
    return this.adminService.updateJarvisModules(companyId, request?.jarvisModules);
  }

  @Post('companies/:companyId/integrations/:provider')
  @ApiOperation({ summary: 'Agregar una integracion sin desactivar las existentes' })
  addCompanyIntegration(
    @Param('companyId') companyId: string,
    @Param('provider', new ParseEnumPipe(IntegrationProvider)) provider: IntegrationProvider,
  ) {
    return this.adminService.addCompanyIntegration(companyId, provider);
  }
  @Patch('companies/:companyId/integrations/:provider/select')
  selectCompanyIntegration(
    @Param('companyId') companyId: string,
    @Param('provider', new ParseEnumPipe(IntegrationProvider)) provider: IntegrationProvider,
  ) {
    return this.adminService.selectCompanyIntegration(companyId, provider);
  }

  @Get('companies/:companyId/nextpyme/package')
  getNextPymePackage(@Param('companyId') companyId: string) {
    return this.adminService.getNextPymePackage(companyId);
  }

  @Post('companies/:companyId/nextpyme/certificate/refresh')
  @ApiOperation({ summary: 'Consultar y guardar el vencimiento del certificado sin reasignar el plan' })
  refreshCompanyCertificate(@Param('companyId') companyId: string): Promise<CreateAdminCompanyResponseDto> {
    return this.adminService.refreshCompanyCertificate(companyId);
  }

  @Put('companies/:companyId/nextpyme/package')
  assignNextPymePackage(@Param('companyId') companyId: string, @Body() request: AdminAssignPackageDto) {
    return this.adminService.assignNextPymePackage(companyId, request);
  }

  @Post('companies/:companyId/jarvis/top-ups')
  @ApiOperation({ summary: 'Aplicar una recarga acumulativa sin renovar la suscripción anual' })
  applyJarvisTopUp(@Param('companyId') companyId: string, @Body() request: ApplyJarvisTopUpRequestDto): Promise<ApplyJarvisTopUpResponseDto> {
    return this.adminService.applyCompanyJarvisTopUp(companyId, request);
  }

  constructor(
    private readonly adminService: AdminService,
    private readonly rutParserService: RutParserService,
    private readonly registrationInvitations: RegistrationInvitationService,
  ) {}

  @Get('companies/:companyId/bold/credentials')
  @ApiOperation({ summary: 'Consultar configuración de llaves Bold sin devolver la llave secreta' })
  getBoldCredentials(@Param('companyId') companyId: string) {
    return this.adminService.getBoldCredentials(companyId);
  }

  @Patch('companies/:companyId/bold/credentials')
  @ApiOperation({ summary: 'Guardar llaves Bold de la empresa' })
  saveBoldCredentials(@Param('companyId') companyId: string, @Body() request: SaveAdminBoldCredentialsDto) {
    return this.adminService.saveBoldCredentials(companyId, request);
  }

  @Patch('companies/:companyId/tracking')
  @ApiOperation({ summary: 'Configurar comercial y periodicidad del seguimiento' })
  updateTracking(@Param('companyId') companyId: string, @Body() request: UpdateCompanyTrackingDto, @CurrentUser() user: AuthenticatedUser) {
    return this.adminService.updateCompanyTracking(companyId, request, user.userId);
  }

  @Post('plans')
  @ApiOperation({ summary: 'Crear un plan de Jarvis, Siigo o Tu token' })
  createPlan(@Body() request: CreateAdminPlanRequestDto) { return this.adminService.createPlan(request); }

  @Delete('plans/:planId')
  @ApiOperation({ summary: 'Eliminar del catálogo un plan sin clientes ni pagos en curso' })
  deletePlan(@Param('planId') planId: string) { return this.adminService.deletePlan(planId); }

  @Patch('plans/:planId')
  @ApiOperation({ summary: 'Editar nombre y cupo de un plan existente' })
  updatePlan(@Param('planId') planId: string, @Body() request: UpdateAdminPlanRequestDto) {
    return this.adminService.updatePlan(planId, request);
  }
  @Get('plans')
  @ApiOperation({
    summary: 'Listar planes',
    description:
      'Lista los planes disponibles por integración (documentos incluidos y límites).',
  })
  listPlans(): Promise<ListAdminPlansResponseDto> {
    return this.adminService.listPlans();
  }

  @Get('jarvis/top-ups')
  @ApiOperation({ summary: 'Listar recargas de documentos y nómina con sus precios en COP' })
  listJarvisTopUps() {
    return this.adminService.listJarvisTopUps();
  }

  @Get('companies')
  @ApiOperation({
    summary: 'Listar empresas',
    description:
      'Panel interno de administración. Lista empresas con suscripciones por integración.',
  })
  listCompanies(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ListAdminCompaniesResponseDto> {
    return this.adminService.listCompanies(user.userId);
  }

  @Get('cities')
  @ApiOperation({
    summary: 'Listar ciudades (catálogo DANE)',
    description:
      'Catálogo de municipios (código DANE + nombre) para elegir la ciudad de una empresa.',
  })
  listCities(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
  ): Promise<ListAdminCitiesResponseDto> {
    return this.adminService.listCities(companyId ?? user.companyId ?? undefined);
  }

  @Get('companies/lookup-name')
  @ApiOperation({
    summary: 'Buscar razón social por NIT (RUT/RUES)',
    description:
      'Consulta el RUT/RUES de la DIAN por NIT para precargar el campo "Nombre" al crear una empresa, sin necesidad de subir el PDF del RUT.',
  })
  lookupCompanyName(
    @Query('nit') nit: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
  ): Promise<LookupAdminCompanyNameResponseDto> {
    return this.adminService.lookupCompanyName(nit ?? '', companyId ?? user.companyId ?? undefined);
  }

  @Post('companies/rut/parse')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: ParseRutUploadDto })
  @ApiOperation({
    summary: 'Extraer datos de un RUT',
    description:
      'Lee un PDF del RUT de la DIAN y devuelve datos para revisar antes de crear una empresa.',
  })
  async parseRut(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<ParseRutResponseDto> {
    return {
      data: await this.rutParserService.parse(file),
    };
  }

  @Post('companies')
  @ApiOperation({
    summary: 'Crear empresa',
    description:
      'Crea una empresa por NIT, configura integraciones y asigna plan SIIGO/Jarvis si aplica.',
  })
  async createCompany(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateAdminCompanyRequestDto,
  ): Promise<CreateAdminCompanyResponseDto> {
    const response = await this.adminService.createCompany(request, user.userId);
    response.welcome = await this.registrationInvitations.send(response.company.id, response.company.registrationEmail, user.userId);
    return response;
  }

  @Post('companies/:companyId/welcome')
  @ApiOperation({ summary: 'Enviar o reenviar la bienvenida con un enlace nuevo de registro' })
  sendCompanyWelcome(@Param('companyId') companyId: string, @Body() request: { email?: string }, @CurrentUser() user: AuthenticatedUser) {
    return this.registrationInvitations.send(companyId, request?.email, user.userId);
  }

  @Post('companies/:companyId/invite-code/regenerate')
  @ApiOperation({
    summary: 'Regenerar código de invitación',
    description:
      'Genera un nuevo código de invitación para la empresa (invalida el anterior). Úsalo si el código se filtró o quieres rotarlo.',
  })
  regenerateInviteCode(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
  ): Promise<RegenerateCompanyInviteCodeResponseDto> {
    return this.adminService.regenerateInviteCode(companyId, user.userId);
  }

  @Patch('companies/:companyId/nextpyme-token')
  @ApiOperation({
    summary: 'Configurar token de NextPyme de la empresa',
    description:
      'Activa el ambiente de producción en NextPyme con el token propio de la empresa y lo guarda. Vacío/null elimina el token propio sin cambiar el ambiente del token global.',
  })
  updateNextPymeToken(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() request: UpdateCompanyNextPymeTokenRequestDto,
  ): Promise<UpdateCompanyNextPymeTokenResponseDto> {
    return this.adminService.updateNextPymeToken(
      companyId,
      request,
      user.userId,
    );
  }

  @Patch('companies/:companyId/id-software')
  updateIdSoftware(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() request: UpdateCompanySoftwareRequestDto,
  ) {
    return this.adminService.updateIdSoftware(companyId, request, user.userId);
  }

  @Patch('companies/:companyId/technical-key')
  @ApiOperation({
    summary: 'Configurar clave técnica DIAN de la empresa',
    description:
      'Persiste technical_key en integrations.credentials (Jarvis y/o SIIGO). Vacío/null la elimina.',
  })
  updateTechnicalKey(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() request: UpdateCompanyTechnicalKeyRequestDto,
  ): Promise<UpdateCompanyTechnicalKeyResponseDto> {
    return this.adminService.updateTechnicalKey(
      companyId,
      request,
      user.userId,
    );
  }

  @Patch('companies/:companyId/city')
  @ApiOperation({
    summary: 'Configurar ciudad de la empresa',
    description:
      'Guarda la ciudad (código DANE) de esta empresa. Se usa como default de ciudad al crear un tercero en SIIGO cuando el proveedor no trae dirección propia.',
  })
  updateCompanyCity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() request: UpdateCompanyCityRequestDto,
  ): Promise<UpdateCompanyCityResponseDto> {
    return this.adminService.updateCompanyCity(companyId, request, user.userId);
  }

  @Patch('companies/:companyId/description')
  @ApiOperation({
    summary: 'Configurar descripción de la empresa',
    description:
      'Guarda a qué se dedica la empresa. Se envía en los prompts de IA al clasificar facturas de compra.',
  })
  updateCompanyDescription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() request: UpdateCompanyDescriptionRequestDto,
  ): Promise<UpdateCompanyDescriptionResponseDto> {
    return this.adminService.updateCompanyDescription(
      companyId,
      request,
      user.userId,
    );
  }

  @Patch('companies/:companyId/integrations/:provider/subscription')
  @ApiOperation({
    summary: 'Actualizar suscripción de integración',
    description:
      'Cambia el plan o el estado (ACTIVE/SUSPENDED/CANCELLED) para habilitar o quitar servicios.',
  })
  updateIntegrationSubscription(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Param('provider', new ParseEnumPipe(IntegrationProvider))
    provider: IntegrationProvider,
    @Body() request: UpdateIntegrationSubscriptionRequestDto,
  ): Promise<UpdateIntegrationSubscriptionResponseDto> {
    return this.adminService.updateIntegrationSubscription(
      companyId,
      provider,
      request,
      user.userId,
    );
  }

  @Patch('companies/:companyId/integrations/SIIGO/document-quotas')
  @ApiOperation({
    summary: 'Configurar cupos de documentos SIIGO',
    description:
      'Define cuántas facturas de compra y documentos soporte puede crear la empresa. Solo admin; el cliente solo visualiza.',
  })
  updateSiigoDocumentQuotas(
    @Param('companyId') companyId: string,
    @Body() request: UpdateSiigoDocumentQuotasRequestDto,
  ): Promise<UpdateSiigoDocumentQuotasResponseDto> {
    return this.adminService.updateSiigoDocumentQuotas(companyId, request);
  }
}
