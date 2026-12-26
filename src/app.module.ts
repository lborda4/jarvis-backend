import { InvoiceAssistantModule } from './invoice-assistant/invoice-assistant.module';
import { ExternalInvoiceApiModule } from './external-invoice-api/external-invoice-api.module';
import { BillingModule } from './billing/billing.module';
import './polyfills/crypto-global';
import { PurchasesModule } from './purchases/purchases.module';
import { MekanoModule } from './mekano/mekano.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { AppConfigModule } from './config/app-config.module';
import { AppConfiguration } from './config/configuration';
import { buildTypeOrmConfig } from './config/typeorm.config';
import { CompanyModule } from './company/company.module';
import { ElectronicDocumentModule } from './electronic-document/electronic-document.module';
import { DianModule } from './dian/dian.module';
import { ImportSessionModule } from './import-session/import-session.module';
import { IntegrationModule } from './integration/integration.module';
import { SiigoModule } from './integration/siigo/siigo.module';
import { JarvisModule } from './integration/jarvis/jarvis.module';
import { InvoicesModule } from './invoices/invoices.module';
import { AdminModule } from './admin/admin.module';
import { BoldModule } from './bold/bold.module';
import { ProductsModule } from './products/products.module';
import { QuotationsModule } from './quotations/quotations.module';

@Module({
  imports: [
    ExternalInvoiceApiModule,
    PurchasesModule,
    MekanoModule,
    AppConfigModule,
    InvoiceAssistantModule,
    BillingModule,
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AppConfiguration, true>) =>
        buildTypeOrmConfig(configService),
    }),
    AuthModule,
    ImportSessionModule,
    IntegrationModule,
    CompanyModule,
    ElectronicDocumentModule,
    InvoicesModule,
    DianModule,
    SiigoModule,
    JarvisModule,
    AdminModule,
    BoldModule,
    ProductsModule,
    QuotationsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
