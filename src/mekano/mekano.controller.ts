import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MekanoImportService } from './mekano-import.service';
import { AdminGuard } from '../admin/guards/admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { getAuthenticatedCompanyId } from '../auth/helpers/authenticated-company.helper';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { MekanoService, type MekanoFilters } from './mekano.service';

@Controller('mekano')
export class MekanoController {
  constructor(private readonly service: MekanoService, private readonly importer: MekanoImportService) {}
  @Post('import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  importFile(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: Express.Multer.File) {
    return this.importer.start(getAuthenticatedCompanyId(user), file);
  }
  @Get('imports')
  @Header('Cache-Control', 'private, no-store')
  imports(@CurrentUser() user: AuthenticatedUser) { return this.importer.jobs(getAuthenticatedCompanyId(user)); }
  @Post('imports/:id/retry')
  retry(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.importer.retry(getAuthenticatedCompanyId(user), id); }
  @Get('catalog')
  @Header('Cache-Control', 'private, no-store')
  catalog() {
    return this.service.catalog();
  }
  @Get('status')
  @Header('Cache-Control', 'private, no-store')
  status(@CurrentUser() user: AuthenticatedUser) {
    return this.service.status(getAuthenticatedCompanyId(user));
  }
  @Get('configuration')
  @Header('Cache-Control', 'private, no-store')
  state(@CurrentUser() user: AuthenticatedUser) {
    return this.service.state(getAuthenticatedCompanyId(user));
  }
  @Put('settings')
  settings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Parameters<MekanoService['saveSettings']>[1],
  ) {
    return this.service.saveSettings(getAuthenticatedCompanyId(user), body);
  }
  @Put('accounts')
  account(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Parameters<MekanoService['saveAccount']>[1],
  ) {
    return this.service.saveAccount(getAuthenticatedCompanyId(user), body);
  }
  @Put('parties')
  party(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Parameters<MekanoService['saveParty']>[1],
  ) {
    return this.service.saveParty(getAuthenticatedCompanyId(user), body);
  }
  @Put('documents/:id/classification')
  override(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Parameters<MekanoService['saveOverride']>[2],
  ) {
    return this.service.saveOverride(getAuthenticatedCompanyId(user), id, body);
  }
  @Get('documents')
  @Header('Cache-Control', 'private, no-store')
  documents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MekanoFilters,
  ) {
    return this.service.documents(getAuthenticatedCompanyId(user), query);
  }
  @Post('preview')
  @Header('Cache-Control', 'private, no-store')
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { ids?: unknown },
  ) {
    return this.service.preview(getAuthenticatedCompanyId(user), body);
  }
  @Post('export')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  export(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { ids?: unknown },
  ) {
    return this.service.export(
      getAuthenticatedCompanyId(user),
      user.userId,
      body,
    );
  }
  @Get('history')
  @Header('Cache-Control', 'private, no-store')
  history(@CurrentUser() user: AuthenticatedUser) {
    return this.service.history(getAuthenticatedCompanyId(user));
  }
}

@Controller('admin/mekano')
@UseGuards(AdminGuard)
export class AdminMekanoController {
  constructor(private readonly service: MekanoService) {}
  @Get('companies')
  @Header('Cache-Control', 'private, no-store')
  companies() {
    return this.service.adminCompanies();
  }
  @Get('companies/:id/status')
  @Header('Cache-Control', 'private, no-store')
  status(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.status(id);
  }
  @Put('companies/:id/access')
  activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { active?: unknown; renew?: unknown; requestId?: unknown },
  ) {
    return this.service.activate(id, user.userId, body);
  }
}
