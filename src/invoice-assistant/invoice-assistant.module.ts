import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../admin/guards/admin.guard';
import { JarvisModule } from '../integration/jarvis/jarvis.module';
import { OpenRouterModule } from '../integration/openrouter/openrouter.module';
import { InvoiceAssistantCatalog } from './invoice-assistant-catalog.service';
import { InvoiceAssistantStore } from './invoice-assistant.store';
import { InvoiceAssistantService } from './invoice-assistant.service';
import { AssistantPhoneLinks } from './assistant-phone-links.service';
import { AssistantPhoneLinkController, InvoiceAssistantController } from './invoice-assistant.controller';

@Module({ imports: [AuthModule, JarvisModule, OpenRouterModule],
  providers: [AdminGuard, InvoiceAssistantCatalog, InvoiceAssistantStore, InvoiceAssistantService, AssistantPhoneLinks],
  controllers: [InvoiceAssistantController, AssistantPhoneLinkController],
  exports: [InvoiceAssistantService, AssistantPhoneLinks],
})
export class InvoiceAssistantModule {}
