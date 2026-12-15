import Database from 'better-sqlite3';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../migrations/sqlBundle';
import { RunResult, SqliteDb } from '../interfaces';

export interface BetterSqliteOptions {
  filePath: string;
  sqlCipherKeyHex?: string;
}

export class BetterSqliteAdapter implements SqliteDb {
  public readonly mode = 'sqlcipher' as const;
  private readonly db: Database.Database;

  constructor(options: BetterSqliteOptions) {
    this.db = new Database(options.filePath);
    if (options.sqlCipherKeyHex) {
      // Applied when linked against SQLCipher / better-sqlite3-multiple-ciphers
      try {
        this.db.pragma(`key = "x'${options.sqlCipherKeyHex}'"`);
      } catch {
        // Standard SQLite fallback in non-SQLCipher test environments
      }
    }
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('journal_mode = WAL');
  }

  public initSchema(): void {
    this.db.exec(MIGRATION_0001_SQL);
    this.db.exec(MIGRATION_0002_SQL);
  }

  public exec(sql: string): void {
    this.db.exec(sql);
  }

  public run(sql: string, params: unknown[] = []): RunResult {
    const stmt = this.db.prepare(sql);
    const info = stmt.run(...params);
    return {
      changes: info.changes,
      lastInsertRowid: Number(info.lastInsertRowid),
    };
  }

  public get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const stmt = this.db.prepare(sql);
    return stmt.get(...params) as T | undefined;
  }

  public all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as T[];
  }

  public transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  public exportBytes(): Uint8Array {
    return this.db.serialize();
  }

  public close(): void {
    this.db.close();
  }
}
