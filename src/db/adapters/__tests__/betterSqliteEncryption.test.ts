import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../betterSqliteAdapter';

describe('native encryption fail-closed guard', () => {
  it('labels an in-memory test database as unencrypted', () => {
    const db = new BetterSqliteAdapter({ filePath: ':memory:' });
    try { expect(db.mode).toBe('sqlite_unencrypted'); } finally { db.close(); }
  });

  it('does not create a database when standard SQLite cannot provide SQLCipher', () => {
    const dir = mkdtempSync(join(tmpdir(), 'opn-cipher-test-'));
    try {
      const file = join(dir, 'office.sqlite');
      expect(() => new BetterSqliteAdapter({ filePath: file })).toThrow(/unencrypted/);
      expect(() => new BetterSqliteAdapter({ filePath: file, sqlCipherKeyHex: 'ab'.repeat(32) })).toThrow(/SQLCipher is unavailable/);
      expect(existsSync(file)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('does not change an existing file when encryption is unavailable or key is malformed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'opn-cipher-test-'));
    try {
      const file = join(dir, 'office.sqlite');
      const original = Buffer.from('existing data must remain unchanged');
      writeFileSync(file, original);
      expect(() => new BetterSqliteAdapter({ filePath: file })).toThrow(/unencrypted/);
      expect(() => new BetterSqliteAdapter({ filePath: file, sqlCipherKeyHex: 'bad-key' })).toThrow(/Invalid database encryption key/);
      expect(() => new BetterSqliteAdapter({ filePath: file, sqlCipherKeyHex: 'ab'.repeat(32) })).toThrow(/SQLCipher is unavailable/);
      expect(readFileSync(file)).toEqual(original);
      expect(existsSync(`${file}-wal`)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
