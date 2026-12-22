import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../admin/guards/admin.guard';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { ExternalInvoiceApiController } from './external-invoice-api.controller';
import { ExternalInvoiceApiService } from './external-invoice-api.service';
import { InvoiceApiKeysController } from './invoice-api-keys.controller';
import { InvoiceApiKeysService } from './invoice-api-keys.service';
import { InvoiceApiKeyGuard } from './invoice-api-key.guard';
import { ExternalInvoiceDemoController } from './external-invoice-demo.controller';

@Module({
  imports: [HttpModule, AuthModule],
  controllers: [ExternalInvoiceApiController, ExternalInvoiceDemoController, InvoiceApiKeysController],
  providers: [
    ExternalInvoiceApiService,
    InvoiceApiKeysService,
    InvoiceApiKeyGuard,
    AdminGuard,
    NextPymeApiClient,
  ],
})
export class ExternalInvoiceApiModule {}
