import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors, Header } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { getAuthenticatedCompanyId } from '../auth/helpers/authenticated-company.helper';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { AdminGuard } from '../admin/guards/admin.guard';
import { PurchasesService } from './purchases.service';
@Controller('purchases')
export class PurchasesController {
  constructor(private service: PurchasesService) {}
  @Get('status') @Header('Cache-Control','no-store')
  status(@CurrentUser() user: AuthenticatedUser) { return this.service.status(getAuthenticatedCompanyId(user)); }
  @Get() @Header('Cache-Control','no-store')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: { search?: string; from?: string; to?: string; page?: string }) { return this.service.list(getAuthenticatedCompanyId(user), query); }
  @Get('jobs') @Header('Cache-Control','no-store')
  jobs(@CurrentUser() user: AuthenticatedUser) { return this.service.jobs(getAuthenticatedCompanyId(user)); }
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
@Controller('admin/purchases') @UseGuards(AdminGuard)
export class AdminPurchasesController {
  constructor(private service: PurchasesService) {}
  @Get('companies/:id') @Header('Cache-Control','no-store')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.service.adminAccount(id); }
  @Put('companies/:id')
  configure(@Param('id', ParseUUIDPipe) id: string, @Body() body: { planId: string; expiresAt?: string | null; active?: boolean }) { return this.service.configure(id, body); }
}
