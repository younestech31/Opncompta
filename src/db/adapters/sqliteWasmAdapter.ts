import initSqlJs, { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../migrations/sqlBundle';
import { RunResult, SqliteDb } from '../interfaces';

const IDB_NAME = 'notaire_treasury_wasm_v1';
const IDB_STORE = 'sqlite_snapshots';
const IDB_KEY = 'active_db';

async function loadFromIndexedDb(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(IDB_STORE, 'readonly');
      const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
      getReq.onsuccess = () => resolve(getReq.result instanceof Uint8Array ? getReq.result : null);
      getReq.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

async function saveToIndexedDb(bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    };
    req.onerror = () => resolve();
  });
}

export async function saveSnapshotToIndexedDb(bytes: Uint8Array): Promise<void> {
  await saveToIndexedDb(bytes);
}

export async function clearIndexedDbSnapshot(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        resolve();
        return;
      }
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    };
    req.onerror = () => resolve();
  });
}

export class SqliteWasmAdapter implements SqliteDb {
  public readonly mode = 'wasm_preview' as const;
  private txDepth = 0;

  private constructor(private readonly db: SqlJsDatabase) {
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  public static async create(options?: { wasmUrl?: string; resetPersisted?: boolean }): Promise<SqliteWasmAdapter> {
    const SQL = await initSqlJs({
      locateFile: () => options?.wasmUrl ?? '/sql-wasm.wasm',
    });
    const saved = options?.resetPersisted ? null : await loadFromIndexedDb();
    const db = saved ? new SQL.Database(saved) : new SQL.Database();
    const adapter = new SqliteWasmAdapter(db);
    adapter.exec(MIGRATION_0001_SQL);
    adapter.exec(MIGRATION_0002_SQL);
    return adapter;
  }

  public persist(): void {
    const bytes = this.db.export();
    void saveToIndexedDb(bytes);
  }

  public exec(sql: string): void {
    this.db.exec(sql);
    if (this.txDepth === 0) this.persist();
  }

  public run(sql: string, params: unknown[] = []): RunResult {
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
    const isOuter = this.txDepth === 0;
    this.txDepth += 1;
    if (isOuter) {
      this.db.run('BEGIN IMMEDIATE;');
    } else {
      this.db.run(`SAVEPOINT sp_${this.txDepth};`);
    }
    try {
      const result = fn();
      if (isOuter) {
        this.db.run('COMMIT;');
        this.persist();
      } else {
        this.db.run(`RELEASE SAVEPOINT sp_${this.txDepth};`);
      }
      return result;
    } catch (err) {
      try {
        if (isOuter) {
          this.db.run('ROLLBACK;');
        } else {
          this.db.run(`ROLLBACK TO SAVEPOINT sp_${this.txDepth};`);
        }
      } catch {
        // Ignore rollback error if already aborted by SQLite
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
