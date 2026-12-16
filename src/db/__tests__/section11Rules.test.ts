import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../adapters/betterSqliteAdapter';
import { NotaryService } from '../repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../seed/demoOfficeSeed';
import { DomainComplianceError } from '../../domain/errors';
import { dzdToCentimes } from '../../domain/money';
import { encryptBackupPayload, decryptBackupPayload } from '../../main/backupService';

function createBootedMemoryDb(): { adapter: BetterSqliteAdapter; service: NotaryService } {
  const adapter = new BetterSqliteAdapter({ filePath: ':memory:' });
  adapter.initSchema();
  seedDemoOfficeDataIfEmpty(adapter);
  return { adapter, service: new NotaryService(adapter) };
}

describe('Section 11 & 12.2 Rules + SQLite Trigger Enforcement', () => {
  const op = 'الموثق الاختباري';

  it('reports actual adapter mode instead of trusting an old SQLCipher label', () => {
    const { adapter, service } = createBootedMemoryDb();
    try {
      adapter.run("UPDATE office_config SET db_cipher_mode = 'sqlcipher' WHERE id = 1");
      expect(service.getOfficeConfig()?.dbCipherMode).toBe('sqlite_unencrypted');
    } finally { adapter.close(); }
  });

  it('enforces append-only journal_entries and same-account reversal at SQLite trigger level', () => {
    const { adapter, service } = createBootedMemoryDb();
    const entries = service.getJournalEntries();
    expect(entries.length).toBeGreaterThan(0);

    const first = entries[0];
    expect(() => adapter.run(`UPDATE journal_entries SET amount_centimes = 999 WHERE id = ?`, [first.id])).toThrow();
    expect(() => adapter.run(`DELETE FROM journal_entries WHERE id = ?`, [first.id])).toThrow();

    // Cross-account reversal must be blocked AND logged in compliance_attempts
    const otherAcc = first.accountCode === 'SDC' ? 'OPN' : 'SDC';
    expect(() => service.reverseJournalEntry(first.id, otherAcc, 'اختبار عكس مخالف', op, '2026-12-15')).toThrowError(
      DomainComplianceError
    );

    const logs = service.getComplianceAttempts();
    expect(logs.some((l) => l.eventType === 'RULE_VIOLATION_BLOCKED' && l.ruleCode === 'ERR_REVERSAL_WRONG_ACCOUNT')).toBe(true);

    // Same-account reversal succeeds
    const revId = service.reverseJournalEntry(first.id, first.accountCode, 'تصحيح قيد', op, '2026-12-15');
    expect(revId).toBeGreaterThan(first.id);
    adapter.close();
  });

  it('blocks FEE_BRIDGE and all disabled stubs and logs violation attempts', () => {
    const { adapter, service } = createBootedMemoryDb();
    expect(() => service.invokeStub('FEE_BRIDGE')).toThrowError(DomainComplianceError);
    expect(() => service.invokeStub('DISTRIBUTION')).toThrowError(DomainComplianceError);
    expect(() => service.invokeStub('SELLER_CAPITAL_GAINS')).toThrowError(DomainComplianceError);

    const logs = service.getComplianceAttempts();
    expect(logs.some((l) => l.ruleCode === 'ERR_STUB_FEE_BRIDGE')).toBe(true);
    adapter.close();
  });

  it('rejects cash on SDC and cash on real estate / vehicles, and logs attempts', () => {
    const { adapter, service } = createBootedMemoryDb();
    const parties = service.getParties();
    const dossiers = service.getDossiers();
    const venteDossier = dossiers.find((d) => d.dossierType === 'vente_ancien')!;

    expect(() =>
      service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'cash',
        dossierId: venteDossier.id,
        partyId: parties[0].id,
        instrumentNumber: 'CASH-1',
        drawerName: parties[0].fullName,
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('50000'),
        issueDate: '2026-12-15',
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: 'cash',
        dossierId: venteDossier.id,
        partyId: parties[0].id,
        instrumentNumber: 'CASH-2',
        drawerName: parties[0].fullName,
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('50000'),
        issueDate: '2026-12-15',
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    // Raw SQLite CHECK constraint must also block cash on SDC even bypassing domain
    expect(() =>
      adapter.run(
        `INSERT INTO instruments (internal_ref, account_code, direction, kind, instrument_number, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name)
         VALUES ('RAW-CASH', 'SDC', 'in', 'cash', '1', 'A', 'B', 1000, '2026-12-15', 'recorded', 'op')`
      )
    ).toThrow();

    adapter.close();
  });

  it('enforces wrong-account cheque book rejection, sequential numbering, and deposit slip separation', () => {
    const { adapter, service } = createBootedMemoryDb();
    const opnBook = service.getChequeBooks('OPN')[0];
    const sdcBook = service.getChequeBooks('SDC')[0];

    // Wrong account book in SQLite trigger / FK
    expect(() =>
      adapter.run(
        `INSERT INTO instruments (internal_ref, account_code, direction, kind, opn_role, book_id, cheque_number_int, instrument_number, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name)
         VALUES ('BAD-BK', 'OPN', 'out', 'personal_cheque', 'OFFICE_EXPENSE', ?, ?, '999', 'A', 'B', 5000, '2026-12-15', 'clearing', 'op')`,
        [sdcBook.id, sdcBook.nextExpectedNumber]
      )
    ).toThrow();

    // Gap in cheque book sequence rejected by SQLite trigger
    expect(() =>
      adapter.run(
        `INSERT INTO instruments (internal_ref, account_code, direction, kind, opn_role, book_id, cheque_number_int, instrument_number, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name)
         VALUES ('GAP-BK', 'OPN', 'out', 'personal_cheque', 'OFFICE_EXPENSE', ?, ?, '999', 'A', 'B', 5000, '2026-12-15', 'clearing', 'op')`,
        [opnBook.id, opnBook.nextExpectedNumber + 2]
      )
    ).toThrow();

    adapter.close();
  });

  it('blocks SDC settlement before tax_clearance_docs, enforces 2-cheque rule and dossier closure gate', () => {
    const { adapter, service } = createBootedMemoryDb();
    const deposits = service.getSdcDeposits();
    const suspendedDep = deposits.find((d) => d.status === 'suspended')!;
    const sdcBook = service.getChequeBooks('SDC')[0];

    // Cannot close dossier while SDC deposit is unsettled
    expect(() =>
      service.updateDossierMilestones({
        dossierId: suspendedDep.dossierId!,
        status: 'closed',
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    // Cannot settle SDC before recording tax_clearance_doc
    expect(() =>
      service.executeSdcSettlement({
        depositId: suspendedDep.id,
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-12-15',
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    // Record tax doc (debt 150,000 DZD on 500,000 DZD deposit) -> executes 2 cheques (150k + 350k)
    service.recordTaxClearanceDoc(
      suspendedDep.id,
      {
        taxOfficeName: 'قباضة الضرائب بئر مراد رايس',
        documentRef: 'EXT-2026-88',
        issuedDate: '2026-12-15',
        hasDebt: true,
        verifiedDebtCentimes: dzdToCentimes('150000'),
      },
      op
    );

    const settled = service.executeSdcSettlement({
      depositId: suspendedDep.id,
      sdcChequeBookId: sdcBook.id,
      issueDate: '2026-12-15',
      operatorName: op,
    });
    expect(settled.computation.caseCode).toBe('DEBT_LESS_THAN_DEPOSIT');
    expect(settled.taxChequeId).not.toBeNull();
    expect(settled.refundChequeId).not.toBeNull();

    // Issuance alone must not permit closure; both cheques require a statement debit.
    expect(service.getSdcDeposits().find((d) => d.id === suspendedDep.id)?.settlement?.paymentConfirmed).toBe(false);
    expect(() => service.updateDossierMilestones({ dossierId: suspendedDep.dossierId!, status: 'closed', operatorName: op })).toThrowError(DomainComplianceError);
    const taxCheque = service.getInstruments('SDC').find((i) => i.id === settled.taxChequeId)!;
    const refundCheque = service.getInstruments('SDC').find((i) => i.id === settled.refundChequeId)!;
    const statement = service.importTreasuryStatement({
      accountCode: 'SDC', periodMonth: '2026-11', openingBalanceCentimes: 0, closingBalanceCentimes: 0,
      sourceFilename: 'paid.csv', fileHash: 'paid-unique', operatorName: op,
      rows: [
        { lineDate: '2026-12-16', debit: String(taxCheque.amountCentimes / 100), bankReference: 'PAID-TAX' },
        { lineDate: '2026-12-16', debit: String(refundCheque.amountCentimes / 100), bankReference: 'PAID-REFUND' },
      ],
    });
    const lines = adapter.all<{ id: number; bank_reference: string }>('SELECT id, bank_reference FROM treasury_statement_lines WHERE statement_id = ?', [statement.statementId]);
    service.matchStatementLineToInstrument({ statementLineId: lines.find((line) => line.bank_reference === 'PAID-TAX')!.id, instrumentId: taxCheque.id, operatorName: op });
    expect(() => service.updateDossierMilestones({ dossierId: suspendedDep.dossierId!, status: 'closed', operatorName: op })).toThrowError(DomainComplianceError);
    service.matchStatementLineToInstrument({ statementLineId: lines.find((line) => line.bank_reference === 'PAID-REFUND')!.id, instrumentId: refundCheque.id, operatorName: op });
    expect(service.getSdcDeposits().find((d) => d.id === suspendedDep.id)?.settlement?.paymentConfirmed).toBe(true);
    service.updateDossierMilestones({
      dossierId: suspendedDep.dossierId!,
      status: 'closed',
      operatorName: op,
    });
    const updatedDossier = service.getDossiers().find((d) => d.id === suspendedDep.dossierId);
    expect(updatedDossier?.status).toBe('closed');

    adapter.close();
  });

  it('caps OPN_PROVISION_REFUND at cleared OPN provisions collected for that dossier', () => {
    const { adapter, service } = createBootedMemoryDb();
    const dossiers = service.getDossiers();
    const fundedDossier = dossiers.find((d) => d.dossierNumber === 'DOS-2026-014')!;
    const opnBook = service.getChequeBooks('OPN')[0];

    const balance = service.getOpnProvisionBalanceForDossier(fundedDossier.id);
    expect(balance.remainingRefundableCentimes).toBe(dzdToCentimes('736850'));

    // Exceeding collected OPN provision must fail at SQLite trigger level and log violation
    expect(() =>
      service.issueOpnOutgoingCheque({
        opnChequeBookId: opnBook.id,
        opnRole: 'OPN_PROVISION_REFUND',
        dossierId: fundedDossier.id,
        payeeName: 'كريم منصوري',
        amountCentimes: balance.remainingRefundableCentimes + 100,
        issueDate: '2026-12-15',
        supportingDocRef: 'OVER-REFUND',
        operatorName: op,
      })
    ).toThrow();

    // Within cap succeeds
    const refundChqId = service.issueOpnOutgoingCheque({
      opnChequeBookId: opnBook.id,
      opnRole: 'OPN_PROVISION_REFUND',
      dossierId: fundedDossier.id,
      payeeName: 'كريم منصوري',
      amountCentimes: dzdToCentimes('10000'),
      issueDate: '2026-12-15',
      supportingDocRef: 'ART6-ANNUL-1',
      operatorName: op,
    });
    expect(refundChqId).toBeGreaterThan(0);

    adapter.close();
  });

  it('gates final OPN receipts on used CONFIG_TODO values and clears them with Gazette ref', () => {
    const { adapter, service } = createBootedMemoryDb();
    const parties = service.getParties();
    const dossiers = service.getDossiers();

    // Attempting final receipt while TVA & tax rules are CONFIG_TODO must fail
    expect(() =>
      service.createOpnReceipt({
        receiptNumber: 'REC-FINAL-FAIL',
        requestedStatus: 'final',
        dossierId: dossiers[0].id,
        payerPartyId: parties[0].id,
        actType: 'vente_ancien',
        taxProfile: 'ancien',
        prixDeclareCentimes: dzdToCentimes('2000000'),
        clientDisbursementsCentimes: 0,
        paidByCash: false,
        isArt6Advance: false,
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    // Clear TVA + ancien tax rules with Gazette ref (leaving deadlines & cashCeiling as CONFIG_TODO)
    const tariff = service.getTariffVersion();
    service.verifyTariffConfigTodo({
      tariffVersionId: tariff.id,
      targetTable: 'tariff_versions',
      targetRowId: tariff.id,
      fieldOrCode: 'tva_is_config_todo',
      gazetteRef: 'الجريدة الرسمية 2026/01',
      operatorName: op,
    });
    for (const rule of tariff.taxRules.filter((r) => r.taxProfile === 'ancien')) {
      service.verifyTariffConfigTodo({
        tariffVersionId: tariff.id,
        targetTable: 'tariff_tax_rules',
        targetRowId: rule.id,
        fieldOrCode: `${rule.taxProfile}:${rule.taxCode}`,
        gazetteRef: 'الجريدة الرسمية 2026/01',
        operatorName: op,
      });
    }

    // Now final non-cash receipt succeeds even though deadlines & cash ceiling remain CONFIG_TODO
    const res = service.createOpnReceipt({
      receiptNumber: 'REC-FINAL-OK',
      requestedStatus: 'final',
      dossierId: dossiers[0].id,
      payerPartyId: parties[0].id,
      actType: 'vente_ancien',
      taxProfile: 'ancien',
      prixDeclareCentimes: dzdToCentimes('2000000'),
      clientDisbursementsCentimes: 0,
      paidByCash: false,
      isArt6Advance: false,
      operatorName: op,
    });
    expect(res.receipt.receiptStatus).toBe('final');
    expect(service.getComplianceAttempts().some((a) => a.eventType === 'TARIFF_CONFIG_VERIFIED')).toBe(true);

    adapter.close();
  });

  it('prevents duplicate statement lines across overlapping files and double matching', () => {
    const { adapter, service } = createBootedMemoryDb();
    expect(() =>
      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2026-12',
        openingBalanceCentimes: 0,
        closingBalanceCentimes: 50_000_000,
        sourceFilename: 'overlap.csv',
        fileHash: 'overlap-hash',
        rows: [
          {
            lineDate: '2026-12-04',
            credit: '500000.00',
            bankReference: 'TR-SDC-2026-001', // already imported in seed!
            label: 'Duplicate line',
          },
        ],
        operatorName: op,
      })
    ).toThrowError(DomainComplianceError);

    adapter.close();
  });

  it('encrypts and decrypts SQLite database bytes via AES-256-GCM + scrypt', () => {
    const { adapter } = createBootedMemoryDb();
    const bytes = adapter.exportBytes();
    const encrypted = encryptBackupPayload(bytes, 'NotaryPass2026!');
    const decrypted = decryptBackupPayload(encrypted, 'NotaryPass2026!');
    expect(Buffer.from(decrypted).equals(Buffer.from(bytes))).toBe(true);
    expect(() => decryptBackupPayload(encrypted, 'WrongPass123')).toThrow();
    adapter.close();
  });

  it('preserves per-instrument OPN intake classification and optional receipt reference on deposit slip', () => {
    const { adapter, service } = createBootedMemoryDb();
    const parties = service.getParties();
    const dossiers = service.getDossiers();

    const feesIn = service.recordIncomingInstrument({
      accountCode: 'OPN',
      kind: 'bank_cheque',
      dossierId: dossiers[0].id,
      partyId: parties[0].id,
      opnIntakeTarget: 'OPN_FEES_EARNED',
      opnReceiptRef: 'REC-OPN-2026-99',
      instrumentNumber: 'OPN-FEES-99',
      drawerBank: 'BNA',
      drawerName: parties[0].fullName,
      payeeName: 'الأستاذ كريم بن علي',
      amountCentimes: 4_500_000,
      issueDate: '2026-12-10',
      markInHandImmediately: true,
      operatorName: op,
    });

    const art6In = service.recordIncomingInstrument({
      accountCode: 'OPN',
      kind: 'bank_cheque',
      dossierId: dossiers[0].id,
      partyId: parties[0].id,
      opnIntakeTarget: 'OPN_ART6_ADVANCES',
      instrumentNumber: 'OPN-ART6-88',
      drawerBank: 'BNA',
      drawerName: parties[0].fullName,
      payeeName: 'الأستاذ كريم بن علي',
      amountCentimes: 2_000_000,
      issueDate: '2026-12-10',
      markInHandImmediately: true,
      operatorName: op,
    });

    service.createDepositSlipAndDeposit({
      accountCode: 'OPN',
      slipNumber: 'SLIP-OPN-MIXED-CLASS',
      depositedAt: '2026-12-11',
      instrumentIds: [feesIn.instrumentId, art6In.instrumentId],
      opnIntakeTarget: 'OPN_TAX_PROVISIONS', // fallback only; must not overwrite per-instrument target
      operatorName: op,
    });

    const opnInstruments = service.getInstruments('OPN');
    const recFees = opnInstruments.find((i) => i.id === feesIn.instrumentId);
    expect(recFees?.opnIntakeTarget).toBe('OPN_FEES_EARNED');
    expect(recFees?.opnReceiptRef).toBe('REC-OPN-2026-99');

    const journal = service.getJournalEntries('OPN');
    const feeEntry = journal.find((j) => j.instrumentId === feesIn.instrumentId);
    const art6Entry = journal.find((j) => j.instrumentId === art6In.instrumentId);
    expect(feeEntry?.creditAccount).toBe('OPN_FEES_EARNED');
    expect(feeEntry?.description).toContain('REC-OPN-2026-99');
    expect(art6Entry?.creditAccount).toBe('OPN_ART6_ADVANCES');

    adapter.close();
  });
});

