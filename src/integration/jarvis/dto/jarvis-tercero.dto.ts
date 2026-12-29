import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JarvisDocumentType } from '../enums/jarvis-document-type.enum';
import { JarvisEntityType } from '../enums/jarvis-entity-type.enum';
import { JarvisTaxRegime } from '../enums/jarvis-tax-regime.enum';

export class CreateJarvisTerceroRequestDto {
  @ApiPropertyOptional({ type: Boolean, nullable: true, description: 'Residencia fiscal: true no residente, false residente, null sin definir.' })
  is_non_resident?: boolean | null;
  @ApiPropertyOptional({ description: 'ID real de type_document_identifications en NextPyme', minimum: 1 })
  type_document_identification_id?: number;
  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 2147483647, description: 'Sucursal numérica del tercero.' })
  branch_code?: number;
  @ApiPropertyOptional({
    type: [String],
    maxItems: 10,
    description: 'Correos para copia automática de documentos.',
  })
  copy_emails?: string[];
  @ApiProperty({
    type: String, description: 'Código de type_document_identifications de NextPyme o alias histórico NIT/CC/CE/PA',
    example: JarvisDocumentType.NIT,
  })
  document_type: string;

  @ApiProperty({ example: '900123456' })
  document_number: string;

  @ApiProperty({ example: 'Proveedor Ejemplo SAS' })
  name: string;

  @ApiPropertyOptional({ example: '1' })
  check_digit?: string;

  @ApiPropertyOptional({ enum: JarvisEntityType })
  entity_type?: JarvisEntityType;

  @ApiPropertyOptional({ enum: JarvisTaxRegime })
  tax_regime?: JarvisTaxRegime;

  @ApiPropertyOptional({
    example: 'R-99-PN',
    description:
      'Código de la tabla maestra de NextPyme type_liabilities. Por defecto R-99-PN (id 117).',
  })
  tax_responsibility?: string;

  @ApiPropertyOptional({ example: 'contacto@ejemplo.com' })
  email?: string;

  @ApiPropertyOptional({ example: '3001234567' })
  phone?: string;

  @ApiPropertyOptional({ example: 'Calle 100 #10-20' })
  address?: string;

  @ApiPropertyOptional({
    example: 149,
    description:
      'Id de la tabla maestra de NextPyme municipalities (ej. 149 Bogotá, D.C.).',
  })
  municipality_id?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Id de la tabla maestra de NextPyme type_regime. Por defecto 2 (No Responsable de IVA).',
  })
  type_regime_id?: number;

  @ApiPropertyOptional({ example: 42, description: 'ID de payment_methods de NextPyme: Efectivo o Consignación bancaria.' })
  payment_method_id?: number;
}

export class JarvisTerceroDto {
  @ApiPropertyOptional({ type: Boolean, nullable: true })
  is_non_resident?: boolean | null;
  @ApiPropertyOptional({ nullable: true })
  type_document_identification_id?: number | null;
  @ApiProperty({ default: 0, minimum: 0 })
  branch_code: number;
  @ApiProperty({ type: [String] })
  copy_emails: string[];
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String })
  document_type: string;

  @ApiProperty()
  document_number: string;

  @ApiPropertyOptional({ nullable: true })
  check_digit: string | null;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ enum: JarvisEntityType, nullable: true })
  entity_type: JarvisEntityType | null;

  @ApiPropertyOptional({ enum: JarvisTaxRegime, nullable: true })
  tax_regime: JarvisTaxRegime | null;

  @ApiProperty({ example: 'R-99-PN' })
  tax_responsibility: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true, example: 149 })
  municipality_id: number | null;

  @ApiPropertyOptional({ nullable: true, example: 2 })
  type_regime_id: number | null;

  @ApiPropertyOptional({ nullable: true, example: 42 })
  payment_method_id: number | null;

  @ApiPropertyOptional({ nullable: true, example: 'No Responsable de IVA' })
  type_regime_name: string | null;

  @ApiProperty()
  created_at: string;

  @ApiProperty()
  updated_at: string;
}

export class JarvisTercerosListResponseDto {
  @ApiProperty({ type: [JarvisTerceroDto] })
  items: JarvisTerceroDto[];

  @ApiProperty()
  total: number;
}

export class CreateJarvisTerceroResponseDto {
  @ApiProperty()
  success: boolean;

  @ApiProperty({ type: JarvisTerceroDto })
  tercero: JarvisTerceroDto;
}

export class LookupJarvisTerceroNitRequestDto {
  @ApiPropertyOptional({ minimum: 1 })
  type_document_identification_id?: number;
  @ApiProperty({
    type: String, description: 'Código de type_document_identifications de NextPyme o alias histórico NIT/CC/CE/PA',
    example: JarvisDocumentType.NIT,
  })
  document_type: string;

  @ApiProperty({ example: '900123456' })
  identification_number: string;
}

export class PendingJarvisSupplierDto {
  @ApiProperty({
    description:
      'Id de un documento electrónico pendiente de este proveedor — se usa para reanudar su preparación (y la de sus hermanos) apenas se crea el tercero.',
  })
  document_id: string;

  @ApiProperty({ type: String })
  document_type: string;

  @ApiProperty({ example: '900123456' })
  document_number: string;

  @ApiPropertyOptional({ nullable: true })
  name: string | null;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;
}

export class ListPendingJarvisSuppliersResponseDto {
  @ApiProperty({ type: [PendingJarvisSupplierDto] })
  items: PendingJarvisSupplierDto[];
}

export class CreateJarvisTercerosBulkItemDto {
  @ApiProperty({
    description:
      'Id de documento devuelto por GET terceros/pending — para reanudar la preparación de ese proveedor apenas se crea el tercero.',
  })
  document_id: string;

  @ApiProperty({
    type: String, description: 'Código de type_document_identifications de NextPyme o alias histórico NIT/CC/CE/PA',
    example: JarvisDocumentType.NIT,
  })
  document_type: string;

  @ApiProperty({ example: '900123456' })
  document_number: string;

  @ApiProperty({ example: 'Proveedor Ejemplo SAS' })
  name: string;

  @ApiPropertyOptional({ example: 'contacto@ejemplo.com' })
  email?: string;
}

export class CreateJarvisTercerosBulkRequestDto {
  @ApiProperty({ type: [CreateJarvisTercerosBulkItemDto] })
  suppliers: CreateJarvisTercerosBulkItemDto[];
}

export class CreateJarvisTercerosBulkResponseDto {
  @ApiProperty({ description: 'Terceros creados.' })
  created: number;

  @ApiProperty({
    description:
      'Proveedores omitidos porque ya existía un tercero con ese documento (no se considera un error).',
  })
  skipped: number;
}

export class LookupJarvisTerceroNitResponseDto {
  @ApiProperty()
  found: boolean;

  @ApiProperty()
  document_number: string;

  @ApiPropertyOptional({ nullable: true })
  check_digit: string | null;

  @ApiPropertyOptional({ nullable: true })
  name: string | null;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true })
  cityCode: string | null;

  @ApiPropertyOptional({ nullable: true })
  cityName: string | null;

  @ApiPropertyOptional({ nullable: true })
  stateCode: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ID interno del municipio en NextPyme; no es el código DANE.',
  })
  municipalityId?: number | null;
}

export class JarvisTypeLiabilityDto {
  @ApiProperty({ example: 117 })
  id: number;

  @ApiProperty({ example: 'R-99-PN' })
  code: string;

  @ApiProperty({ example: 'No aplica - Otros' })
  name: string;
}

export class ListJarvisTypeLiabilitiesResponseDto {
  @ApiProperty({ type: [JarvisTypeLiabilityDto] })
  items: JarvisTypeLiabilityDto[];
}

export class JarvisMunicipalityDto {
  @ApiProperty({ example: 149 })
  id: number;

  @ApiPropertyOptional({ example: '11001', nullable: true })
  code: string | null;

  @ApiProperty({ example: 'Bogotá, D.C.' })
  name: string;
}

export class ListJarvisMunicipalitiesResponseDto {
  @ApiProperty({ type: [JarvisMunicipalityDto] })
  items: JarvisMunicipalityDto[];
}

export class JarvisTypeRegimeDto {
  @ApiProperty({ example: 2 })
  id: number;

  @ApiPropertyOptional({ example: '2', nullable: true })
  code: string | null;

  @ApiProperty({ example: 'No Responsable de IVA' })
  name: string;
}

export class ListJarvisTypeRegimesResponseDto {
  @ApiProperty({ type: [JarvisTypeRegimeDto] })
  items: JarvisTypeRegimeDto[];
}
