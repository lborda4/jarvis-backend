import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { Company } from '../company/entities/company.entity';

type ForeignKey = { child: string; parent: string; childColumns: string[]; parentColumns: string[] };
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';

/** Delete child rows before parents, including children without their own company_id.
 * Catalogs/users/plans referenced by company data are parents, never deletion targets.
 * Every statement is scoped to the selected tenant; unknown cyclic dependencies fail closed.
 */
export function companyDeletionStatements(schema: string, tenantTables: string[], keys: ForeignKey[]): string[] {
  const owned = new Set(['companies', ...tenantTables]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of keys) if (owned.has(key.parent) && !owned.has(key.child)) {
      owned.add(key.child); changed = true;
    }
  }
  const order: string[] = [], visiting = new Set<string>(), visited = new Set<string>();
  const visit = (table: string) => {
    if (visiting.has(table)) throw new ConflictException('Hay relaciones circulares que impiden eliminar esta empresa de forma segura.');
    if (visited.has(table)) return;
    visiting.add(table);
    for (const key of keys) if (key.parent === table && key.child !== table && owned.has(key.child)) visit(key.child);
    visiting.delete(table); visited.add(table); order.push(table);
  };
  for (const table of owned) visit(table);
  const qualified = (table: string) => `${quote(schema)}.${quote(table)}`;
  let index = 0;
  const predicate = (table: string, alias: string): string => {
    if (table === 'companies') return `${alias}."id" = $1`;
    if (tenantTables.includes(table)) return `${alias}."company_id" = $1`;
    const parents = keys.filter(key => key.child === table && key.parent !== table && owned.has(key.parent));
    if (!parents.length) throw new ConflictException('No se pudo determinar la pertenencia de los datos a la empresa.');
    return '(' + parents.map(key => {
      const parentAlias = `p${index++}`;
      const match = key.childColumns.map((column, position) => `${alias}.${quote(column)} = ${parentAlias}.${quote(key.parentColumns[position])}`).join(' AND ');
      return `EXISTS (SELECT 1 FROM ${qualified(key.parent)} ${parentAlias} WHERE ${match} AND ${predicate(key.parent, parentAlias)})`;
    }).join(' OR ') + ')';
  };
  return [...order.filter(table => table !== 'companies'), 'companies'].map(table => `DELETE FROM ${qualified(table)} AS target WHERE ${predicate(table, 'target')}`);
}

export async function deleteCompanyAndData(db: DataSource, companyId: string, confirmationNit: unknown) {
  if (typeof confirmationNit !== 'string' || !confirmationNit.trim()) throw new BadRequestException('Escribe el NIT de la empresa para confirmar la eliminación.');
  try {
    return await db.transaction(async manager => {
      const company = await manager.getRepository(Company).findOne({ where: { id: companyId }, lock: { mode: 'pessimistic_write' } });
      if (!company) throw new NotFoundException('Empresa no encontrada.');
      if (company.nit !== confirmationNit.trim()) throw new BadRequestException('El NIT de confirmación no coincide con la empresa.');
      if (company.nit.replace(/[.\s-]/g, '') === '902086460') throw new BadRequestException('La empresa principal de Jarvis no se puede eliminar.');
      const [billing] = await manager.query('SELECT operations FROM jarvis_billing_environments WHERE company_id=$1 FOR UPDATE', [companyId]);
      if (billing && Object.keys(billing.operations ?? {}).length) throw new ConflictException('Hay operaciones de facturación en curso. Espera a que terminen antes de eliminar la empresa.');
      const [{ schema }] = await manager.query('SELECT current_schema() AS schema');
      const tables: Array<{ name: string }> = await manager.query(`SELECT c.relname AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
        WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND a.attname='company_id'
        AND a.atttypid='uuid'::regtype AND a.attnum>0 AND NOT a.attisdropped`, [schema]);
      const keys: ForeignKey[] = await manager.query(`SELECT child.relname AS child, parent.relname AS parent,
        ARRAY(SELECT a.attname FROM unnest(f.conkey) WITH ORDINALITY k(num,ord)
          JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=k.num ORDER BY k.ord) AS "childColumns",
        ARRAY(SELECT a.attname FROM unnest(f.confkey) WITH ORDINALITY k(num,ord)
          JOIN pg_attribute a ON a.attrelid=f.confrelid AND a.attnum=k.num ORDER BY k.ord) AS "parentColumns"
        FROM pg_constraint f JOIN pg_class child ON child.oid=f.conrelid JOIN pg_class parent ON parent.oid=f.confrelid
        JOIN pg_namespace cn ON cn.oid=child.relnamespace JOIN pg_namespace pn ON pn.oid=parent.relnamespace
        WHERE f.contype='f' AND cn.nspname=$1 AND pn.nspname=$1`, [schema]);
      for (const sql of companyDeletionStatements(schema, tables.map(table => table.name), keys)) await manager.query(sql, [companyId]);
      return { deletedCompanyId: company.id, message: 'Empresa y datos asociados eliminados.' };
    });
  } catch (error) {
    if ((error as { code?: string })?.code === '23503') throw new ConflictException('Hay datos relacionados que impiden eliminar la empresa. No se eliminó ningún dato.');
    throw error;
  }
}
