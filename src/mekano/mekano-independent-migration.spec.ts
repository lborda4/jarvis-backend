import { MekanoIndependentImport1799000000000 } from '../migrations/1799000000000-MekanoIndependentImport';

it('snapshots legacy documents once and moves Mekano foreign keys to independent storage', async () => {
  const query = jest.fn(async (sql: string) => sql.startsWith('SELECT conname') ? [{ conname: 'old_document_fk' }] : []);
  await new MekanoIndependentImport1799000000000().up({ query } as any);
  const sql = query.mock.calls.map(call => call[0]).join('\n');
  expect(sql).toContain('CREATE TABLE mekano_documents');
  expect(sql).toContain('CREATE TABLE mekano_import_jobs');
  expect(sql).toContain('INSERT INTO mekano_documents');
  expect(sql).toContain('FROM purchase_download_documents d');
  expect(sql.match(/REFERENCES mekano_documents\(id\)/g)).toHaveLength(2);
  expect(sql).not.toMatch(/DELETE FROM purchase_download|UPDATE purchase_download|UPDATE integrations/);
  expect(sql).toContain('CREATE UNIQUE INDEX mekano_one_active_import_idx');
});
