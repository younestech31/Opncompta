import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';

const wasmUrl = resolve('node_modules/sql.js/dist/sql-wasm.wasm');

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('preview snapshot loading', () => {
  it('fails instead of starting a blank database when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { SqliteWasmAdapter } = await import('../sqliteWasmAdapter');
    await expect(SqliteWasmAdapter.create({ wasmUrl })).rejects.toThrow('IndexedDB');
  });

  it('fails on a read error and never tries to write a new blank snapshot', async () => {
    const put = vi.fn();
    const database = {
      transaction: vi.fn(() => ({
        objectStore: () => ({
          get: () => {
            const request: { error: Error; onerror?: () => void } = { error: new Error('read denied') };
            queueMicrotask(() => request.onerror?.());
            return request;
          },
          put,
        }),
      })),
      close: vi.fn(),
    };
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request: { result: typeof database; onsuccess?: () => void } = { result: database };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    });
    const { SqliteWasmAdapter } = await import('../sqliteWasmAdapter');
    await expect(SqliteWasmAdapter.create({ wasmUrl })).rejects.toThrow('read denied');
    expect(put).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalled();
  });
});
