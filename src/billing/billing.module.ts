import { JarvisModule } from '../integration/jarvis/jarvis.module';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { BillingPaymentsController } from './billing-payments.controller';
import { BillingPaymentsService } from './billing-payments.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlanModule } from '../plan/plan.module';
import { BillingOrder } from './billing-order.entity';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import {
  BILLING_CHECKOUT_GATEWAY,
  UnconfiguredBillingCheckoutGateway,
} from './billing-checkout.gateway';
@Module({
  imports: [
    TypeOrmModule.forFeature([BillingOrder]),
    PlanModule,
    AdminModule,
    AuthModule,
    JarvisModule,
  ],
  controllers: [BillingController, BillingPaymentsController],
  providers: [
    BillingService,
    BillingPaymentsService,
    {
      provide: BILLING_CHECKOUT_GATEWAY,
      useClass: UnconfiguredBillingCheckoutGateway,
    },
  ],
  exports: [BillingService],
})
export class BillingModule {}
