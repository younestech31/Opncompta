import { createHash } from 'node:crypto';
import type { SqliteDb } from '../../db/interfaces';

/** Trusted, application-owned migrations only. Never accept SQL from the renderer. */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

type AppliedMigration = { version: number; name: string; checksum: string };

function checksum(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

function assertIntegrity(db: SqliteDb): void {
  const integrity = db.all<Record<string, unknown>>('PRAGMA integrity_check');
  if (integrity.length !== 1 || Object.values(integrity[0])[0] !== 'ok') {
    throw new Error('Database integrity check failed');
  }
  if (db.all('PRAGMA foreign_key_check').length !== 0) {
    throw new Error('Database foreign key check failed');
  }
}

/**
 * For fresh databases or databases already managed by this runner only.
 * A legacy database must first be inventoried and migrated through an explicit,
 * tested import path; the runner never adopts or modifies it implicitly.
 * Each migration and its version record commit together.
 */
export function runMigrations(db: SqliteDb, migrations: readonly Migration[]): void {
  for (let i = 0; i < migrations.length; i++) {
    const m = migrations[i];
    if (m.version !== i + 1 || !m.name.trim() || !m.sql.trim()) {
      throw new Error('Migration definitions must be nonempty and consecutively numbered from 1');
    }
  }

  db.transaction(() => {
    const objects = db.all<{ name: string; type: string }>(
      "SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type IN ('table', 'view', 'trigger', 'index')"
    );
    const hasRegistry = objects.some((item) => item.type === 'table' && item.name === 'schema_migrations');
    if (!hasRegistry && objects.length > 0) {
      throw new Error('Unversioned database requires explicit legacy import; no migration was performed');
    }
    assertIntegrity(db);
    if (!hasRegistry) {
      db.exec(`CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )`);
    }
    const applied = db.all<AppliedMigration>('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    for (let i = 0; i < applied.length; i++) {
      const existing = applied[i];
      const expected = migrations[i];
      if (!expected || existing.version !== i + 1 || existing.version !== expected.version ||
          existing.name !== expected.name || existing.checksum !== checksum(expected.sql)) {
        throw new Error('Database migration history is incompatible or has been modified');
      }
    }
  });

  for (const migration of migrations) {
    db.transaction(() => {
      const previous = db.get<AppliedMigration>(
        'SELECT version, name, checksum FROM schema_migrations WHERE version = ?', [migration.version]
      );
      if (previous) {
        if (previous.name !== migration.name || previous.checksum !== checksum(migration.sql)) {
          throw new Error('Database migration history changed during migration');
        }
        return;
      }
      const last = db.get<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations');
      if (Number(last?.version ?? 0) !== migration.version - 1) {
        throw new Error('Database migration history changed during migration');
      }
      db.exec(migration.sql);
      assertIntegrity(db);
      db.run('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)',
        [migration.version, migration.name, checksum(migration.sql)]);
    });
  }
}
