export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface SqliteDb {
  readonly mode: 'sqlcipher' | 'wasm_preview' | 'sqlite_unencrypted';
  exec(sql: string): void;
  run(sql: string, params?: unknown[]): RunResult;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
  transaction<T>(fn: () => T): T;
  exportBytes(): Uint8Array;
  close(): void;
}
