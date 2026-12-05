import { SHARED_DEMO_COMPANY_ID } from '../../advisor/shared-demo.constants';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserCompany } from '../entities/user-company.entity';
import type { Company } from '../../company/entities/company.entity';
import type { AuthenticationUser } from './users.repository';

type AuthenticationMembership = Pick<UserCompany, 'id' | 'companyId'> & {
  user: AuthenticationUser | null;
  company: Pick<Company, 'id' | 'isDemo'> | null;
};

@Injectable()
export class UserCompaniesRepository {
  constructor(
    @InjectRepository(UserCompany)
    private readonly repository: Repository<UserCompany>,
  ) {}

  findActiveCompanyByUserId(userId: string): Promise<UserCompany | null> {
    return this.repository.findOne({
      where: { userId },
      relations: { company: true },
      order: { createdAt: 'ASC' },
    });
  }

  async findAllByUserId(userId: string, includeAdminDemo = false): Promise<UserCompany[]> {
    if (includeAdminDemo) await this.repository.manager.transaction(async manager => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`shared-demo-access:${userId}`]);
      await manager.query(
      `INSERT INTO user_companies (id, user_id, company_id)
       SELECT gen_random_uuid(), u.id, c.id FROM users u CROSS JOIN companies c
       WHERE u.id=$1 AND u.active=true AND u.role='admin'
         AND c.id=$2 AND c.is_demo=true
         AND NOT EXISTS (SELECT 1 FROM user_companies WHERE user_id=u.id AND company_id=c.id)
       ON CONFLICT DO NOTHING`, [userId, SHARED_DEMO_COMPANY_ID],
      );
    });
    return this.repository.find({
      where: { userId },
      select: { id: true, companyId: true, company: { id: true, name: true, nit: true, isDemo: true, jarvisModules: true } },
      relations: { company: true },
      order: { createdAt: 'ASC' },
    });
  }

  findByUserIdAndCompanyId(
    userId: string,
    companyId: string,
  ): Promise<UserCompany | null> {
    return this.repository.findOne({
      where: { userId, companyId },
      relations: { user: true, company: true },
    });
  }

  /** La validación de cada request no necesita credenciales ni datos comerciales. */
  findForAuthentication(userId: string, companyId: string): Promise<AuthenticationMembership | null> {
    return this.repository.findOne({
      where: { userId, companyId },
      select: {
        id: true,
        companyId: true,
        user: { id: true, email: true, active: true, role: true, passwordChangedAt: true },
        company: { id: true, isDemo: true },
      },
      relations: { user: true, company: true },
    });
  }

  create(data: Pick<UserCompany, 'userId' | 'companyId'>): UserCompany {
    return this.repository.create(data);
  }

  save(userCompany: UserCompany): Promise<UserCompany> {
    return this.repository.save(userCompany);
  }
}
