import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../adapters/betterSqliteAdapter';
import { NotaryService } from '../repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../seed/demoOfficeSeed';

function boot() {
  const db = new BetterSqliteAdapter({ filePath: ':memory:' });
  db.initSchema();
  seedDemoOfficeDataIfEmpty(db);
  return { db, service: new NotaryService(db) };
}
const count = (db: BetterSqliteAdapter, table: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;

describe('financial workflow guards', () => {
  it('rejects a duplicate cheque on one deposit slip without posting a journal or slip', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((item) => item.status === 'in_hand')!;
      const before = { journal: count(db, 'journal_entries'), slip: count(db, 'deposit_slips'), events: count(db, 'instrument_events') };
      expect(() => service.createDepositSlipAndDeposit({ accountCode: 'SDC', slipNumber: 'DUPLICATE', depositedAt: '2026-12-15', instrumentIds: [cheque.id, cheque.id], operatorName: 'test' })).toThrow(/مرتين/);
      expect(count(db, 'journal_entries')).toBe(before.journal);
      expect(count(db, 'deposit_slips')).toBe(before.slip);
      expect(count(db, 'instrument_events')).toBe(before.events);
      expect(service.getInstruments('SDC').find((i) => i.id === cheque.id)?.status).toBe('in_hand');
      expect(db.get<{ rule_code: string }>('SELECT rule_code FROM compliance_attempts ORDER BY id DESC LIMIT 1')?.rule_code).toBe('ERR_DUPLICATE_INSTRUMENT_IN_SLIP');
    } finally { db.close(); }
  });

  it('does not discard a contradictory tax-debt amount during recording', () => {
    const { db, service } = boot();
    try {
      const deposit = service.getSdcDeposits().find((item) => item.status === 'suspended')!;
      const original = count(db, 'tax_clearance_docs');
      expect(() => service.recordTaxClearanceDoc(deposit.id, { taxOfficeName: 'قباضة', documentRef: 'T1', issuedDate: '2026-12-15', hasDebt: false, verifiedDebtCentimes: 100 }, 'test')).toThrow(/دين/);
      expect(count(db, 'tax_clearance_docs')).toBe(original);
      expect(service.getSdcDeposits().find((item) => item.id === deposit.id)?.status).toBe('suspended');
      expect(db.get<{ rule_code: string }>('SELECT rule_code FROM compliance_attempts ORDER BY id DESC LIMIT 1')?.rule_code).toBe('ERR_TAX_DOC_INCONSISTENT');
    } finally { db.close(); }
  });

  it('does not clear a cheque in hand through statement matching before deposit', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((item) => item.status === 'in_hand')!;
      const statement = service.importTreasuryStatement({ accountCode: 'SDC', periodMonth: '2026-11', openingBalanceCentimes: 0, closingBalanceCentimes: cheque.amountCentimes, sourceFilename: 'test.csv', fileHash: 'new-hash', rows: [{ lineDate: '2026-11-30', credit: String(cheque.amountCentimes / 100), bankReference: 'NEW-MATCH' }], operatorName: 'test' });
      const line = db.get<{ id: number }>('SELECT id FROM treasury_statement_lines WHERE statement_id = ?', [statement.statementId])!;
      const before = count(db, 'journal_entries');
      expect(() => service.matchStatementLineToInstrument({ statementLineId: line.id, instrumentId: cheque.id, operatorName: 'test' })).toThrow();
      expect(count(db, 'journal_entries')).toBe(before);
      expect(db.get<{ matched_journal_entry_id: number | null }>('SELECT matched_journal_entry_id FROM treasury_statement_lines WHERE id = ?', [line.id])?.matched_journal_entry_id).toBeNull();
      expect(service.getInstruments('SDC').find((i) => i.id === cheque.id)?.status).toBe('in_hand');
    } finally { db.close(); }
  });

  it('cannot match a cleared cheque to a second statement line', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((item) => item.status === 'cleared')!;
      const statement = service.importTreasuryStatement({ accountCode: 'SDC', periodMonth: '2026-10', openingBalanceCentimes: 0, closingBalanceCentimes: cheque.amountCentimes, sourceFilename: 'test2.csv', fileHash: 'another-hash', rows: [{ lineDate: '2026-10-30', credit: String(cheque.amountCentimes / 100), bankReference: 'DUP-MATCH' }], operatorName: 'test' });
      const line = db.get<{ id: number }>('SELECT id FROM treasury_statement_lines WHERE statement_id = ?', [statement.statementId])!;
      const before = count(db, 'journal_entries');
      expect(() => service.matchStatementLineToInstrument({ statementLineId: line.id, instrumentId: cheque.id, operatorName: 'test' })).toThrow(/مسبقاً/);
      expect(count(db, 'journal_entries')).toBe(before);
      expect(db.get<{ matched_journal_entry_id: number | null }>('SELECT matched_journal_entry_id FROM treasury_statement_lines WHERE id = ?', [line.id])?.matched_journal_entry_id).toBeNull();
    } finally { db.close(); }
  });
  it('rejects the entire statement if a later row is contradictory', () => {
    const { db, service } = boot();
    try {
      const beforeStatements = count(db, 'treasury_statements');
      const beforeLines = count(db, 'treasury_statement_lines');
      expect(() => service.importTreasuryStatement({
        accountCode: 'SDC', periodMonth: '2026-08', openingBalanceCentimes: 0, closingBalanceCentimes: 3000,
        sourceFilename: 'bad.csv', fileHash: 'bad-file', operatorName: 'test', rows: [
          { lineDate: '2026-08-01', credit: '10', bankReference: 'ONE' },
          { lineDate: '2026-08-02', credit: '20', debit: '3', direction: 'credit', amount: '20', bankReference: 'TWO' },
        ],
      })).toThrow();
      expect(count(db, 'treasury_statements')).toBe(beforeStatements);
      expect(count(db, 'treasury_statement_lines')).toBe(beforeLines);
    } finally { db.close(); }
  });

  it('rejects a deposit dated before issuance without creating a slip or entry', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((i) => i.status === 'in_hand')!;
      const before = { slips: count(db, 'deposit_slips'), journal: count(db, 'journal_entries') };
      expect(() => service.createDepositSlipAndDeposit({ accountCode: 'SDC', slipNumber: 'EARLY', depositedAt: '0001-01-01', instrumentIds: [cheque.id], operatorName: 'test' })).toThrow(/يسبق/);
      expect(count(db, 'deposit_slips')).toBe(before.slips);
      expect(count(db, 'journal_entries')).toBe(before.journal);
      expect(service.getInstruments('SDC').find((i) => i.id === cheque.id)?.status).toBe('in_hand');
    } finally { db.close(); }
  });

  it('rejects a statement credit before the incoming cheque deposit and preserves the unmatched line', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((i) => i.status === 'in_hand')!;
      service.createDepositSlipAndDeposit({ accountCode: 'SDC', slipNumber: 'LATE-SLIP', depositedAt: '2099-01-02', instrumentIds: [cheque.id], operatorName: 'test' });
      const statement = service.importTreasuryStatement({ accountCode: 'SDC', periodMonth: '2099-01', openingBalanceCentimes: 0,
        closingBalanceCentimes: cheque.amountCentimes, sourceFilename: 'early.csv', fileHash: 'early-hash',
        rows: [{ lineDate: '2099-01-01', credit: String(cheque.amountCentimes / 100), bankReference: 'EARLY-CREDIT' }], operatorName: 'test' });
      const line = db.get<{ id: number }>('SELECT id FROM treasury_statement_lines WHERE statement_id = ?', [statement.statementId])!;
      const before = count(db, 'journal_entries');
      expect(() => service.matchStatementLineToInstrument({ statementLineId: line.id, instrumentId: cheque.id, operatorName: 'test' })).toThrow(/يسبق/);
      expect(count(db, 'journal_entries')).toBe(before);
      expect(db.get<{ matched_journal_entry_id: number | null }>('SELECT matched_journal_entry_id FROM treasury_statement_lines WHERE id = ?', [line.id])?.matched_journal_entry_id).toBeNull();
      expect(service.getInstruments('SDC').find((i) => i.id === cheque.id)?.status).toBe('deposited');
    } finally { db.close(); }
  });

  it('rejects invalid statement metadata without inserting statements or lines', () => {
    const { db, service } = boot();
    try {
      const before = { statements: count(db, 'treasury_statements'), lines: count(db, 'treasury_statement_lines') };
      const valid = { accountCode: 'OPN' as const, periodMonth: '2026-12', openingBalanceCentimes: 0, closingBalanceCentimes: 1000,
        sourceFilename: 'statement.csv', fileHash: 'test-hash', rows: [{ lineDate: '2026-12-01', credit: '10', bankReference: 'META-TEST' }], operatorName: 'test' };
      for (const override of [{ periodMonth: '2026-13' }, { periodMonth: '0000-01' }, { openingBalanceCentimes: 1.5 },
        { closingBalanceCentimes: Number.MAX_SAFE_INTEGER + 1 }, { sourceFilename: '  ' }, { fileHash: ' ' }]) {
        expect(() => service.importTreasuryStatement({ ...valid, ...override })).toThrow();
        expect(count(db, 'treasury_statements')).toBe(before.statements);
        expect(count(db, 'treasury_statement_lines')).toBe(before.lines);
      }
      expect(service.importTreasuryStatement(valid).importedCount).toBe(1);
    } finally { db.close(); }
  });

  it('allows a deposited cheque to clear once through a matching same-account statement line', () => {
    const { db, service } = boot();
    try {
      const cheque = service.getInstruments('SDC').find((item) => item.status === 'in_hand')!;
      service.createDepositSlipAndDeposit({ accountCode: 'SDC', slipNumber: 'S-NEW', depositedAt: '2026-12-03', instrumentIds: [cheque.id], operatorName: 'test' });
      const statement = service.importTreasuryStatement({ accountCode: 'SDC', periodMonth: '2026-09', openingBalanceCentimes: 0, closingBalanceCentimes: cheque.amountCentimes, sourceFilename: 'valid.csv', fileHash: 'valid-hash', rows: [{ lineDate: '2026-12-04', credit: String(cheque.amountCentimes / 100), bankReference: 'VALID-MATCH' }], operatorName: 'test' });
      const line = db.get<{ id: number }>('SELECT id FROM treasury_statement_lines WHERE statement_id = ?', [statement.statementId])!;
      const before = count(db, 'journal_entries');
      const entryId = service.matchStatementLineToInstrument({ statementLineId: line.id, instrumentId: cheque.id, operatorName: 'test' });
      expect(count(db, 'journal_entries')).toBe(before + 1);
      expect(service.getInstruments('SDC').find((i) => i.id === cheque.id)?.status).toBe('cleared');
      expect(db.get<{ matched_journal_entry_id: number }>('SELECT matched_journal_entry_id FROM treasury_statement_lines WHERE id = ?', [line.id])?.matched_journal_entry_id).toBe(entryId);
      expect(() => service.matchStatementLineToInstrument({ statementLineId: line.id, instrumentId: cheque.id, operatorName: 'test' })).toThrow();
      expect(count(db, 'journal_entries')).toBe(before + 1);
    } finally { db.close(); }
  });

});
