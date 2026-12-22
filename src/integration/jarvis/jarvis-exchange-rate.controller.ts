import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { getAuthenticatedCompanyId } from '../../auth/helpers/authenticated-company.helper';
import type { AuthenticatedUser } from '../../auth/interfaces/jwt-payload.interface';
import { JarvisExchangeRateService } from './jarvis-exchange-rate.service';

@ApiTags('integrations/jarvis')
@Controller('integrations/jarvis/exchange-rate')
export class JarvisExchangeRateController {
  constructor(private readonly rates: JarvisExchangeRateService) {}

  @Get()
  @ApiOperation({ summary: 'Consultar la TRM o tasa de referencia en COP para la fecha del documento.' })
  lookup(@CurrentUser() user: AuthenticatedUser, @Query('currency') currency: string, @Query('date') date?: string) {
    getAuthenticatedCompanyId(user);
    return this.rates.lookup(currency, date);
  }
}
