import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { resolve } from 'node:path';
import { IndexedDbSnapshotStore } from '../indexedDbSnapshotStore';
import { SqliteWasmAdapter } from '../sqliteWasmAdapter';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

describe('IndexedDB snapshot compare-and-swap', () => {
  it('stores and reads historical binary snapshot format', async () => {
    const store = new IndexedDbSnapshotStore();
    expect(await store.load()).toBeNull();
    const bytes = new Uint8Array([1, 2, 3]);
    await store.saveIfUnchanged(null, bytes);
    expect(await store.load()).toEqual(bytes);
    await store.saveIfUnchanged(bytes, new Uint8Array([4]));
    expect(await store.load()).toEqual(new Uint8Array([4]));
  });

  it('atomically refuses a stale concurrent writer without replacing the winner', async () => {
    const a = new IndexedDbSnapshotStore();
    const b = new IndexedDbSnapshotStore();
    const initial = new Uint8Array([1]);
    await a.saveIfUnchanged(null, initial);
    const snapshotA = await a.load();
    const snapshotB = await b.load();
    const results = await Promise.allSettled([
      a.saveIfUnchanged(snapshotA, new Uint8Array([2])),
      b.saveIfUnchanged(snapshotB, new Uint8Array([3])),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const winningValue = (results[0].status === 'fulfilled') ? 2 : 3;
    expect(await a.load()).toEqual(new Uint8Array([winningValue]));
  });

  it('rejects corrupt stored values without overwriting them', async () => {
    await new Promise<void>((resolveOpen, reject) => {
      const request = indexedDB.open('notaire_treasury_wasm_v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sqlite_snapshots');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('sqlite_snapshots', 'readwrite');
        tx.objectStore('sqlite_snapshots').put('not binary', 'active_db');
        tx.oncomplete = () => { db.close(); resolveOpen(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
    const store = new IndexedDbSnapshotStore();
    await expect(store.load()).rejects.toThrow('غير صالحة');
    await expect(store.saveIfUnchanged(null, new Uint8Array([2]))).rejects.toThrow('نافذة أخرى');
    await expect(store.load()).rejects.toThrow('غير صالحة');
  });

  it('refuses overwriting an unexpected existing snapshot', async () => {
    const store = new IndexedDbSnapshotStore();
    await store.saveIfUnchanged(null, new Uint8Array([1]));
    await expect(store.saveIfUnchanged(null, new Uint8Array([2]))).rejects.toThrow('نافذة أخرى');
    expect(await store.load()).toEqual(new Uint8Array([1]));
  });

  it('preserves the winner and locks further mutations after an adapter conflict', async () => {
    const wasmUrl = resolve('node_modules/sql.js/dist/sql-wasm.wasm');
    const a = await SqliteWasmAdapter.create({ wasmUrl });
    const b = await SqliteWasmAdapter.create({ wasmUrl });
    try {
      a.exec('CREATE TABLE conflict_test (value TEXT)');
      a.run("INSERT INTO conflict_test VALUES ('winner')");
      await a.flushPersistence();
      b.exec('CREATE TABLE conflict_test (value TEXT)');
      b.run("INSERT INTO conflict_test VALUES ('loser')");
      await expect(b.flushPersistence()).rejects.toThrow('نافذة أخرى');
      // Allow the rejection handler to latch the failure before accepting more writes.
      await Promise.resolve();
      expect(() => b.run("INSERT INTO conflict_test VALUES ('after')")).toThrow('توقف التعديل');
      const reload = await SqliteWasmAdapter.create({ wasmUrl });
      try { expect(reload.all('SELECT value FROM conflict_test')).toEqual([{ value: 'winner' }]); }
      finally { reload.close(); }
    } finally { a.close(); b.close(); }
  });
});
