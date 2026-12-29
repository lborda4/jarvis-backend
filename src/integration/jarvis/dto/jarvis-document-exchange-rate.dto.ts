import { ApiProperty } from '@nestjs/swagger';

export class JarvisDocumentExchangeRateDto {
  @ApiProperty({ example: 'USD' })
  currency: string;
  @ApiProperty({ example: 3678.15, description: 'COP por una unidad de la moneda del documento.' })
  rate: number;
  @ApiProperty({ example: '2026-06-01' })
  date: string;
}
