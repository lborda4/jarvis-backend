import { ApiProperty } from '@nestjs/swagger';

export class UpdateAdminPlanRequestDto {
  commissionClass?: 'BASIC' | 'PLUS' | 'PRO' | 'CUSTOM' | null;
  commissionPercentage?: number | null;
  salePriceCop?: number | null;
  @ApiProperty({ maxLength: 255 })
  name: string;

  @ApiProperty({ nullable: true, minimum: 1, maximum: 2147483647, description: 'Cupo de documentos; null para un plan sin limite.' })
  documentLimit: number | null;
}

export class CreateAdminPlanRequestDto {
  @ApiProperty({ maxLength: 255 }) name: string;
  @ApiProperty({ enum: ['JARVIS', 'SIIGO', 'PURCHASE_DOWNLOADS'] }) product: 'JARVIS' | 'SIIGO' | 'PURCHASE_DOWNLOADS';
  @ApiProperty({ nullable: true, minimum: 1 }) documentLimit: number | null;
  @ApiProperty({ minimum: 0 }) salePriceCop: number;
  @ApiProperty({ enum: ['BASIC', 'PLUS', 'PRO', 'CUSTOM'] }) commissionClass: 'BASIC' | 'PLUS' | 'PRO' | 'CUSTOM';
  @ApiProperty({ required: false, minimum: 0, maximum: 100 }) commissionPercentage?: number | null;
  includedDocumentTypes?: import('../../electronic-document/enums/electronic-document-type.enum').ElectronicDocumentType[];
  jarvis?: Omit<import('../../plan/plan-commercial-terms').PlanCommercialTerms, 'priceCop'>;
}
