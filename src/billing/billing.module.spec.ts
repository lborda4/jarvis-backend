import { JarvisModule } from '../integration/jarvis/jarvis.module';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { ExecutionContext, Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AdminModule } from '../admin/admin.module';
import { AdminService } from '../admin/admin.service';
import { AdminGuard } from '../admin/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { UserRole } from '../auth/enums/user-role.enum';
import { UsersRepository } from '../auth/repositories/users.repository';
import { PlanModule } from '../plan/plan.module';
import { PlanSubscriptionService } from '../plan/plan-subscription.service';
import { BillingModule } from './billing.module';
import { BillingPaymentsController } from './billing-payments.controller';
import { BillingPaymentsService } from './billing-payments.service';

jest.mock('../integration/jarvis/pdf/sales-invoice-pdf.renderer', () => ({}));

const users = { findById: jest.fn() };

@Module({
  providers: [{ provide: UsersRepository, useValue: users }],
  exports: [UsersRepository],
})
class TestAuthModule {}

// AdminModule exposes its guard, but does not re-export UsersRepository.
@Module({
  imports: [AuthModule],
  providers: [AdminGuard, { provide: AdminService, useValue: {} }],
  exports: [AdminGuard, AdminService],
})
class TestAdminModule {}

@Module({
  providers: [{ provide: PlanSubscriptionService, useValue: {} }],
  exports: [PlanSubscriptionService],
})
class TestPlanModule {}

@Module({
  providers: [{ provide: NextPymeApiClient, useValue: { getCertificateTerm: jest.fn() } }],
  exports: [NextPymeApiClient],
})
class TestJarvisModule {}

@Global()
@Module({
  providers: [{
    provide: DataSource,
    useValue: {
      entityMetadatas: [],
      options: { type: 'postgres' },
      getRepository: jest.fn().mockReturnValue({}),
    },
  }],
  exports: [DataSource],
})
class TestDatabaseModule {}

it('initializes billing with its real admin guard and restricts payment administration', async () => {
  const module = await Test.createTestingModule({
    imports: [TestDatabaseModule, BillingModule],
  })
    .overrideModule(AuthModule).useModule(TestAuthModule)
    .overrideModule(AdminModule).useModule(TestAdminModule)
    .overrideModule(PlanModule).useModule(TestPlanModule)
    .overrideModule(JarvisModule).useModule(TestJarvisModule)
    .compile();

  try {
    await module.init();
    const billing = module.select(BillingModule);
    expect(billing.get(BillingPaymentsController, { strict: true })).toBeInstanceOf(BillingPaymentsController);
    expect(billing.get(BillingPaymentsService, { strict: true })).toBeInstanceOf(BillingPaymentsService);
    const guard = billing.get(AdminGuard, { strict: true });
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { userId: 'user' } }) }),
    } as ExecutionContext;

    users.findById.mockResolvedValue({ role: UserRole.ADMIN });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(users.findById).toHaveBeenCalledWith('user');
    users.findById.mockResolvedValue({ role: UserRole.USER });
    await expect(guard.canActivate(context)).rejects.toThrow('Acceso restringido a administradores.');
    users.findById.mockResolvedValue(null);
    await expect(guard.canActivate(context)).rejects.toThrow('Acceso restringido a administradores.');
  } finally {
    await module.close();
  }
});
