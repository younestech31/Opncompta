import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../adapters/betterSqliteAdapter';
import { NotaryService } from '../repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../seed/demoOfficeSeed';
import { DomainComplianceError } from '../../domain/errors';
import { dzdToCentimes } from '../../domain/money';
import { getInstrumentAmountLayerInfo } from '../../domain/instruments';
import { evaluateArt256DepositMilestones } from '../../domain/dossiers';

function createBootedMemoryDb(): { adapter: BetterSqliteAdapter; service: NotaryService } {
  const adapter = new BetterSqliteAdapter({ filePath: ':memory:' });
  adapter.initSchema();
  seedDemoOfficeDataIfEmpty(adapter);
  return { adapter, service: new NotaryService(adapter) };
}

describe('Unified Study 2026 — Deposits, Payment Methods, Lifecycle, and Reconciliation', () => {
  const op = 'الأستاذة سلمى بن عمار (الموثقة)';

  it('caps OPN_PROVISION_REFUND strictly on cleared OPN_TAX_PROVISIONS + OPN_ART6_ADVANCES (excludes in_hand/deposited/rejected and OPN_FEES_EARNED)', () => {
    const { adapter, service } = createBootedMemoryDb();
    try {
      const partyId = service.getParties()[0].id;
      const dossierId = service.createDossier({
        dossierNumber: 'DOS-REFUND-CAP',
        dossierType: 'hypotheque',
        taxProfile: 'ancien',
        prixDeclareCentimes: dzdToCentimes('1000000'),
        feePayerPartyId: partyId,
        parties: [{ partyId, role: 'buyer' }],
        operatorName: op,
      });

      // 1. In-hand OPN_TAX_PROVISIONS (NOT cleared) -> 0 refundable
      service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: 'bank_cheque',
        dossierId,
        partyId,
        opnIntakeTarget: 'OPN_TAX_PROVISIONS',
        instrumentNumber: 'INHAND-01',
        drawerBank: 'BNA',
        drawerName: 'طرف اختباري',
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('50000'),
        issueDate: '2026-12-01',
        markInHandImmediately: true,
        operatorName: op,
      });
      expect(service.getOpnProvisionBalanceForDossier(dossierId).remainingRefundableCentimes).toBe(0);

      // 2. Cleared OPN_FEES_EARNED -> NOT refundable as provision
      const feesIn = service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: 'transfer',
        dossierId,
        partyId,
        opnIntakeTarget: 'OPN_FEES_EARNED',
        instrumentNumber: 'TR-FEE-01',
        externalRef: 'VIR-FEE-01',
        drawerName: 'طرف اختباري',
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('80000'),
        issueDate: '2026-12-02',
        operatorName: op,
      });
      // 3. Cleared OPN_ART6_ADVANCES -> 25,000 DZD refundable
      const art6In = service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: 'electronic',
        dossierId,
        partyId,
        opnIntakeTarget: 'OPN_ART6_ADVANCES',
        instrumentNumber: 'TPE-ART6-01',
        externalRef: 'CIB-AUTH-991',
        drawerName: 'طرف اختباري',
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('25000'),
        issueDate: '2026-12-02',
        operatorName: op,
      });

      const st = service.importTreasuryStatement({
        accountCode: 'OPN',
        periodMonth: '2026-10',
        openingBalanceCentimes: 0,
        closingBalanceCentimes: dzdToCentimes('105000'),
        sourceFilename: 'opn-refund-cap.csv',
        fileHash: 'opn-refund-cap-hash',
        operatorName: op,
        rows: [
          { lineDate: '2026-12-03', credit: '80000.00', bankReference: 'ST-FEE-01', label: 'Virement honoraires' },
          { lineDate: '2026-12-03', credit: '25000.00', bankReference: 'ST-ART6-01', label: 'TPE provision art 6' },
        ],
      });
      const stLines = service.getStatementLines('OPN').filter((l) => l.statementId === st.statementId);
      service.matchStatementLineToInstrument({
        statementLineId: stLines.find((l) => l.bankReference === 'ST-FEE-01')!.id,
        instrumentId: feesIn.instrumentId,
        operatorName: op,
      });
      service.matchStatementLineToInstrument({
        statementLineId: stLines.find((l) => l.bankReference === 'ST-ART6-01')!.id,
        instrumentId: art6In.instrumentId,
        operatorName: op,
      });

      const bal = service.getOpnProvisionBalanceForDossier(dossierId);
      expect(bal.collectedClearedCentimes).toBe(dzdToCentimes('25000'));
      expect(bal.remainingRefundableCentimes).toBe(dzdToCentimes('25000'));

      const opnBook = service.getChequeBooks('OPN')[0];
      expect(() =>
        service.issueOpnOutgoingCheque({
          opnChequeBookId: opnBook.id,
          opnRole: 'OPN_PROVISION_REFUND',
          dossierId,
          payeeName: 'طرف اختباري',
          amountCentimes: dzdToCentimes('30000'),
          issueDate: '2026-12-04',
          supportingDocRef: 'OVER-CAP',
          operatorName: op,
        })
      ).toThrow();

      const okRefund = service.issueOpnOutgoingCheque({
        opnChequeBookId: opnBook.id,
        opnRole: 'OPN_PROVISION_REFUND',
        dossierId,
        payeeName: 'طرف اختباري',
        amountCentimes: dzdToCentimes('25000'),
        issueDate: '2026-12-04',
        supportingDocRef: 'OK-CAP',
        operatorName: op,
      });
      expect(okRefund).toBeGreaterThan(0);
      expect(service.getOpnProvisionBalanceForDossier(dossierId).remainingRefundableCentimes).toBe(0);
    } finally {
      adapter.close();
    }
  });

  it('keeps reconciliation balanced while SDC deposit is disbursed before statement debit, and reopens disbursed deposit when cheque is cancelled', () => {
    const { adapter, service } = createBootedMemoryDb();
    try {
      const suspendedDep = service.getSdcDeposits().find((d) => d.status === 'suspended')!;
      const sdcBook = service.getChequeBooks('SDC')[0];

      // DOS-2026-014 filed tax request on 2026-11-15 -> 30+ days passed by 2026-12-16 -> Art. 256 30-day timeout allowed!
      const alerts = evaluateArt256DepositMilestones({
        depositId: suspendedDep.id,
        dossierId: suspendedDep.dossierId!,
        dossierNumber: suspendedDep.dossierNumber!,
        depositKind: suspendedDep.depositKind,
        depositStatus: suspendedDep.status,
        contractSignedAt: suspendedDep.contractSignedAt,
        taxRequestFiledAt: suspendedDep.taxRequestFiledAt,
        taxResponseAt: suspendedDep.taxResponseAt,
        exemptionBasis: suspendedDep.exemptionBasis,
        todayIso: '2026-12-16',
      });
      expect(alerts.some((a) => a.kind === 'ART256_30D_READY')).toBe(true);

      // Before 30d without tax doc: blocks
      expect(() =>
        service.executeSdcSettlement({
          depositId: suspendedDep.id,
          sdcChequeBookId: sdcBook.id,
          issueDate: '2026-12-10',
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);

      // On 2026-12-16 (31 days after 2026-11-15): Art. 256 30-day timeout allows full payout to seller
      const beforeRec = service.getTodayDashboard('2026-12-16').sdcReconciliation;
      const res = service.executeSdcSettlement({
        depositId: suspendedDep.id,
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-12-16',
        operatorName: op,
      });
      expect(res.computation.settlementBasis).toBe('ART256_30D_TIMEOUT');
      expect(res.taxChequeId).toBeNull();
      expect(res.refundChequeId).not.toBeNull();

      const afterIssuanceDep = service.getSdcDeposits().find((d) => d.id === suspendedDep.id)!;
      expect(afterIssuanceDep.status).toBe('disbursed');

      // Reconciliation must remain balanced (uncashed outgoing cheque stays in transit, no phantom deficit!)
      const duringRec = service.getTodayDashboard('2026-12-16').sdcReconciliation;
      expect(duringRec.isDeficit).toBe(false);
      expect(duringRec.discrepancyCentimes).toBe(beforeRec.discrepancyCentimes);
      expect(duringRec.uncashedOutgoingChequesCentimes).toBe(suspendedDep.amountCentimes);

      // Cancelling the uncashed outgoing refund cheque posts a REVERSAL journal entry and reopens deposit from 'disbursed' -> 'suspended'
      const refundChq = service.getInstruments('SDC').find((i) => i.id === res.refundChequeId)!;
      service.updateInstrumentLifecycle({
        instrumentId: refundChq.id,
        toStatus: 'cancelled',
        reason: 'خطأ في تحرير الصك',
        actionDate: '2026-12-16',
        operatorName: op,
      });
      const reopenedDep = service.getSdcDeposits().find((d) => d.id === suspendedDep.id)!;
      expect(reopenedDep.status).toBe('suspended');
      expect(reopenedDep.settlement).toBeNull();
      expect(
        service.getJournalEntries('SDC').some((j) => j.entryType === 'REVERSAL' && j.instrumentId === refundChq.id)
      ).toBe(true);
    } finally {
      adapter.close();
    }
  });

  it('enforces Art. 257 VEFA 3-month clean tax extract, Art. 567 company_capital RC & 6-month refund, and locks arrhes/loan_deposit', () => {
    const { adapter, service } = createBootedMemoryDb();
    try {
      const parties = service.getParties();
      const subscriberId = parties[0].id;
      const managerId = parties[1].id;
      const promoterId = parties[2].id;
      const sdcBook = service.getChequeBooks('SDC')[0];

      // 1. VEFA dossier with promoter beneficiary + clean tax extract <= 3 months vs > 3 months
      const vefaDossier = service.createDossier({
        dossierNumber: 'DOS-VEFA-01',
        dossierType: 'vefa',
        taxProfile: 'vefa',
        prixDeclareCentimes: dzdToCentimes('8000000'),
        feePayerPartyId: subscriberId,
        parties: [
          { partyId: subscriberId, role: 'buyer' },
          { partyId: promoterId, role: 'promoter' },
        ],
        operatorName: op,
      });
      const vefaIn = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'transfer',
        dossierId: vefaDossier,
        partyId: subscriberId,
        sdcDepositKind: 'vefa_installment',
        instrumentNumber: 'TR-VEFA-01',
        externalRef: 'VIR-VEFA-01',
        drawerName: parties[0].fullName,
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('1500000'),
        issueDate: '2026-12-01',
        operatorName: op,
      });
      const stVefa = service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-01',
        openingBalanceCentimes: 62_000_000,
        closingBalanceCentimes: 62_000_000 + dzdToCentimes('1500000'),
        sourceFilename: 'vefa.csv',
        fileHash: 'vefa-hash',
        operatorName: op,
        rows: [{ lineDate: '2026-12-02', credit: '1500000.00', bankReference: 'ST-VEFA-01', label: 'VEFA transfer' }],
      });
      service.matchStatementLineToInstrument({
        statementLineId: service.getStatementLines('SDC').filter((l) => l.statementId === stVefa.statementId)[0].id,
        instrumentId: vefaIn.instrumentId,
        operatorName: op,
      });
      const vefaDep = service.getSdcDeposits().find((d) => d.incomingInstrumentId === vefaIn.instrumentId)!;
      expect(vefaDep.beneficiaryPartyId).toBe(promoterId);

      // Expired clean tax extract (> 3 months) rejects settlement
      service.recordSdcExemption({
        depositId: vefaDep.id,
        exemptionBasis: 'VEFA_CLEAN_TAX_EXTRACT_3M',
        exemptionDocRef: 'EXT-CLEAN-OLD',
        exemptionDocDate: '2026-07-01',
        operatorName: op,
      });
      expect(() =>
        service.executeSdcSettlement({
          depositId: vefaDep.id,
          paymentMethod: 'transfer',
          externalRef: 'OUT-VEFA-FAIL',
          issueDate: '2026-12-10',
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);

      // Valid clean tax extract <= 3 months succeeds via outgoing transfer WITHOUT consuming SDC cheque book serial
      const serialBefore = service.getChequeBooks('SDC').find((b) => b.id === sdcBook.id)!.nextExpectedNumber;
      service.recordSdcExemption({
        depositId: vefaDep.id,
        exemptionBasis: 'VEFA_CLEAN_TAX_EXTRACT_3M',
        exemptionDocRef: 'EXT-CLEAN-OK',
        exemptionDocDate: '2026-11-01',
        operatorName: op,
      });
      const vefaOut = service.executeSdcSettlement({
        depositId: vefaDep.id,
        paymentMethod: 'transfer',
        externalRef: 'VIR-OUT-VEFA-01',
        issueDate: '2026-12-10',
        operatorName: op,
      });
      expect(vefaOut.computation.settlementBasis).toBe('VEFA_PROMOTER_RELEASE');
      expect(service.getChequeBooks('SDC').find((b) => b.id === sdcBook.id)!.nextExpectedNumber).toBe(serialBefore);
      const vefaPayInst = service.getInstruments('SDC').find((i) => i.id === vefaOut.refundChequeId)!;
      expect(vefaPayInst.kind).toBe('transfer');
      expect(vefaPayInst.payeeName).toBe(parties[2].fullName);

      // 2. Art. 567 company_capital: blocks before 6 months without RC, allows 6m refund to subscriber, or immediate RC release to manager
      const sarlDossier = service.createDossier({
        dossierNumber: 'DOS-SARL-567',
        dossierType: 'societe',
        taxProfile: 'ancien',
        prixDeclareCentimes: dzdToCentimes('100000'),
        feePayerPartyId: subscriberId,
        parties: [
          { partyId: subscriberId, role: 'buyer' },
          { partyId: managerId, role: 'manager' },
        ],
        operatorName: op,
      });
      const capIn = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'transfer',
        dossierId: sarlDossier,
        partyId: subscriberId,
        sdcDepositKind: 'company_capital',
        instrumentNumber: 'TR-SARL-01',
        externalRef: 'VIR-SARL-01',
        drawerName: parties[0].fullName,
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('100000'),
        issueDate: '2026-01-10',
        subscribedAt: '2026-01-10',
        operatorName: op,
      });
      const runningBalAfterVefa = 62_000_000 + dzdToCentimes('1500000') - dzdToCentimes('1500000');
      const stSarl = service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-02',
        openingBalanceCentimes: 62_000_000 + dzdToCentimes('1500000'),
        closingBalanceCentimes: 62_000_000 + dzdToCentimes('1500000') + dzdToCentimes('100000'),
        sourceFilename: 'sarl.csv',
        fileHash: 'sarl-hash',
        operatorName: op,
        rows: [{ lineDate: '2026-01-12', credit: '100000.00', bankReference: 'ST-SARL-01', label: 'Capital SARL' }],
      });
      void runningBalAfterVefa;
      service.matchStatementLineToInstrument({
        statementLineId: service.getStatementLines('SDC').filter((l) => l.statementId === stSarl.statementId)[0].id,
        instrumentId: capIn.instrumentId,
        operatorName: op,
      });
      const capDep = service.getSdcDeposits().find((d) => d.incomingInstrumentId === capIn.instrumentId)!;
      expect(capDep.beneficiaryPartyId).toBe(managerId);

      // Before 6 months and without RC -> blocked
      expect(() =>
        service.executeSdcSettlement({
          depositId: capDep.id,
          sdcChequeBookId: sdcBook.id,
          issueDate: '2026-05-01',
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);

      // At 6 calendar months (2026-07-10) without RC -> refunded to subscriber (payer)
      const cap6m = service.executeSdcSettlement({
        depositId: capDep.id,
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-07-10',
        operatorName: op,
      });
      expect(cap6m.computation.settlementBasis).toBe('COMPANY_CAPITAL_6M_REFUND');
      const cap6mChq = service.getInstruments('SDC').find((i) => i.id === cap6m.refundChequeId)!;
      expect(cap6mChq.payeeName).toBe(parties[0].fullName);

      // With RC recorded -> pays company manager (verified on a second SARL deposit)
      const capIn2 = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'transfer',
        dossierId: sarlDossier,
        partyId: subscriberId,
        sdcDepositKind: 'company_capital',
        instrumentNumber: 'TR-SARL-02',
        externalRef: 'VIR-SARL-02',
        drawerName: parties[0].fullName,
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('100000'),
        issueDate: '2026-08-01',
        subscribedAt: '2026-08-01',
        operatorName: op,
      });
      const stSarl2 = service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-03',
        openingBalanceCentimes: 62_000_000 + dzdToCentimes('1600000'),
        closingBalanceCentimes: 62_000_000 + dzdToCentimes('1700000'),
        sourceFilename: 'sarl2.csv',
        fileHash: 'sarl2-hash',
        operatorName: op,
        rows: [{ lineDate: '2026-08-02', credit: '100000.00', bankReference: 'ST-SARL-02', label: 'Capital SARL 2' }],
      });
      service.matchStatementLineToInstrument({
        statementLineId: service.getStatementLines('SDC').filter((l) => l.statementId === stSarl2.statementId)[0].id,
        instrumentId: capIn2.instrumentId,
        operatorName: op,
      });
      const capDep2 = service.getSdcDeposits().find((d) => d.incomingInstrumentId === capIn2.instrumentId)!;
      service.recordSdcCompanyCapitalMilestone({
        depositId: capDep2.id,
        companyRcRef: 'RC-16/00-55511',
        companyRcDate: '2026-08-15',
        operatorName: op,
      });
      const capRc = service.executeSdcSettlement({
        depositId: capDep2.id,
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-08-20',
        operatorName: op,
      });
      expect(capRc.computation.settlementBasis).toBe('COMPANY_CAPITAL_RC');
      const capRcChq = service.getInstruments('SDC').find((i) => i.id === capRc.refundChequeId)!;
      expect(capRcChq.payeeName).toBe(parties[1].fullName);

      // 3. Seeded 'arrhes' deposit remains locked from disbursement ([تأكيد]) even if matched
      const arrhesInst = service.getInstruments('SDC').find((i) => i.instrumentNumber === 'CPA-774102')!;
      service.createDepositSlipAndDeposit({
        accountCode: 'SDC',
        slipNumber: 'SLIP-ARRHES-01',
        depositedAt: '2026-12-03',
        instrumentIds: [arrhesInst.id],
        operatorName: op,
      });
      const stArrhes = service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-04',
        openingBalanceCentimes: 62_000_000 + dzdToCentimes('1700000'),
        closingBalanceCentimes: 62_000_000 + dzdToCentimes('2000000'),
        sourceFilename: 'arrhes.csv',
        fileHash: 'arrhes-hash',
        operatorName: op,
        rows: [{ lineDate: '2026-12-05', credit: '300000.00', bankReference: 'ST-ARRHES-01', label: 'Arrhes' }],
      });
      service.matchStatementLineToInstrument({
        statementLineId: service.getStatementLines('SDC').filter((l) => l.statementId === stArrhes.statementId)[0].id,
        instrumentId: arrhesInst.id,
        operatorName: op,
      });
      const arrhesDep = service.getSdcDeposits().find((d) => d.incomingInstrumentId === arrhesInst.id)!;
      expect(() =>
        service.executeSdcSettlement({
          depositId: arrhesDep.id,
          sdcChequeBookId: sdcBook.id,
          issueDate: '2026-12-16',
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);
    } finally {
      adapter.close();
    }
  });

  it('handles direct electronic/transfer intakes without deposit slips, enforces externalRef, attributes unallocated SDC without synthetic slip, and computes 4 Amount Layers', () => {
    const { adapter, service } = createBootedMemoryDb();
    try {
      const partyId = service.getParties()[0].id;
      const dossierId = service.getDossiers()[0].id;

      // Electronic without externalRef throws
      expect(() =>
        service.recordIncomingInstrument({
          accountCode: 'OPN',
          kind: 'electronic',
          dossierId,
          partyId,
          opnIntakeTarget: 'OPN_FEES_EARNED',
          instrumentNumber: 'TPE-NO-REF',
          drawerName: 'كريم منصوري',
          payeeName: 'الموثق',
          amountCentimes: dzdToCentimes('15000'),
          issueDate: '2026-12-10',
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);

      // Electronic with externalRef skips deposit slip and clears with 2 journal entries on statement match
      const elec = service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: 'electronic',
        dossierId,
        partyId,
        opnIntakeTarget: 'OPN_FEES_EARNED',
        instrumentNumber: 'TPE-001',
        externalRef: 'TPE-AUTH-7741',
        drawerName: 'كريم منصوري',
        payeeName: 'الموثق',
        amountCentimes: dzdToCentimes('15000'),
        issueDate: '2026-12-10',
        operatorName: op,
      });
      expect(
        service.getInstruments('OPN').find((i) => i.id === elec.instrumentId)?.status
      ).toBe('recorded');
      expect(() =>
        service.createDepositSlipAndDeposit({
          accountCode: 'OPN',
          slipNumber: 'BAD-SLIP-ELEC',
          depositedAt: '2026-12-11',
          instrumentIds: [elec.instrumentId],
          operatorName: op,
        })
      ).toThrowError(DomainComplianceError);

      const stOpn = service.importTreasuryStatement({
        accountCode: 'OPN',
        periodMonth: '2026-05',
        openingBalanceCentimes: 0,
        closingBalanceCentimes: dzdToCentimes('15000'),
        sourceFilename: 'elec.csv',
        fileHash: 'elec-hash',
        operatorName: op,
        rows: [{ lineDate: '2026-12-11', credit: '15000.00', bankReference: 'ST-TPE-001', label: 'TPE batch' }],
      });
      service.matchStatementLineToInstrument({
        statementLineId: service.getStatementLines('OPN').filter((l) => l.statementId === stOpn.statementId)[0].id,
        instrumentId: elec.instrumentId,
        operatorName: op,
      });
      const clearedElec = service.getInstruments('OPN').find((i) => i.id === elec.instrumentId)!;
      expect(clearedElec.status).toBe('cleared');
      expect(clearedElec.clearanceDate).toBe('2026-12-11');
      expect(clearedElec.amountLayer.layer).toBe('cleared');
      expect(
        service.getJournalEntries('OPN').filter((j) => j.instrumentId === elec.instrumentId).length
      ).toBe(2);

      // Unallocated SDC credit attribution creates transfer instrument WITHOUT synthetic ATTR-* deposit slip
      const unalloc = service.getTodayDashboard('2026-12-16').unallocatedSdcItems[0];
      const attrDepositId = service.attributeUnallocatedSdcItem({
        unallocatedId: unalloc.id,
        dossierId,
        partyId,
        depositKind: 'contract_deposit',
        operatorName: op,
      });
      expect(
        adapter.all<{ slip_number: string }>(`SELECT slip_number FROM deposit_slips WHERE slip_number LIKE 'ATTR-%'`).length
      ).toBe(0);
      const attrDep = service.getSdcDeposits().find((d) => d.id === attrDepositId)!;
      expect(service.getInstruments('SDC').find((i) => i.id === attrDep.incomingInstrumentId)?.depositSlipId).toBeNull();

      // Verify 4 Amount Layers directly
      expect(getInstrumentAmountLayerInfo('in', 'in_hand').layer).toBe('in_office');
      expect(getInstrumentAmountLayerInfo('in', 'deposited').layer).toBe('in_transit');
      expect(getInstrumentAmountLayerInfo('out', 'clearing').layer).toBe('in_transit');
      expect(getInstrumentAmountLayerInfo('in', 'cleared').layer).toBe('cleared');
      expect(getInstrumentAmountLayerInfo('in', 'rejected').layer).toBe('in_office');
    } finally {
      adapter.close();
    }
  });
});
