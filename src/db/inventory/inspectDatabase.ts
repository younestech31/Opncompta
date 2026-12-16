import type { SqliteDb } from '../interfaces';

export interface DatabaseInventory {
  integrityOk: boolean;
  foreignKeyViolationCount: number;
  tables: Array<{ name: string; rows: number }>;
  migrationVersions: number[] | null;
}

/** Read-only inventory; do not use it to decide automatically which source wins.
 * Names come from sqlite_master and are quoted before being used as identifiers. */
export function inspectDatabase(db: SqliteDb): DatabaseInventory {
  const integrity = db.all<Record<string, unknown>>('PRAGMA integrity_check');
  const integrityOk = integrity.length === 1 && Object.values(integrity[0])[0] === 'ok';
  const foreignKeyViolationCount = db.all('PRAGMA foreign_key_check').length;
  const names = db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  );
  const tables = names.map(({ name }) => {
    const quoted = `"${name.replace(/"/g, '""')}"`;
    const count = db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${quoted}`);
    if (!count || !Number.isSafeInteger(count.count) || count.count < 0) {
      throw new Error(`Could not count database table: ${name}`);
    }
    return { name, rows: count.count };
  });
  const hasMigrations = names.some(({ name }) => name === 'schema_migrations');
  const migrationVersions = hasMigrations
    ? db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version').map((row) => row.version)
    : null;
  return { integrityOk, foreignKeyViolationCount, tables, migrationVersions };
}
