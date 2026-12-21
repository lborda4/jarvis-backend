import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AdminGuard } from '../admin/guards/admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { InvoiceApiKeysService } from './invoice-api-keys.service';

@ApiExcludeController()
@Controller('admin/companies/:companyId/invoice-api-keys')
@UseGuards(AdminGuard)
export class InvoiceApiKeysController {
  constructor(private readonly keys: InvoiceApiKeysService) {}
  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
  ) {
    return this.keys.create(companyId, user.userId, input);
  }
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.keys.list(companyId);
  }
  @Delete(':keyId')
  @Header('Cache-Control', 'no-store')
  revoke(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('keyId', ParseUUIDPipe) keyId: string,
  ) {
    return this.keys.revoke(companyId, keyId);
  }
}
