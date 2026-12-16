import { describe, expect, it } from 'vitest';
import { parseStatementFile } from '../statementParser';

function csv(text: string): File { return new File([text], 'statement.csv', { type: 'text/csv' }); }

describe('statement file parser safeguards', () => {
  it('parses a well-formed CSV and retains its SHA-256 hash', async () => {
    const parsed = await parseStatementFile(csv('date,reference,credit\n2026-12-01,ABC,100.00\n'));
    expect(parsed.rows).toEqual([{ lineDate: '2026-12-01', bankReference: 'ABC', credit: '100.00', valueDate: undefined, debit: undefined, direction: undefined, amount: undefined, label: undefined }]);
    expect(parsed.fileHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('rejects malformed quoted CSV rather than accepting partial rows', async () => {
    await expect(parseStatementFile(csv('date,reference,credit\n2026-12-01,"ABC,100.00'))).rejects.toThrow(/CSV/);
  });
  it('rejects exact and alias-duplicate columns', async () => {
    await expect(parseStatementFile(csv('date,reference,reference,credit\n2026-12-01,A,B,10'))).rejects.toThrow();
    await expect(parseStatementFile(csv('date,reference,ref,credit\n2026-12-01,A,B,10'))).rejects.toThrow();
  });
  it('rejects columns without a header and invalid UTF-8', async () => {
    await expect(parseStatementFile(csv('date,,credit\n2026-12-01,A,10'))).rejects.toThrow();
    const broken = new File([new Uint8Array([0xff, 0xfe, 0x00])], 'invalid.csv');
    await expect(parseStatementFile(broken)).rejects.toThrow();
  });
  it.each(['statement.xlsx', 'statement.xls', 'statement.txt'])('rejects unsupported file %s before reading it', async (name) => {
    const file = new File(['unused'], name);
    await expect(parseStatementFile(file)).rejects.toThrow();
  });
});
