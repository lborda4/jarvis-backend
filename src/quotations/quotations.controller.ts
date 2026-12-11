import { Body, Controller, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { QuotationsService } from './quotations.service';

@Controller('advisor/quotations')
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}
  @Post('email')
  email(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) { return this.quotations.email(user, body); }
}
