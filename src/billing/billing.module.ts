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
  imports: [TypeOrmModule.forFeature([BillingOrder]), PlanModule],
  controllers: [BillingController],
  providers: [
    BillingService,
    {
      provide: BILLING_CHECKOUT_GATEWAY,
      useClass: UnconfiguredBillingCheckoutGateway,
    },
  ],
  exports: [BillingService],
})
export class BillingModule {}
