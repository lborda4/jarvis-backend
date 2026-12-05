import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '../auth/auth.module';
import { AdminGuard } from '../admin/guards/admin.guard';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { PurchasesService } from './purchases.service';
import { PurchasesController, AdminPurchasesController } from './purchases.controller';
@Module({ imports: [HttpModule, AuthModule], controllers: [PurchasesController, AdminPurchasesController], providers: [PurchasesService, NextPymeApiClient, AdminGuard] })
export class PurchasesModule {}
