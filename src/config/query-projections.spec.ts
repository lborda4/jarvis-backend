import { DataSource, DataSourceOptions, ObjectLiteral, Repository } from 'typeorm';
import { buildTypeOrmConfig } from './typeorm.config';
import { User } from '../auth/entities/user.entity';
import { UserCompany } from '../auth/entities/user-company.entity';
import { UsersRepository } from '../auth/repositories/users.repository';
import { UserCompaniesRepository } from '../auth/repositories/user-companies.repository';
import { Company } from '../company/entities/company.entity';
import { CompaniesRepository } from '../company/repositories/companies.repository';
import { ElectronicDocument } from '../electronic-document/entities/electronic-document.entity';
import { ElectronicDocumentsRepository } from '../electronic-document/repositories/electronic-documents.repository';
import { Integration } from '../integration/entities/integration.entity';
import { IntegrationsRepository } from '../integration/repositories/integrations.repository';

class OfflineDataSource extends DataSource {
  buildWithoutConnecting() { return this.buildMetadatas(); }
}

describe('SQL de consultas frecuentes sin datos innecesarios', () => {
  let source: OfflineDataSource;
  beforeAll(async () => {
    source = new OfflineDataSource({ ...buildTypeOrmConfig({ get: (key: string) => ({
      'database.url': 'postgres://test:test@localhost/test',
      'database.synchronize': false,
      'database.migrationsRun': false,
    })[key] } as never) as DataSourceOptions, migrations: [] });
    await source.buildWithoutConnecting();
  });

  function captureFindOne<T extends ObjectLiteral>(repository: Repository<T>) {
    let sql = '', parameters: unknown[] = [];
    jest.spyOn(repository, 'findOne').mockImplementation(async options => {
      [sql, parameters] = repository.createQueryBuilder('record').setFindOptions(options).getQueryAndParameters();
      return null;
    });
    return () => ({ sql, parameters });
  }

  function captureFind<T extends ObjectLiteral>(repository: Repository<T>) {
    let sql = '', parameters: unknown[] = [];
    jest.spyOn(repository, 'find').mockImplementation(async options => {
      [sql, parameters] = repository.createQueryBuilder('record').setFindOptions(options ?? {}).getQueryAndParameters();
      return [];
    });
    return () => ({ sql, parameters });
  }

  it('valida identidad, contraseña vigente, empresa y demo sin leer hashes ni datos comerciales', async () => {
    const repository = source.getRepository(UserCompany);
    const read = captureFindOne(repository);
    await new UserCompaniesRepository(repository).findForAuthentication('user-1', 'company-1');
    const { sql, parameters } = read();
    const selected = sql.split(' FROM ')[0];
    for (const field of ['email', 'active', 'role', 'password_changed_at', 'is_demo']) expect(selected).toContain(`"${field}"`);
    for (const field of ['password', 'next_pyme_token', 'commercial_activity', 'description', 'responsible']) expect(selected).not.toContain(`"${field}"`);
    expect(sql).toContain('"user_id" =');
    expect(sql).toContain('"company_id" =');
    expect(parameters).toEqual(['user-1', 'company-1']);
  });

  it('valida sesiones sin empresa conservando el control de cambio de contraseña', async () => {
    const repository = source.getRepository(User);
    const read = captureFindOne(repository);
    await new UsersRepository(repository).findForAuthentication('user-1');
    expect(read().sql).toContain('"password_changed_at"');
    expect(read().sql).not.toContain('"password"');
    expect(read().sql).not.toContain('JOIN');
    expect(read().parameters).toEqual(['user-1']);
  });

  it('obtiene el NIT y token de facturación sin unir usuarios ni integraciones', async () => {
    const repository = source.getRepository(Company);
    const read = captureFindOne(repository);
    await new CompaniesRepository(repository).findInvoiceContextById('company-1');
    expect(read().sql).toContain('"nit"');
    expect(read().sql).toContain('"next_pyme_token"');
    expect(read().sql).not.toContain('JOIN');
    expect(read().sql).not.toContain('"commercial_activity"');
    expect(read().parameters).toEqual(['company-1']);
  });

  it('lista documentos con el nombre de empresa sin repetir sus credenciales por factura', async () => {
    const repository = source.getRepository(ElectronicDocument);
    const query = repository.createQueryBuilder('document');
    jest.spyOn(repository, 'createQueryBuilder').mockReturnValue(query);
    jest.spyOn(query, 'getCount').mockResolvedValue(0);
    jest.spyOn(query, 'getMany').mockResolvedValue([]);
    await new ElectronicDocumentsRepository(repository).findAll({ companyId: 'company-1', page: 1, limit: 20 });
    const [sql, parameters] = query.getQueryAndParameters();
    expect(sql).toContain('"company"."name"');
    expect(sql).not.toContain('"next_pyme_token"');
    expect(sql).not.toContain('"commercial_activity"');
    expect(parameters).toContain('company-1');
    expect(query.expressionMap.take).toBe(20);
  });

  it('filtra la empresa en SQL para una operación individual y conserva el listado completo', async () => {
    const repository = source.getRepository(Company);
    const read = captureFind(repository);
    const companies = new CompaniesRepository(repository);
    await companies.findAllWithIntegrations('company-1');
    expect(read().sql).toContain('"record"."id" =');
    expect(read().parameters).toEqual(['company-1']);
    expect(read().sql).toContain('"plans"');
    await companies.findAllWithIntegrations();
    expect(read().sql).not.toContain(' WHERE ');
    expect(read().parameters).toEqual([]);
  });

  it('consulta proveedores y código del plan sin cargar credenciales ni datos comerciales', async () => {
    const repository = source.getRepository(Integration);
    const read = captureFind(repository);
    await new IntegrationsRepository(repository).findActiveProvidersByCompanyId('company-1');
    expect(read().sql).toContain('"provider"');
    expect(read().sql).toContain('JOIN');
    expect(read().sql).toContain('"code"');
    expect(read().sql).not.toContain('"credentials"');
    expect(read().sql).not.toContain('"top_up_operations"');
    expect(read().sql).toContain('"company_id" =');
    expect(read().sql).toContain('"active" =');
    expect(read().parameters).toEqual(['company-1', true]);
  });

  it('comprueba vigencia con certificados heredados sin traer credenciales, recargas ni planes', async () => {
    const repository = source.getRepository(Integration);
    const read = captureFind(repository);
    await new IntegrationsRepository(repository).findForSubscriptionAccess('company-1');
    const { sql, parameters } = read();
    for (const field of ['jarvis_certificate_term', 'tracking_period_start', 'subscription_status', 'subscription_started_at', 'created_at']) expect(sql).toContain(`"${field}"`);
    for (const field of ['credentials', 'top_up_operations', 'commercial_activity', 'document_limit', 'next_pyme_token']) expect(sql).not.toContain(`"${field}"`);
    expect(sql).not.toContain('"plans"');
    expect(sql).toContain('"active"');
    expect(parameters).toEqual(['company-1', true]);
  });
});
