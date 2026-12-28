import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, IsNull, Repository } from 'typeorm';
import { JarvisTercero } from '../entities/jarvis-tercero.entity';

@Injectable()
export class JarvisTercerosRepository {
  constructor(
    @InjectRepository(JarvisTercero)
    private readonly repository: Repository<JarvisTercero>,
  ) {}

  findByCompany(companyId: string, search?: string): Promise<JarvisTercero[]> {
    const trimmedSearch = search?.trim();

    if (!trimmedSearch) {
      return this.repository.find({
        where: { companyId },
        order: { name: 'ASC', createdAt: 'DESC' },
      });
    }

    return this.repository.find({
      where: [
        { companyId, name: ILike(`%${trimmedSearch}%`) },
        { companyId, documentNumber: ILike(`%${trimmedSearch}%`) },
      ],
      order: { name: 'ASC', createdAt: 'DESC' },
    });
  }

  findByCompanyAndDocument(
    companyId: string,
    documentType: string,
    documentNumber: string,
    branchCode = 0,
  ): Promise<JarvisTercero | null> {
    return this.repository.findOne({
      where: { companyId, documentType, documentNumber, branchCode },
    });
  }

  create(
    data: Pick<
      JarvisTercero,
      | 'companyId'
      | 'integrationId'
      | 'documentType'
      | 'documentNumber'
      | 'checkDigit'
      | 'name'
      | 'entityType'
      | 'taxRegime'
      | 'taxResponsibility'
      | 'email'
      | 'phone'
      | 'address'
      | 'municipalityId'
      | 'typeRegimeId'
    > & { typeDocumentIdentificationId?: number | null; copyEmails?: string[]; paymentMethodId?: number | null; branchCode?: number },
  ): JarvisTercero {
    return this.repository.create(data);
  }

  findByIdAndCompany(id: string, companyId: string): Promise<JarvisTercero | null> {
    return this.repository.findOne({ where: { id, companyId } });
  }

  deleteByIdAndCompany(id: string, companyId: string) {
    return this.repository.delete({ id, companyId });
  }

  async cacheDocumentIdentificationId(tercero: Pick<JarvisTercero, 'id' | 'companyId' | 'documentType' | 'documentNumber'>, id: number): Promise<void> {
    await this.repository.update({ id: tercero.id, companyId: tercero.companyId, documentType: tercero.documentType,
      documentNumber: tercero.documentNumber, typeDocumentIdentificationId: IsNull() }, { typeDocumentIdentificationId: id });
  }
  save(tercero: JarvisTercero): Promise<JarvisTercero> {
    return this.repository.save(tercero);
  }
}
