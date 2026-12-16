import initSqlJs, { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../migrations/sqlBundle';
import { RunResult, SqliteDb } from '../interfaces';
import { SnapshotQueue } from './snapshotQueue';
import { IndexedDbSnapshotStore } from './indexedDbSnapshotStore';
import { assertSynchronousCallback, assertSynchronousResult } from '../synchronousTransaction';

export class SqliteWasmAdapter implements SqliteDb {
  public readonly mode = 'wasm_preview' as const;
  private txDepth = 0;
  private readonly snapshots = new SnapshotQueue();
  private persistenceFailure: Error | null = null;

  private constructor(
    private readonly db: SqlJsDatabase,
    private readonly store: IndexedDbSnapshotStore,
    private persistedBytes: Uint8Array | null,
  ) {
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  public static async create(options?: { wasmUrl?: string }): Promise<SqliteWasmAdapter> {
    const SQL = await initSqlJs({
      locateFile: () => options?.wasmUrl ?? '/sql-wasm.wasm',
    });
    const store = new IndexedDbSnapshotStore();
    const saved = await store.load();
    let db = saved ? new SQL.Database(saved) : new SQL.Database();
    let adapter = new SqliteWasmAdapter(db, store, saved);
    if (saved) {
      try {
        const cols = adapter.all<{ name: string }>('PRAGMA table_info(sdc_deposits)');
        const hasPromoter = cols.some((c) => c.name === 'promoter_party_id');
        if (cols.length > 0 && !hasPromoter) {
          db.close();
          db = new SQL.Database();
          adapter = new SqliteWasmAdapter(db, store, saved);
        }
      } catch {
        // Ignore and rebuild schema below
      }
    }
    adapter.exec(MIGRATION_0001_SQL);
    adapter.exec(MIGRATION_0002_SQL);
    await adapter.flushPersistence();
    return adapter;
  }

  public persist(): void {
    const bytes = this.db.export();
    void this.snapshots.enqueue(async () => {
      await this.store.saveIfUnchanged(this.persistedBytes, bytes);
      this.persistedBytes = bytes;
    }).catch((err: unknown) => {
      this.persistenceFailure = err instanceof Error ? err : new Error(String(err));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('notary-persistence-error', { detail: err instanceof Error ? err.message : String(err) }));
      }
    });
  }

  public flushPersistence(): Promise<void> {
    return this.snapshots.flush();
  }

  private assertWritable(): void {
    if (this.persistenceFailure) throw new Error(`توقف التعديل بسبب فشل الحفظ: ${this.persistenceFailure.message}`);
  }

  public exec(sql: string): void {
    this.assertWritable();
    this.db.exec(sql);
    if (this.txDepth === 0) this.persist();
  }

  public run(sql: string, params: unknown[] = []): RunResult {
    this.assertWritable();
    this.db.run(sql, params as SqlValue[]);
    const changes = this.db.getRowsModified();
    const rowIdRes = this.db.exec('SELECT last_insert_rowid() AS id');
    const lastInsertRowid = Number(rowIdRes[0]?.values[0]?.[0] ?? 0);
    if (this.txDepth === 0) this.persist();
    return { changes, lastInsertRowid };
  }

  public get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const rows = this.all<T>(sql, params);
    return rows[0];
  }

  public all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params as SqlValue[]);
      const results: T[] = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject() as unknown as T);
      }
      return results;
    } finally {
      stmt.free();
    }
  }

  public transaction<T>(fn: () => T): T {
    this.assertWritable();
    assertSynchronousCallback(fn);
    const isOuter = this.txDepth === 0;
    this.txDepth += 1;
    let started = false;
    try {
      if (isOuter) this.db.run('BEGIN IMMEDIATE;');
      else this.db.run(`SAVEPOINT sp_${this.txDepth};`);
      started = true;
      const result = fn();
      assertSynchronousResult(result);
      if (isOuter) {
        this.db.run('COMMIT;');
        started = false;
        this.persist();
      } else {
        this.db.run(`RELEASE SAVEPOINT sp_${this.txDepth};`);
        started = false;
      }
      return result;
    } catch (err) {
      if (started) {
        try {
          if (isOuter) this.db.run('ROLLBACK;');
          else {
            this.db.run(`ROLLBACK TO SAVEPOINT sp_${this.txDepth};`);
            this.db.run(`RELEASE SAVEPOINT sp_${this.txDepth};`);
          }
        } catch {
          // Preserve the original error; SQLite can already have aborted.
        }
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  public exportBytes(): Uint8Array {
    return this.db.export();
  }

  public close(): void {
    this.db.close();
  }
}
