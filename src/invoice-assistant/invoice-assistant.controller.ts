import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/guards/admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { InvoiceAssistantService } from './invoice-assistant.service';
import type { AssistantConfirmation, AssistantTurn } from './invoice-assistant.service';
import { AssistantPhoneLinks } from './assistant-phone-links.service';

@Controller('admin/invoice-assistant')
@UseGuards(AdminGuard)
export class InvoiceAssistantController {
  constructor(private readonly service: InvoiceAssistantService) {}
  @Get('capabilities') @Header('Cache-Control', 'no-store')
  capabilities(@CurrentUser() user: AuthenticatedUser) { return this.service.capabilities(user.userId); }
  @Post('sessions')
  create(@CurrentUser() user: AuthenticatedUser, @Body('companyId', ParseUUIDPipe) companyId: string) { return this.service.create(user.userId, companyId); }
  @Get('sessions/:id') @Header('Cache-Control', 'no-store')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.get(user.userId, id); }
  @Post('sessions/:id/messages')
  message(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AssistantTurn) { return this.service.message(user.userId, id, body); }
  @Post('sessions/:id/confirm')
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AssistantConfirmation) { return this.service.confirm(user.userId, id, body); }
}

// Authenticated Jarvis account endpoints. There is deliberately no public inbound webhook until Meta is configured.
@Controller('invoice-assistant/phone-link')
export class AssistantPhoneLinkController {
  constructor(private readonly links: AssistantPhoneLinks) {}
  @Post('code')
  code(@CurrentUser() user: AuthenticatedUser, @Body('companyId', ParseUUIDPipe) companyId: string) { return this.links.issue(user.userId, companyId); }
  @Delete(':companyId')
  revoke(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) { return this.links.revoke(user.userId, companyId); }
}
