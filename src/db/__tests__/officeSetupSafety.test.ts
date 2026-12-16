import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../adapters/betterSqliteAdapter';
import { NotaryService } from '../repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../seed/demoOfficeSeed';
import type { TreasuryAccountRecord } from '../../domain/office';

function account(code: 'SDC' | 'OPN'): TreasuryAccountRecord {
  return { code, accountNumber: `${code}-123`, certificateTitle: `${code} certificate`, certificateRef: `${code}-ref`, openedAt: '2024-02-29', authorizedSignatory: 'owner' };
}
function setupParams() {
  return {
    office: { notaryName: 'owner', officeAddress: 'address', wilayaTreasury: 'treasury', assujettiTva: true },
    sdcAccount: account('SDC'), opnAccount: account('OPN'),
    sdcFirstBook: { bookLabel: 'SDC Book', seriesFrom: 351, seriesTo: 400, issuedAt: '2024-03-01' },
    opnFirstBook: { bookLabel: 'OPN Book', seriesFrom: 951, seriesTo: 1000, issuedAt: '2024-03-02' }, operatorName: 'owner',
  };
}
function dbAndService() {
  const db = new BetterSqliteAdapter({ filePath: ':memory:' }); db.initSchema(); return { db, service: new NotaryService(db) };
}

describe('office setup integrity', () => {
  it('uses only the user-provided certificate and initial cheque book values', () => {
    const { db, service } = dbAndService();
    try {
      const params = setupParams();
      service.setupOfficeAndAccounts(params);
      expect(service.getTreasuryAccounts()).toEqual(expect.arrayContaining([expect.objectContaining(params.sdcAccount), expect.objectContaining(params.opnAccount)]));
      expect(service.getChequeBooks('SDC')[0]).toMatchObject(params.sdcFirstBook);
      expect(service.getChequeBooks('OPN')[0]).toMatchObject(params.opnFirstBook);
      for (const name of ['parties', 'dossiers', 'instruments', 'journal_entries']) {
        expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${name}`)?.n).toBe(0);
      }
    } finally { db.close(); }
  });
  it('rejects missing or impossible initial data without creating an office or accounts', () => {
    const { db, service } = dbAndService();
    try {
      const invalid = setupParams();
      invalid.sdcFirstBook.issuedAt = '2026-02-29';
      expect(() => service.setupOfficeAndAccounts(invalid)).toThrow();
      invalid.sdcFirstBook.issuedAt = '2024-03-01';
      invalid.sdcAccount.authorizedSignatory = '  ';
      expect(() => service.setupOfficeAndAccounts(invalid)).toThrow();
      invalid.sdcAccount.authorizedSignatory = 'owner';
      invalid.opnFirstBook.seriesTo = Number.MAX_SAFE_INTEGER + 1;
      expect(() => service.setupOfficeAndAccounts(invalid)).toThrow();
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM treasury_accounts')?.n).toBe(0);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM office_config')?.n).toBe(0);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM cheque_books')?.n).toBe(0);
    } finally { db.close(); }
  });
  it('does not silently reassign an account after activity and preserves linked records on edit', () => {
    const { db, service } = dbAndService();
    try {
      seedDemoOfficeDataIfEmpty(db);
      const existing = service.getTreasuryAccounts();
      const office = service.getOfficeConfig()!;
      const sdc = existing.find((item) => item.code === 'SDC')!;
      const opn = existing.find((item) => item.code === 'OPN')!;
      const sdcBook = service.getChequeBooks('SDC')[0];
      const opnBook = service.getChequeBooks('OPN')[0];
      const params = { office, sdcAccount: sdc, opnAccount: opn, sdcFirstBook: sdcBook, opnFirstBook: opnBook, operatorName: 'owner' };
      const initialJournal = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM journal_entries')!.n;
      expect(() => service.setupOfficeAndAccounts({ ...params, sdcAccount: { ...sdc, accountNumber: 'OTHER' } })).toThrow(/رقم حساب/);
      expect(service.getTreasuryAccounts().find((item) => item.code === 'SDC')?.accountNumber).toBe(sdc.accountNumber);
      service.setupOfficeAndAccounts({ ...params, office: { ...office, officeAddress: 'updated address' } });
      expect(service.getOfficeConfig()?.officeAddress).toBe('updated address');
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM journal_entries')?.n).toBe(initialJournal);
      expect(db.all('PRAGMA foreign_key_check')).toEqual([]);
    } finally { db.close(); }
  });
});
