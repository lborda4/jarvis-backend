import { Query } from '@nestjs/common';
import { AdvisorPayoutsService } from '../advisor/advisor-payouts.service';
import { AdvisorPortalService } from '../advisor/advisor-portal.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/jwt-payload.interface';
import { CreateAdminCompanyRequestDto } from './dto/admin-company.dto';
import { AdminService } from './admin.service';
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AdvisorAccountService, type AdvisorInput } from '../auth/services/advisor-account.service';
import { AdminGuard } from './guards/admin.guard';

@Controller('admin/advisors')
@UseGuards(AdminGuard)
export class AdminAdvisorsController {
  constructor(private readonly advisors: AdvisorAccountService, private readonly portal: AdvisorPortalService, private readonly admin: AdminService, private readonly payouts: AdvisorPayoutsService) {}
  @Get(':id/commissions') commissions(@Param('id', ParseUUIDPipe) id: string) { return this.payouts.summary(id); }
  @Post(':id/commissions/pay') payCommission(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser,
    @Body() input: { requestId?: unknown; snapshot?: unknown }) { return this.payouts.pay(id, user.userId, input); }
  @Get('existing-users') existingUsers() { return this.advisors.listConversionUsers(); }
  @Get('existing-user') existingUser(@Query('email') email: string) { return this.advisors.lookupExistingUser(email); }
  @Post('existing-users/:userId/convert') convertUser(@Param('userId', ParseUUIDPipe) userId: string) { return this.advisors.convertExistingUser(userId); }
  @Get('portal/catalog') catalog() { return this.portal.catalog(); }
  @Get('portal/lookup-name') lookup(@Query('nit') nit: string) { return this.admin.lookupCompanyName(nit ?? ''); }
  @Get(':id/dashboard') async dashboard(@Param('id', ParseUUIDPipe) id: string, @Query('month') month?: string) {
    return this.portal.dashboard(await this.portal.profile(id), month);
  }
  @Post(':id/companies') async createClient(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Body() input: CreateAdminCompanyRequestDto) {
    return this.portal.create(await this.portal.profile(id), user, input);
  }
  @Get(':id/companies/:companyId') async clientDetails(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.portal.clientDetails(companyId, (await this.portal.profile(id)).id);
  }
  @Get(':id/companies/:companyId/credentials') async clientCredentials(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.admin.advisorClientCredentials(companyId, (await this.portal.profile(id)).id);
  }
  @Post(':id/companies/:companyId/credentials') async saveClientCredentials(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() input: { nextPymeToken?: string; idSoftware?: string | null; registrationEmail?: string }) {
    return this.admin.updateAdvisorClientCredentials(companyId, (await this.portal.profile(id)).id, input);
  }
  @Post(':id/companies/:companyId/welcome') async sendWelcome(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() input: { email?: string }, @CurrentUser() user: AuthenticatedUser) {
    return this.portal.sendWelcome(companyId, (await this.portal.profile(id)).id, input?.email, user.userId);
  }
  @Post(':id/companies/:companyId/renewal') async reportRenewal(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() input: { expectedDueDate?: string | null; expectedJarvisCycleId?: string | null; planIds?: string[] }) {
    return this.admin.requestAdvisorRenewal(companyId, (await this.portal.profile(id)).id, input);
  }
  @Get() list() { return this.advisors.list(); }
  @Post() create(@Body() input: AdvisorInput) { return this.advisors.create(input); }
  @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() input: AdvisorInput) { return this.advisors.update(id, input); }
  @Post(':id/access') sendAccess(@Param('id', ParseUUIDPipe) id: string) { return this.advisors.sendAccess(id); }
  @Post(':id/clients/:companyId') assign(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() input?: { expectedAdvisorId?: string | null }) { return this.advisors.assignClient(id, companyId, false, input?.expectedAdvisorId); }
  @Delete(':id/clients/:companyId') remove(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string) { return this.advisors.assignClient(id, companyId, true); }
}
