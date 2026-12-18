import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors, Header } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { getAuthenticatedCompanyId } from '../auth/helpers/authenticated-company.helper';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { PurchasesService } from './purchases.service';
@Controller('purchases')
export class PurchasesController {
  constructor(private service: PurchasesService) {}
  @Get('status') @Header('Cache-Control','no-store')
  status(@CurrentUser() user: AuthenticatedUser) { return this.service.status(getAuthenticatedCompanyId(user)); }
  @Delete()
  remove(@CurrentUser() user: AuthenticatedUser, @Body() body: { ids?: unknown }) { return this.service.remove(getAuthenticatedCompanyId(user), body?.ids); }
  @Get() @Header('Cache-Control','no-store')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: { search?: string; from?: string; to?: string; group?: string; importId?: string; page?: string }) { return this.service.list(getAuthenticatedCompanyId(user), query); }
  @Get('jobs') @Header('Cache-Control','no-store')
  jobs(@CurrentUser() user: AuthenticatedUser) { return this.service.jobs(getAuthenticatedCompanyId(user)); }
  @Get('ids') @Header('Cache-Control','no-store')
  ids(@CurrentUser() user: AuthenticatedUser, @Query() query: { search?: string; from?: string; to?: string; group?: string; importId?: string }) { return this.service.ids(getAuthenticatedCompanyId(user), query); }
  @Get('imports') @Header('Cache-Control','no-store')
  imports(@CurrentUser() user: AuthenticatedUser, @Query('page') page?: string) { return this.service.imports(getAuthenticatedCompanyId(user), page); }
  @Get('imports/:id') @Header('Cache-Control','no-store')
  importDetails(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.importDetails(getAuthenticatedCompanyId(user), id); }
  @Post('imports/:id/retry')
  retryImport(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.retryImport(getAuthenticatedCompanyId(user), id); }
  @Get(':id') @Header('Cache-Control','no-store')
  document(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Query('includeXml') includeXml?: string) { return this.service.document(getAuthenticatedCompanyId(user), id, includeXml !== 'false'); }
  @Post('preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async preview(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: Express.Multer.File) { await this.service.account(getAuthenticatedCompanyId(user), true); return this.service.preview(file); }
  @Post('import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  start(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file: Express.Multer.File, @Body() body: { selectedRows?: string }) {
    let rows: unknown; try { rows = JSON.parse(body.selectedRows ?? 'null'); } catch { rows = null; }
    return this.service.start(getAuthenticatedCompanyId(user), file, rows);
  }
}
