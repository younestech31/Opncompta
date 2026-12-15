import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../../../db/adapters/betterSqliteAdapter';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../../../db/migrations/sqlBundle';
import { runMigrations, type Migration } from '../runner';

const migrations: Migration[] = [
  { version: 1, name: 'initial_schema', sql: MIGRATION_0001_SQL },
  { version: 2, name: 'triggers', sql: MIGRATION_0002_SQL },
];

function db() { return new BetterSqliteAdapter({ filePath: ':memory:' }); }

describe('explicit versioned migration foundation', () => {
  it('creates the real schema, records checksums and applies only once', () => {
    const adapter = db();
    try {
      runMigrations(adapter, migrations);
      expect(adapter.all('SELECT version FROM schema_migrations ORDER BY version')).toEqual([{ version: 1 }, { version: 2 }]);
      expect(adapter.get("SELECT name FROM sqlite_master WHERE name = 'journal_entries'")).toBeDefined();
      runMigrations(adapter, migrations);
      expect(adapter.all('SELECT version FROM schema_migrations')).toHaveLength(2);
    } finally { adapter.close(); }
  });

  it('upgrades a managed v1 database without losing data', () => {
    const adapter = db();
    try {
      runMigrations(adapter, migrations.slice(0, 1));
      adapter.run("INSERT INTO treasury_accounts (code, account_number, certificate_title, certificate_ref, opened_at, authorized_signatory) VALUES ('OPN', '123', 'test', 'ref', '2026-01-01', 'owner')");
      runMigrations(adapter, migrations);
      expect(adapter.get<{ account_number: string }>("SELECT account_number FROM treasury_accounts WHERE code = 'OPN'")?.account_number).toBe('123');
      expect(adapter.get("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_journal_no_delete'")).toBeDefined();
    } finally { adapter.close(); }
  });

  it('refuses legacy schemas without modifying them', () => {
    const adapter = db();
    try {
      adapter.exec('CREATE TABLE legacy (value TEXT); INSERT INTO legacy VALUES (\'preserved\')');
      expect(() => runMigrations(adapter, migrations)).toThrow(/legacy import/);
      expect(adapter.get('SELECT value FROM legacy')).toEqual({ value: 'preserved' });
      expect(adapter.get("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'")).toBeUndefined();
    } finally { adapter.close(); }
  });

  it('rolls back a failing migration and keeps the previous version and data', () => {
    const adapter = db();
    try {
      const first = [{ version: 1, name: 'one', sql: 'CREATE TABLE items (value TEXT); INSERT INTO items VALUES (\'safe\');' }];
      runMigrations(adapter, first);
      const bad = [...first, { version: 2, name: 'bad', sql: 'CREATE TABLE partial (x); INSERT INTO missing VALUES (1);' }];
      expect(() => runMigrations(adapter, bad)).toThrow();
      expect(adapter.get('SELECT value FROM items')).toEqual({ value: 'safe' });
      expect(adapter.get("SELECT name FROM sqlite_master WHERE name = 'partial'")).toBeUndefined();
      expect(adapter.all('SELECT version FROM schema_migrations')).toEqual([{ version: 1 }]);
    } finally { adapter.close(); }
  });

  it('rejects changed, missing, future and nonconsecutive migration histories', () => {
    const adapter = db();
    try {
      runMigrations(adapter, migrations);
      expect(() => runMigrations(adapter, [{ ...migrations[0], sql: migrations[0].sql + '\n-- changed' }, migrations[1]])).toThrow(/incompatible/);
      expect(() => runMigrations(adapter, migrations.slice(0, 1))).toThrow(/incompatible/);
      adapter.run('DELETE FROM schema_migrations WHERE version = 1');
      expect(() => runMigrations(adapter, migrations)).toThrow(/incompatible/);
      expect(() => runMigrations(adapter, [{ ...migrations[0], version: 2 }])).toThrow(/consecutively/);
    } finally { adapter.close(); }
  });
});
