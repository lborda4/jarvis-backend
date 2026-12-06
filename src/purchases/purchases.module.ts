import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '../auth/auth.module';
import { NextPymeApiClient } from '../integration/jarvis/nextpyme/nextpyme-api.client';
import { PurchasesService } from './purchases.service';
import { PurchasesController } from './purchases.controller';
@Module({ imports: [HttpModule, AuthModule], controllers: [PurchasesController], providers: [PurchasesService, NextPymeApiClient] })
export class PurchasesModule {}
