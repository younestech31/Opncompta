import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../../adapters/betterSqliteAdapter';
import { NotaryService } from '../../repositories/notaryService';
import { initializeOfficeBaseline } from '../initializeOfficeBaseline';

describe('startup reference configuration', () => {
  it('starts without demo office, clients or transactions and supports an empty dashboard', () => {
    const db = new BetterSqliteAdapter({ filePath: ':memory:' });
    try {
      db.initSchema();
      initializeOfficeBaseline(db);
      initializeOfficeBaseline(db);
      for (const table of ['office_config', 'treasury_accounts', 'cheque_books', 'parties', 'dossiers', 'instruments', 'journal_entries', 'sdc_deposits', 'opn_receipts']) {
        expect(db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)?.count, table).toBe(0);
      }
      const service = new NotaryService(db);
      expect(service.getTodayDashboard('2026-12-15').officeReady).toBe(false);
      expect(service.getTariffVersion().tvaIsConfigTodo).toBe(true);
      expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM tariff_versions')?.count).toBe(1);
    } finally { db.close(); }
  });

  it('does not seed a fictitious office into an existing partially populated database', () => {
    const db = new BetterSqliteAdapter({ filePath: ':memory:' });
    try {
      db.initSchema();
      db.run("INSERT INTO parties (party_type, is_resident, full_name, address, nin) VALUES ('natural', 1, 'existing', 'address', '123456789')");
      initializeOfficeBaseline(db);
      expect(db.get<{ full_name: string }>('SELECT full_name FROM parties')?.full_name).toBe('existing');
      expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM treasury_accounts')?.count).toBe(0);
      expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM instruments')?.count).toBe(0);
    } finally { db.close(); }
  });
});
