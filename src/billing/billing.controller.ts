import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { BillingService, type CreateBillingOrder } from './billing.service';
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}
  private company(user: AuthenticatedUser) {
    if (!user.companyId)
      throw new BadRequestException('Selecciona una empresa.');
    return user.companyId;
  }
  @Get('overview') overview(@CurrentUser() user: AuthenticatedUser) {
    return this.billing.overview(this.company(user));
  }
  @Get('orders') orders(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.billing.orders(this.company(user), page, pageSize);
  }
  @Post('orders') create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateBillingOrder,
  ) {
    return this.billing.create(this.company(user), user.userId, input);
  }
  @Post('orders/:id/cancel') cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.cancel(this.company(user), id);
  }
  @Get('orders/:id/payment-instructions') instructions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.paymentInstructions(this.company(user), id);
  }
  @Post('orders/:id/report-payment') reportPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: { reference: string; paidOn: string; notes?: string },
  ) {
    return this.billing.reportPayment(this.company(user), id, input);
  }
  @Post('orders/:id/checkout') checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.checkout(this.company(user), id);
  }
}
