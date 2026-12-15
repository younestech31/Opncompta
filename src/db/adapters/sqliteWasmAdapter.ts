import initSqlJs, { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import { MIGRATION_0001_SQL, MIGRATION_0002_SQL } from '../migrations/sqlBundle';
import { RunResult, SqliteDb } from '../interfaces';
import { SnapshotQueue } from './snapshotQueue';

const IDB_NAME = 'notaire_treasury_wasm_v1';
const IDB_STORE = 'sqlite_snapshots';
const IDB_KEY = 'active_db';

// Shared by adapter snapshots and explicit snapshot writes in this renderer.
const snapshotQueue = new SnapshotQueue();

function openSnapshotStore(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB غير متاح؛ لا يمكن حفظ البيانات المحلية.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    let blocked = false;
    req.onsuccess = () => { if (blocked) req.result.close(); else resolve(req.result); };
    req.onerror = () => reject(req.error ?? new Error('فشل فتح التخزين المحلي.'));
    req.onblocked = () => { blocked = true; reject(new Error('فتح التخزين المحلي محجوب بنافذة أخرى.')); };
  });
}

async function loadFromIndexedDb(): Promise<Uint8Array | null> {
  const db = await openSnapshotStore();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        if (req.result === undefined) resolve(null);
        else if (req.result instanceof Uint8Array) resolve(req.result);
        else reject(new Error('صيغة لقطة قاعدة البيانات المخزنة غير صالحة.'));
      };
      req.onerror = () => reject(req.error ?? new Error('تعذرت قراءة قاعدة البيانات المحلية.'));
      tx.onabort = () => reject(tx.error ?? new Error('أُلغيت قراءة قاعدة البيانات المحلية.'));
    });
  } finally { db.close(); }
}

async function saveToIndexedDb(bytes: Uint8Array): Promise<void> {
  const db = await openSnapshotStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('تعذر حفظ قاعدة البيانات المحلية.'));
      tx.onabort = () => reject(tx.error ?? new Error('أُلغي حفظ قاعدة البيانات المحلية.'));
    });
  } finally { db.close(); }
}

export function saveSnapshotToIndexedDb(bytes: Uint8Array): Promise<void> {
  const copy = bytes.slice();
  return snapshotQueue.enqueue(() => saveToIndexedDb(copy));
}

export function flushIndexedDbSnapshots(): Promise<void> {
  return snapshotQueue.flush();
}

export class SqliteWasmAdapter implements SqliteDb {
  public readonly mode = 'wasm_preview' as const;
  private txDepth = 0;

  private constructor(private readonly db: SqlJsDatabase) {
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  public static async create(options?: { wasmUrl?: string }): Promise<SqliteWasmAdapter> {
    const SQL = await initSqlJs({
      locateFile: () => options?.wasmUrl ?? '/sql-wasm.wasm',
    });
    const saved = await loadFromIndexedDb();
    const db = saved ? new SQL.Database(saved) : new SQL.Database();
    const adapter = new SqliteWasmAdapter(db);
    adapter.exec(MIGRATION_0001_SQL);
    adapter.exec(MIGRATION_0002_SQL);
    await flushIndexedDbSnapshots();
    return adapter;
  }

  public persist(): void {
    const bytes = this.db.export();
    void saveSnapshotToIndexedDb(bytes).catch((err: unknown) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('notary-persistence-error', { detail: err instanceof Error ? err.message : String(err) }));
      }
    });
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
