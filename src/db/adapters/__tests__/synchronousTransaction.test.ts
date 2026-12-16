import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { resolve } from 'node:path';
import { BetterSqliteAdapter } from '../betterSqliteAdapter';
import { SqliteWasmAdapter } from '../sqliteWasmAdapter';
import type { SqliteDb } from '../../interfaces';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

describe.each(['native', 'wasm'] as const)('synchronous transactions: %s', (kind) => {
  async function makeDb(): Promise<SqliteDb> {
    return kind === 'native' ? new BetterSqliteAdapter({ filePath: ':memory:' })
      : SqliteWasmAdapter.create({ wasmUrl: resolve('node_modules/sql.js/dist/sql-wasm.wasm') });
  }
  it('rejects async callbacks before executing them', async () => {
    const db = await makeDb();
    try {
      let called = false;
      expect(() => db.transaction(async () => { called = true; })).toThrow(/synchronous/);
      expect(called).toBe(false);
    } finally { db.close(); }
  });
  it('rolls back if a non-async callback returns a thenable', async () => {
    const db = await makeDb();
    try {
      db.exec('CREATE TABLE tx_test (x INTEGER)');
      expect(() => db.transaction(() => {
        db.run('INSERT INTO tx_test VALUES (1)');
        return { then: () => {} };
      })).toThrow(/promise/);
      expect(db.all('SELECT * FROM tx_test')).toEqual([]);
      db.transaction(() => db.run('INSERT INTO tx_test VALUES (2)'));
      expect(db.all('SELECT * FROM tx_test')).toEqual([{ x: 2 }]);
    } finally {
      if (db instanceof SqliteWasmAdapter) await db.flushPersistence();
      db.close();
    }
  });
});
