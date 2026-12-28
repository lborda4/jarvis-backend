import { BadRequestException } from '@nestjs/common';
import type { JarvisTercero } from '../entities/jarvis-tercero.entity';
import type { JarvisTercerosRepository } from '../repositories/jarvis-terceros.repository';
import type { NextPymeMasterCatalogService } from '../nextpyme/nextpyme-master-catalog.service';

/** Saved provider IDs are authoritative. Resolve and persist only legacy rows without an ID. */
export async function terceroDocumentIdentificationId(tercero: JarvisTercero, companyId: string, catalogs: NextPymeMasterCatalogService, repository: JarvisTercerosRepository): Promise<number> {
  if (tercero.typeDocumentIdentificationId != null) {
    if (!Number.isSafeInteger(tercero.typeDocumentIdentificationId) || tercero.typeDocumentIdentificationId < 1) throw new BadRequestException('Revisa el identificador de documento del tercero.');
    return tercero.typeDocumentIdentificationId;
  }
  const id = await catalogs.resolveDocumentIdentificationId(tercero.documentType, companyId);
  await repository.cacheDocumentIdentificationId({ ...tercero, companyId }, id);
  tercero.typeDocumentIdentificationId = id;
  return id;
}
