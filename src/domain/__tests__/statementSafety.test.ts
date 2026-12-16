import { describe, expect, it } from 'vitest';
import { normalizeStatementRows, type RawStatementRow } from '../statements';
import { dzdToCentimes } from '../money';

const base: RawStatementRow = { lineDate: '2024-02-29', bankReference: 'REF1' };
const normalize = (row: RawStatementRow) => normalizeStatementRows('SDC', [{ ...base, ...row }], new Set());

describe('statement import input integrity', () => {
  it('preserves valid credit and debit inputs and amount-direction inputs', () => {
    expect(normalize({ credit: '123.45', debit: '0' })[0]).toMatchObject({ direction: 'credit', amountCentimes: 12345 });
    expect(normalize({ debit: '1,50', direction: 'debit', amount: '1.50' })[0]).toMatchObject({ direction: 'debit', amountCentimes: 150 });
    expect(normalize({ direction: 'credit', amount: '2.00' })[0]).toMatchObject({ direction: 'credit', amountCentimes: 200 });
  });
  it.each([
    { credit: '10', debit: '20', direction: 'credit', amount: '10' },
    { credit: '10', debit: '-1' },
    { credit: '10', direction: 'debit' },
    { debit: '10', direction: 'unknown' },
    { debit: '10', amount: '11' },
    { direction: 'credit', amount: '0' },
  ])('rejects ambiguous or invalid amounts: %j', (row) => {
    expect(() => normalize(row)).toThrow();
  });
  it.each(['2026-02-29', '2026-13-01', '2026-04-31', '0000-01-01', '2026-00-01'])(
    'rejects impossible calendar date %s', (date) => {
      expect(() => normalize({ lineDate: date, credit: '10' })).toThrow();
      expect(() => normalize({ credit: '10', valueDate: date })).toThrow();
    }
  );
  it('does not silently round numeric inputs beyond centime precision', () => {
    expect(dzdToCentimes(1.25)).toBe(125);
    expect(() => dzdToCentimes(1.005)).toThrow();
    expect(() => dzdToCentimes('1.005')).toThrow();
    expect(() => dzdToCentimes(Number.POSITIVE_INFINITY)).toThrow();
  });
});
