import { BadRequestException, ConflictException, NotFoundException, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminGuard } from './guards/admin.guard';
import { companyDeletionStatements, deleteCompanyAndData } from './delete-company';

const edge = (child: string, parent: string, column: string, target = 'id') => ({ child, parent, childColumns: [column], parentColumns: [target] });
it('orders payroll adjustments, tenant records and indirect children before their parents without deleting shared accounts or catalogs', () => {
  const sql = companyDeletionStatements('public', ['user_companies', 'integrations', 'advisor_sales', 'jarvis_payroll_documents'], [
    edge('user_companies', 'companies', 'company_id'), edge('user_companies', 'users', 'user_id'),
    edge('integrations', 'companies', 'company_id'), edge('integrations', 'plans', 'plan_id'),
    edge('advisor_sales', 'companies', 'company_id'), edge('advisor_commission_payout_items', 'advisor_sales', 'sale_id'),
    edge('advisor_commission_payout_items', 'advisor_commission_payouts', 'payout_id'),
    edge('jarvis_payroll_documents', 'companies', 'company_id'), edge('jarvis_payroll_documents', 'jarvis_payroll_documents', 'original_id'),
  ]);
  expect(sql.at(-1)).toBe('DELETE FROM "public"."companies" AS target WHERE target."id" = $1');
  expect(sql.findIndex(s => s.startsWith('DELETE FROM "public"."advisor_commission_payout_items"'))).toBeLessThan(sql.findIndex(s => s.startsWith('DELETE FROM "public"."advisor_sales"')));
  expect(sql.find(s => s.includes('advisor_commission_payout_items'))).toContain('p0."company_id" = $1');
  expect(sql.join('\n')).not.toMatch(/DELETE FROM "public"\."(users|plans|advisor_commission_payouts)"/);
  for (const statement of sql) expect(statement).toContain('$1');
});
it('supports composite relations and rejects ambiguous dependency cycles before any deletion', () => {
  expect(companyDeletionStatements('public', ['mekano_accounts', 'mekano_party_rules'], [edge('mekano_party_rules', 'mekano_accounts', 'company_id', 'company_id')])[0]).toContain('mekano_party_rules');
  expect(() => companyDeletionStatements('public', ['a', 'b'], [edge('a', 'b', 'parent_id'), edge('b', 'a', 'parent_id')])).toThrow(ConflictException);
});

function fixture() {
  const company = { id: 'client', nit: '900123456' };
  const deleted: string[] = [];
  const query = jest.fn(async (sql: string, parameters?: unknown[]) => {
    if (sql.startsWith('SELECT operations')) return [{ operations: {} }];
    if (sql.startsWith('SELECT current_schema')) return [{ schema: 'public' }];
    if (sql.includes('pg_attribute a ON a.attrelid=c.oid')) return [{ name: 'documents' }];
    if (sql.includes('FROM pg_constraint')) return [edge('documents', 'companies', 'company_id')];
    if (sql.startsWith('DELETE')) { expect(parameters).toEqual(['client']); deleted.push(sql); return []; }
    throw Error('Unexpected SQL');
  });
  const findOne = jest.fn(async () => company);
  const db = { transaction: jest.fn(async work => {
    try { return await work({ getRepository: () => ({ findOne }), query }); }
    catch (error) { deleted.length = 0; throw error; }
  }) };
  return { company, db, query, findOne, deleted };
}
it('requires exact confirmation and does not execute deletes on a mismatch or missing company', async () => {
  const f = fixture();
  await expect(deleteCompanyAndData(f.db as never, 'client', 'another-nit')).rejects.toBeInstanceOf(BadRequestException);
  expect(f.deleted).toEqual([]);
  f.findOne.mockResolvedValueOnce(null as never);
  await expect(deleteCompanyAndData(f.db as never, 'client', '900123456')).rejects.toBeInstanceOf(NotFoundException);
  expect(f.deleted).toEqual([]);
});
it('deletes only the confirmed company in one transaction and preserves the Jarvis issuer', async () => {
  const f = fixture();
  await expect(deleteCompanyAndData(f.db as never, 'client', '900123456')).resolves.toMatchObject({ deletedCompanyId: 'client' });
  expect(f.db.transaction).toHaveBeenCalledTimes(1);
  expect(f.deleted).toHaveLength(2);
  f.company.nit = '902086460'; f.deleted.length = 0;
  await expect(deleteCompanyAndData(f.db as never, 'client', '902086460')).rejects.toThrow('principal de Jarvis');
  expect(f.deleted).toEqual([]);
});
it('rolls back all deletes if a related constraint prevents cleanup', async () => {
  const f = fixture(); const original = f.query.getMockImplementation()!;
  f.query.mockImplementation(async (sql, params) => { if (sql.includes('DELETE FROM "public"."companies"')) throw Object.assign(Error('private constraint'), { code: '23503' }); return original(sql, params); });
  await expect(deleteCompanyAndData(f.db as never, 'client', '900123456')).rejects.toThrow('No se eliminó ningún dato');
  expect(f.deleted).toEqual([]);
});
it('blocks deletion during an active billing operation', async () => {
  const f = fixture(); f.query.mockResolvedValueOnce([{ operations: { running: 'send' } }] as never);
  await expect(deleteCompanyAndData(f.db as never, 'client', '900123456')).rejects.toBeInstanceOf(ConflictException);
  expect(f.deleted).toEqual([]);
});
it('protects DELETE with the database-backed admin guard, including direct HTTP calls', async () => {
  expect(Reflect.getMetadata(GUARDS_METADATA, AdminController)).toContain(AdminGuard);
  expect(Reflect.getMetadata(PATH_METADATA, AdminController.prototype.deleteCompany)).toBe('companies/:companyId');
  expect(Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.deleteCompany)).toBe(RequestMethod.DELETE);
  const users = { findById: jest.fn() }, guard = new AdminGuard(users as never);
  const context = { switchToHttp: () => ({ getRequest: () => ({ user: { userId: 'actor' } }) }) };
  for (const role of ['user', 'advisor']) {
    users.findById.mockResolvedValue({ role });
    await expect(guard.canActivate(context as never)).rejects.toThrow('administradores');
  }
  users.findById.mockResolvedValue({ role: 'admin' });
  await expect(guard.canActivate(context as never)).resolves.toBe(true);
});
