import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../../adapters/betterSqliteAdapter';
import { inspectDatabase } from '../inspectDatabase';

describe('read-only database inventory', () => {
  it('counts data, handles quoted names, and changes no rows or schema', () => {
    const db = new BetterSqliteAdapter({ filePath: ':memory:' });
    try {
      db.exec('CREATE TABLE "odd""name" (x); INSERT INTO "odd""name" VALUES (1), (2)');
      const before = db.all("SELECT type, name, sql FROM sqlite_master ORDER BY name");
      const report = inspectDatabase(db);
      expect(report.integrityOk).toBe(true);
      expect(report.foreignKeyViolationCount).toBe(0);
      expect(report.tables).toEqual([{ name: 'odd"name', rows: 2 }]);
      expect(report.migrationVersions).toBeNull();
      expect(db.all("SELECT type, name, sql FROM sqlite_master ORDER BY name")).toEqual(before);
      expect(db.all('SELECT x FROM "odd""name" ORDER BY x')).toEqual([{ x: 1 }, { x: 2 }]);
    } finally { db.close(); }
  });

  it('lists existing migration history without changing it', () => {
    const db = new BetterSqliteAdapter({ filePath: ':memory:' });
    try {
      db.exec('CREATE TABLE schema_migrations (version INTEGER); INSERT INTO schema_migrations VALUES (2), (1)');
      expect(inspectDatabase(db).migrationVersions).toEqual([1, 2]);
    } finally { db.close(); }
  });
});
