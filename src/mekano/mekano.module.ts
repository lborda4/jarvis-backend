import { HttpModule } from '@nestjs/axios';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { MekanoImportService } from './mekano-import.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../admin/guards/admin.guard';
import { MekanoController, AdminMekanoController } from './mekano.controller';
import { MekanoService } from './mekano.service';

@Module({
  imports: [AuthModule, HttpModule],
  controllers: [MekanoController, AdminMekanoController],
  providers: [MekanoService, MekanoImportService, NextPymeApiClient, AdminGuard],
})
export class MekanoModule {}
