import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { AdminGuard } from '../admin/guards/admin.guard';
import { BillingPaymentsService } from './billing-payments.service';

@Controller('admin/billing/orders')
@UseGuards(AdminGuard)
export class BillingPaymentsController {
  constructor(private readonly payments: BillingPaymentsService) {}
  @Get() list(
    @Query('page') page?: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.payments.list(page, companyId);
  }
  @Get(':id/receipt')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  receipt(@Param('id', ParseUUIDPipe) id: string) { return this.payments.receipt(id); }
  @Post(':id/confirm') confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: { reference: string; amountCents: number },
  ) {
    return this.payments.confirm(id, user.userId, input);
  }
  @Post(':id/reject') reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: { reason: string },
  ) {
    return this.payments.reject(id, input?.reason);
  }
  @Post(':id/activate') activate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payments.activate(id, user.userId);
  }
}
