import { describe, expect, it } from 'vitest';
import { validateNewChequeBook, type ChequeBookRecord } from '../chequeBook';

const book = (accountCode: 'SDC' | 'OPN', id: number): ChequeBookRecord => ({
  id, accountCode, bookLabel: `book-${id}`, seriesFrom: 10, seriesTo: 20, nextExpectedNumber: 10,
  status: 'active', issuedAt: '2026-01-01',
});

describe('cheque book validation', () => {
  it('does not let a cross-account warning hide a later same-account overlap', () => {
    expect(() => validateNewChequeBook([book('OPN', 1), book('SDC', 2)], { accountCode: 'SDC', bookLabel: 'new', seriesFrom: 15, seriesTo: 25 })).toThrow();
  });
  it('warns about cross-account overlap only when no same-account overlap exists', () => {
    expect(validateNewChequeBook([book('OPN', 1)], { accountCode: 'SDC', bookLabel: 'new', seriesFrom: 15, seriesTo: 25 }).crossAccountOverlapWarning).toBe(true);
  });
  it('requires a label and safe integer series', () => {
    expect(() => validateNewChequeBook([], { accountCode: 'SDC', bookLabel: ' ', seriesFrom: 1, seriesTo: 10 })).toThrow();
    expect(() => validateNewChequeBook([], { accountCode: 'SDC', bookLabel: 'new', seriesFrom: 1, seriesTo: Number.MAX_SAFE_INTEGER + 1 })).toThrow();
  });
});
