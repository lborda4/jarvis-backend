import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { StreamableFile, BadRequestException } from '@nestjs/common';
import { UseGuards } from '@nestjs/common';
import { PayrollGuard } from './payroll.guard';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { getAuthenticatedCompanyId } from '../auth/helpers/authenticated-company.helper';
import { PayrollService } from './payroll.service';
@Controller('integrations/jarvis/payroll')
@UseGuards(PayrollGuard)
export class PayrollController {
  constructor(private readonly service: PayrollService) {}
  @Get('payment-methods') paymentMethods(@CurrentUser() user: AuthenticatedUser) {
    return this.service.paymentMethods(getAuthenticatedCompanyId(user));
  }
  @Post('payment-methods') createPaymentMethod(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: { name?: unknown; base?: unknown },
  ) {
    return this.service.createPaymentMethod(getAuthenticatedCompanyId(user), user.userId, request);
  }
  @Get('catalogs') catalogs(@CurrentUser() u: AuthenticatedUser) {
    return this.service.workerCatalogs(getAuthenticatedCompanyId(u));
  }
  @Get('overtime-surcharges') overtimeSurcharges(@CurrentUser() u: AuthenticatedUser) {
    return this.service.overtimeSurcharges(getAuthenticatedCompanyId(u));
  }
  @Get('disability-types') disabilityTypes(@CurrentUser() u: AuthenticatedUser) {
    return this.service.disabilityTypes(getAuthenticatedCompanyId(u));
  }
  @Get('law-deductions') lawDeductions(@CurrentUser() u: AuthenticatedUser) {
    return this.service.lawDeductions(getAuthenticatedCompanyId(u));
  }
  @Get('bootstrap') bootstrap(@CurrentUser() u: AuthenticatedUser) {
    return this.service.bootstrap(getAuthenticatedCompanyId(u));
  }
  @Put('employees/:id') employee(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: any,
  ) {
    return this.service.saveEmployee(
      getAuthenticatedCompanyId(u),
      u.userId,
      id,
      data,
    );
  }
  @Put('positions/:id') position(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: any,
  ) {
    return this.service.savePosition(
      getAuthenticatedCompanyId(u),
      u.userId,
      id,
      data,
    );
  }
  @Delete('positions/:id') deletePosition(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deletePosition(getAuthenticatedCompanyId(u), u.userId, id);
  }
  @Post('parameters') parameters(
    @CurrentUser() u: AuthenticatedUser,
    @Body() data: any,
  ) {
    return this.service.saveParameters(
      getAuthenticatedCompanyId(u),
      u.userId,
      data,
    );
  }
  @Put('settings') settings(
    @CurrentUser() u: AuthenticatedUser,
    @Body() data: any,
  ) {
    return this.service.saveSettings(
      getAuthenticatedCompanyId(u),
      u.userId,
      data,
    );
  }
  @Get('documents') list(
    @CurrentUser() u: AuthenticatedUser,
    @Query('period') period?: string,
  ) {
    return this.service.list(getAuthenticatedCompanyId(u), period);
  }
  @Put('periods/:id') createPeriod(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() request: any,
  ) {
    return this.service.createPeriod(
      getAuthenticatedCompanyId(u),
      u.userId,
      id,
      request,
    );
  }
  @Delete('documents/:id') remove(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteDocument(getAuthenticatedCompanyId(u), u.userId, id);
  }
  @Get('documents/:id') get(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(getAuthenticatedCompanyId(u), id);
  }
  @Put('documents/:originalId/adjustments/:id') prepareAdjustment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('originalId', ParseUUIDPipe) originalId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() request: unknown,
  ) {
    return this.service.prepareAdjustment(getAuthenticatedCompanyId(user), user.userId, originalId, id, request);
  }
  @Put('documents') saveBatch(
    @CurrentUser() u: AuthenticatedUser,
    @Body() request: unknown,
  ) {
    return this.service.saveDocuments(getAuthenticatedCompanyId(u), u.userId, request);
  }
  @Put('documents/:id') save(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: any,
    @Query('validation') validation?: string,
  ) {
    return this.service.saveDocument(
      getAuthenticatedCompanyId(u),
      u.userId,
      id,
      data,
      undefined,
      { validation: validation === 'provider' ? 'provider' : 'local' },
    );
  }
  @Post('documents/:id/validate') validate(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.validate(getAuthenticatedCompanyId(u), id);
  }
  @Post('months/:month/employees/:id/send') sendMonthlyEmployee(
    @CurrentUser() u: AuthenticatedUser,
    @Param('month') month: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { sources?: unknown },
  ) { return this.service.sendMonthlyEmployee(getAuthenticatedCompanyId(u), u.userId, month, id, body?.sources); }
  @Post('documents/:id/send') send(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.sendDocument(getAuthenticatedCompanyId(u), u.userId, id);
  }
  @Post('documents/:id/prepare-production') prepareProduction(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body?: { overrideUnverifiedHistory?: boolean },
  ) {
    return this.service.prepareProduction(getAuthenticatedCompanyId(u), u.userId, id, body?.overrideUnverifiedHistory === true);
  }
  @Post('documents/:id/status') status(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.refreshStatus(
      getAuthenticatedCompanyId(u),
      u.userId,
      id,
    );
  }
  @Get('documents/:id/files/:kind') async file(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind') kind: string,
  ) {
    if (kind !== 'pdf' && kind !== 'xml')
      throw new BadRequestException('Formato inválido.');
    const file = await this.service.download(
      getAuthenticatedCompanyId(u),
      id,
      kind,
    );
    return new StreamableFile(file.buffer, {
      type: kind === 'pdf' ? 'application/pdf' : 'application/xml',
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
