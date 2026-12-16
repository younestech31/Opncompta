import Database from 'better-sqlite3';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../migrations/sqlBundle';
import { RunResult, SqliteDb } from '../interfaces';
import { assertSynchronousCallback, assertSynchronousResult } from '../synchronousTransaction';

export interface BetterSqliteOptions {
  filePath: string;
  sqlCipherKeyHex?: string;
}

export class BetterSqliteAdapter implements SqliteDb {
  public readonly mode: 'sqlcipher' | 'sqlite_unencrypted';
  private readonly db: Database.Database;

  constructor(options: BetterSqliteOptions) {
    if (options.sqlCipherKeyHex === undefined && options.filePath !== ':memory:') {
      throw new Error('Refusing to open an unencrypted native database file');
    }
    this.mode = options.sqlCipherKeyHex === undefined ? 'sqlite_unencrypted' : 'sqlcipher';
    // Verify cipher support using an in-memory probe before touching a file.
    // Standard SQLite silently accepts unknown PRAGMAs, so PRAGMA key alone
    // cannot demonstrate encryption. Never fall back when a key is requested.
    if (options.sqlCipherKeyHex !== undefined) {
      if (!/^[0-9a-fA-F]{64}$/.test(options.sqlCipherKeyHex)) {
        throw new Error('Invalid database encryption key');
      }
      const probe = new Database(':memory:');
      try {
        const version = probe.pragma('cipher_version', { simple: true });
        if (typeof version !== 'string' || !version.trim()) {
          throw new Error('SQLCipher is unavailable; refusing to open the database');
        }
      } finally {
        probe.close();
      }
    }
    this.db = new Database(options.filePath);
    try {
      if (options.sqlCipherKeyHex !== undefined) {
        this.db.pragma(`key = "x'${options.sqlCipherKeyHex}'"`);
        // Force page access to detect a wrong key or incompatible plaintext DB.
        this.db.prepare('SELECT count(*) FROM sqlite_master').get();
      }
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('journal_mode = WAL');
    } catch (err) {
      this.db.close();
      throw err;
    }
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
    assertSynchronousCallback(fn);
    return this.db.transaction(() => {
      const result = fn();
      assertSynchronousResult(result);
      return result;
    })();
  }

  public exportBytes(): Uint8Array {
    return this.db.serialize();
  }

  public close(): void {
    this.db.close();
  }
}
