import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { AdminGuard } from './guards/admin.guard';
import {
  AdminServiceInvoicingService,
  PrepareServiceInvoiceDto,
  type PaymentSource,
} from './admin-service-invoicing.service';

@Controller('admin/companies/:companyId/service-invoicing/:source/:paymentId')
@UseGuards(AdminGuard)
export class AdminServiceInvoicingController {
  constructor(private readonly service: AdminServiceInvoicingService) {}
  @Get()
  context(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('source') source: PaymentSource,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.service.context(user.userId, companyId, source, paymentId);
  }
  @Post()
  prepare(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('source') source: PaymentSource,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() request: PrepareServiceInvoiceDto,
  ) {
    return this.service.prepare(
      user.userId,
      companyId,
      source,
      paymentId,
      request,
    );
  }
}
