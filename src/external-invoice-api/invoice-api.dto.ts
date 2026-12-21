import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BadRequestException } from '@nestjs/common';

export class InvoiceLookupDto {
  @ApiProperty({
    description: 'CUFE de 96 caracteres hexadecimales.',
    minLength: 96,
    maxLength: 96,
  })
  cufe: string;
}

export class CreateInvoiceApiKeyDto {
  name: string;

  @ApiPropertyOptional({ default: 30, maximum: 60 })
  requestsPerMinute?: number;

  @ApiPropertyOptional({ default: 1000, maximum: 10000 })
  dailyLimit?: number;

  expiresAt?: string;
}

function object(input: unknown, allowed: string[]): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))
  )
    throw new BadRequestException('La solicitud contiene campos inválidos.');
  return input as Record<string, unknown>;
}

export function parseInvoiceLookup(input: unknown): InvoiceLookupDto {
  const body = object(input, ['cufe']);
  if (typeof body.cufe !== 'string' || !/^[a-fA-F0-9]{96}$/.test(body.cufe))
    throw new BadRequestException(
      'cufe debe contener exactamente 96 caracteres hexadecimales.',
    );
  return { cufe: body.cufe.toLowerCase() };
}

export function parseCreateInvoiceApiKey(
  input: unknown,
): CreateInvoiceApiKeyDto {
  const body = object(input, [
    'name',
    'requestsPerMinute',
    'dailyLimit',
    'expiresAt',
  ]);
  if (
    typeof body.name !== 'string' ||
    body.name.trim().length < 3 ||
    body.name.trim().length > 80
  )
    throw new BadRequestException(
      'El nombre debe tener entre 3 y 80 caracteres.',
    );
  for (const [field, maximum] of [
    ['requestsPerMinute', 60],
    ['dailyLimit', 10000],
  ] as const) {
    if (
      body[field] !== undefined &&
      (!Number.isInteger(body[field]) ||
        Number(body[field]) < 1 ||
        Number(body[field]) > maximum)
    )
      throw new BadRequestException(`Revisa el límite ${field}.`);
  }
  if (
    body.expiresAt !== undefined &&
    (typeof body.expiresAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(
        body.expiresAt,
      ))
  )
    throw new BadRequestException(
      'expiresAt debe ser una fecha ISO 8601 con zona horaria.',
    );
  return {
    ...body,
    name: body.name.trim(),
  } as unknown as CreateInvoiceApiKeyDto;
}
