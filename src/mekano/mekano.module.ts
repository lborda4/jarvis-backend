import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../admin/guards/admin.guard';
import { MekanoController, AdminMekanoController } from './mekano.controller';
import { MekanoService } from './mekano.service';

@Module({
  imports: [AuthModule],
  controllers: [MekanoController, AdminMekanoController],
  providers: [MekanoService, AdminGuard],
})
export class MekanoModule {}
