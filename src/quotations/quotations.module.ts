import { Module } from '@nestjs/common';
import { ResendMailService } from '../auth/services/resend-mail.service';
import { QuotationsController } from './quotations.controller';
import { QuotationsService } from './quotations.service';

@Module({ controllers: [QuotationsController], providers: [QuotationsService, ResendMailService] })
export class QuotationsModule {}
