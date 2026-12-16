import { describe, expect, it } from 'vitest';
import { BetterSqliteAdapter } from '../adapters/betterSqliteAdapter';
import { NotaryService } from '../repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../seed/demoOfficeSeed';
import { DomainComplianceError } from '../../domain/errors';

function bootCleanDb(): { adapter: BetterSqliteAdapter; service: NotaryService } {
  const adapter = new BetterSqliteAdapter({ filePath: ':memory:' });
  adapter.initSchema();
  seedDemoOfficeDataIfEmpty(adapter);
  return { adapter, service: new NotaryService(adapter) };
}

function getPromoterAndProjects(service: NotaryService) {
  const promoter = service.getPromoterSummaries()[0];
  const projects = service.getPromoterProjects(promoter.partyId);
  const buyer = service.getParties().find((p) => p.partyType === 'natural')!;
  const sdcBook = service.getChequeBooks('SDC')[0];
  const opnBook = service.getChequeBooks('OPN')[0];
  const vefaDossier = service.getDossiers().find((d) => d.dossierType === 'vefa')!;
  const ancienDossier = service.getDossiers().find((d) => d.dossierType === 'vente_ancien')!;
  return { promoter, projects, buyer, sdcBook, opnBook, vefaDossier, ancienDossier };
}

describe('SDC Promoters Consolidated Payout Module (قسم المرقين)', () => {
  it('enforces 5-layer isolation, consolidates multi-project cleared deposits into one SDC cheque, settles only on debit clearing, and unlocks dossier closure', () => {
    const { adapter, service } = bootCleanDb();
    try {
      const { promoter, projects, buyer, sdcBook, vefaDossier } = getPromoterAndProjects(service);
      const projA = projects.find((p) => p.projectRef === 'PRJ-YASMINE-2026')!;
      const projB = projects.find((p) => p.projectRef === 'PRJ-SAHEL-2026')!;

      // Create second VEFA dossier tied to project B (with expired FGCMPI — must warn only, never block cleared payout)
      const vefaDossier2Id = service.createDossier({
        dossierNumber: 'DOS-2026-099',
        dossierType: 'vefa',
        taxProfile: 'vefa',
        prixDeclareCentimes: 200_000_000,
        parties: [
          { partyId: buyer.id, role: 'buyer' },
          { partyId: promoter.partyId, role: 'promoter' },
        ],
        operatorName: 'الموثق',
      });

      // 1. Incoming deposits start in_office (gray) -> cannot enter promoter batch
      const inc1 = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'bank_cheque',
        dossierId: vefaDossier.id,
        partyId: buyer.id,
        beneficiaryPartyId: promoter.partyId,
        promoterPartyId: promoter.partyId,
        promoterProjectId: projA.id,
        sdcDepositKind: 'vefa_installment',
        instrumentNumber: 'CPA-VEFA-101',
        drawerBank: 'CPA',
        drawerName: buyer.fullName,
        payeeName: 'الموثق',
        originZone: 'DZ',
        amountCentimes: 30_000_000,
        issueDate: '2026-12-01',
        markInHandImmediately: true,
        operatorName: 'الموثق',
      });
      const inc2 = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'bank_cheque',
        dossierId: vefaDossier2Id,
        partyId: buyer.id,
        beneficiaryPartyId: promoter.partyId,
        promoterPartyId: promoter.partyId,
        promoterProjectId: projB.id,
        sdcDepositKind: 'vefa_installment',
        instrumentNumber: 'BDL-VEFA-202',
        drawerBank: 'BDL',
        drawerName: buyer.fullName,
        payeeName: 'الموثق',
        originZone: 'DZ',
        amountCentimes: 20_000_000,
        issueDate: '2026-12-02',
        markInHandImmediately: true,
        operatorName: 'الموثق',
      });

      let rows = service.getPromoterLedgerRows({ promoterPartyId: promoter.partyId });
      expect(rows.find((r) => r.depositId === inc1.sdcDepositId)?.layer).toBe('in_office');
      expect(() =>
        service.createPromoterBatchDraft({
          promoterPartyId: promoter.partyId,
          depositIds: [inc1.sdcDepositId!],
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // 2. Deposit slip -> moves to in_transit (orange), still blocked from promoter batch
      service.createDepositSlipAndDeposit({
        accountCode: 'SDC',
        slipNumber: 'SLIP-PROM-01',
        depositedAt: '2026-12-03',
        instrumentIds: [inc1.instrumentId, inc2.instrumentId],
        operatorName: 'الموثق',
      });
      rows = service.getPromoterLedgerRows({ promoterPartyId: promoter.partyId });
      expect(rows.find((r) => r.depositId === inc1.sdcDepositId)?.layer).toBe('in_transit');
      expect(() =>
        service.issuePromoterBatchPayout({
          promoterPartyId: promoter.partyId,
          depositIds: [inc1.sdcDepositId!],
          sdcChequeBookId: sdcBook.id,
          issueDate: '2026-12-04',
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // 3. Clear both incoming deposits via SDC credit statement lines -> cleared_green (50,000,000 centimes)
      // Opening SDC seeded statement closing balance = 62,000,000
      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2026-12',
        openingBalanceCentimes: 62_000_000,
        closingBalanceCentimes: 112_000_000,
        sourceFilename: 'sdc_dec_credits.csv',
        fileHash: 'hash-sdc-dec-credits',
        rows: [
          { lineDate: '2026-12-05', valueDate: '2026-12-05', credit: '300000.00', bankReference: 'STMT-VEFA-101', label: 'تحصيل قسط 1' },
          { lineDate: '2026-12-05', valueDate: '2026-12-05', credit: '200000.00', bankReference: 'STMT-VEFA-202', label: 'تحصيل قسط 2' },
        ],
        operatorName: 'الموثق',
      });
      const creditLines = service.getStatementLines('SDC');
      const l1 = creditLines.find((l) => l.bankReference === 'STMT-VEFA-101')!;
      const l2 = creditLines.find((l) => l.bankReference === 'STMT-VEFA-202')!;
      service.matchStatementLineToInstrument({ statementLineId: l1.id, instrumentId: inc1.instrumentId, operatorName: 'الموثق' });
      service.matchStatementLineToInstrument({ statementLineId: l2.id, instrumentId: inc2.instrumentId, operatorName: 'الموثق' });

      expect(service.computeCurrentReconciliation('SDC').isBalanced).toBe(true);
      const summaryAfterClear = service.getPromoterSummaries('2026-12-16')[0];
      expect(summaryAfterClear.clearedGreenCentimes).toBe(50_000_000);
      expect(summaryAfterClear.clearedGreenCount).toBe(2);

      // 4. Draft batch reserves deposits in blue without posting journal entries
      const journalCountBeforeDraft = service.getJournalEntries('SDC').length;
      const draftBatch = service.createPromoterBatchDraft({
        promoterPartyId: promoter.partyId,
        depositIds: [inc1.sdcDepositId!, inc2.sdcDepositId!],
        notes: 'مراجعة أسبوعية متعددة المشاريع',
        operatorName: 'الموثق',
      });
      expect(draftBatch.totalAmountCentimes).toBe(50_000_000);
      expect(draftBatch.annexRows).toHaveLength(2);
      expect(service.getJournalEntries('SDC').length).toBe(journalCountBeforeDraft);
      expect(service.getPromoterSummaries('2026-12-16')[0].reservedBlueCentimes).toBe(50_000_000);
      expect(service.getPromoterSummaries('2026-12-16')[0].clearedGreenCentimes).toBe(0);

      // 5. Issue single consolidated SDC cheque for the draft (projB has expired FGCMPI, yet cleared payout is allowed!)
      const payout = service.issuePromoterBatchPayout({
        batchId: draftBatch.batchId,
        paymentMethod: 'cheque',
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-12-06',
        operatorName: 'الموثق',
      });
      expect(payout.totalAmountCentimes).toBe(50_000_000);

      const issuedInst = service.getInstruments('SDC').find((i) => i.id === payout.instrumentId)!;
      expect(issuedInst.sdcRole).toBe('PROMOTER_PAYOUT');
      expect(issuedInst.payeeName).toBe(promoter.fullName);
      expect(issuedInst.amountCentimes).toBe(50_000_000);
      expect(service.computeCurrentReconciliation('SDC').isBalanced).toBe(true);

      // Dossier 2 must NOT close yet because consolidated cheque has NOT cleared against SDC statement debit!
      expect(() =>
        service.updateDossierMilestones({ dossierId: vefaDossier2Id, status: 'closed', operatorName: 'الموثق' })
      ).toThrowError(DomainComplianceError);

      // 6. Debit statement clears the consolidated cheque -> batch 'paid' + deposits 'settled' -> dossier can close!
      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-01',
        openingBalanceCentimes: 112_000_000,
        closingBalanceCentimes: 62_000_000,
        sourceFilename: 'sdc_jan_debit.csv',
        fileHash: 'hash-sdc-jan-debit',
        rows: [
          { lineDate: '2027-01-05', valueDate: '2027-01-05', debit: '500000.00', bankReference: 'STMT-PROM-CHQ-01', label: 'صرف شيك المرقي الموحد' },
        ],
        operatorName: 'الموثق',
      });
      const debitLine = service.getStatementLines('SDC').find((l) => l.bankReference === 'STMT-PROM-CHQ-01')!;
      service.matchStatementLineToInstrument({ statementLineId: debitLine.id, instrumentId: payout.instrumentId, operatorName: 'الموثق' });

      expect(service.computeCurrentReconciliation('SDC').isBalanced).toBe(true);
      const settledSummary = service.getPromoterSummaries('2026-12-16')[0];
      expect(settledSummary.paidCentimes).toBe(50_000_000);
      expect(settledSummary.reservedBlueCentimes).toBe(0);

      // Dossier 2 can now close cleanly
      service.updateDossierMilestones({ dossierId: vefaDossier2Id, status: 'closed', operatorName: 'الموثق' });
      expect(service.getDossiers().find((d) => d.id === vefaDossier2Id)?.status).toBe('closed');
    } finally {
      adapter.close();
    }
  });

  it('allows cancelling draft batches and cancelling/rejecting issued consolidated cheques (with stub consumption, reversal, and deposit reopening)', () => {
    const { adapter, service } = bootCleanDb();
    try {
      const { promoter, projects, buyer, sdcBook, vefaDossier } = getPromoterAndProjects(service);
      const projA = projects[0];

      const inc = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'transfer',
        dossierId: vefaDossier.id,
        partyId: buyer.id,
        promoterPartyId: promoter.partyId,
        promoterProjectId: projA.id,
        sdcDepositKind: 'vefa_installment',
        instrumentNumber: 'VIR-PROM-CANCEL-1',
        externalRef: 'VIR-PROM-CANCEL-1',
        drawerName: buyer.fullName,
        payeeName: 'الموثق',
        amountCentimes: 15_000_000,
        issueDate: '2026-12-01',
        markInHandImmediately: false,
        operatorName: 'الموثق',
      });

      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2026-12',
        openingBalanceCentimes: 62_000_000,
        closingBalanceCentimes: 77_000_000,
        sourceFilename: 'sdc_cancel_test.csv',
        fileHash: 'hash-sdc-cancel',
        rows: [
          { lineDate: '2026-12-02', valueDate: '2026-12-02', credit: '150000.00', bankReference: 'STMT-VIR-C1', label: 'تحويل' },
        ],
        operatorName: 'الموثق',
      });
      const creditLine = service.getStatementLines('SDC').find((l) => l.bankReference === 'STMT-VIR-C1')!;
      service.matchStatementLineToInstrument({ statementLineId: creditLine.id, instrumentId: inc.instrumentId, operatorName: 'الموثق' });

      // Create draft -> cancel draft -> frees deposit back to cleared_green
      const draft = service.createPromoterBatchDraft({
        promoterPartyId: promoter.partyId,
        depositIds: [inc.sdcDepositId!],
        operatorName: 'الموثق',
      });
      service.cancelPromoterBatchDraft({ batchId: draft.batchId, operatorName: 'الموثق' });
      expect(service.getPromoterSummaries('2026-12-16')[0].clearedGreenCentimes).toBe(15_000_000);

      // Issue cheque -> cancel issued cheque -> consumes stub, posts REVERSAL, reopens deposit to suspended/cleared_green
      const nextBefore = service.getChequeBooks('SDC')[0].nextExpectedNumber;
      const payout = service.issuePromoterBatchPayout({
        promoterPartyId: promoter.partyId,
        depositIds: [inc.sdcDepositId!],
        paymentMethod: 'cheque',
        sdcChequeBookId: sdcBook.id,
        issueDate: '2026-12-03',
        operatorName: 'الموثق',
      });
      expect(service.getChequeBooks('SDC')[0].nextExpectedNumber).toBe(nextBefore + 1);

      service.updateInstrumentLifecycle({
        instrumentId: payout.instrumentId,
        toStatus: 'cancelled',
        reason: 'خطأ في التحرير — إعادة فتح',
        actionDate: '2026-12-04',
        operatorName: 'الموثق',
      });

      expect(service.getChequeBooks('SDC')[0].nextExpectedNumber).toBe(nextBefore + 1);
      expect(service.computeCurrentReconciliation('SDC').isBalanced).toBe(true);
      expect(service.getPromoterSummaries('2026-12-16')[0].clearedGreenCentimes).toBe(15_000_000);
      expect(service.getJournalEntries('SDC').some((j) => j.entryType === 'REVERSAL')).toBe(true);

      // Re-issue via outgoing SDC bank transfer (does not advance cheque book)
      const payoutTr = service.issuePromoterBatchPayout({
        promoterPartyId: promoter.partyId,
        depositIds: [inc.sdcDepositId!],
        paymentMethod: 'transfer',
        externalRef: 'VIR-OUT-PROM-99',
        issueDate: '2026-12-05',
        operatorName: 'الموثق',
      });
      expect(service.getChequeBooks('SDC')[0].nextExpectedNumber).toBe(nextBefore + 1);
      expect(service.getInstruments('SDC').find((i) => i.id === payoutTr.instrumentId)?.kind).toBe('transfer');
    } finally {
      adapter.close();
    }
  });

  it('supports post-clearing attribution of loan_deposit on VEFA/reservation and blocks vente_ancien, OPN book, partial match, and deficit payouts', () => {
    const { adapter, service } = bootCleanDb();
    try {
      const { promoter, projects, buyer, sdcBook, opnBook, vefaDossier, ancienDossier } = getPromoterAndProjects(service);
      const projA = projects[0];

      // 1. Vente ancien deposit cannot be attributed to a promoter
      const ancienDep = service.getSdcDeposits().find((d) => d.dossierId === ancienDossier.id)!;
      expect(() =>
        service.attributeClearedSdcDepositToPromoter({
          depositId: ancienDep.id,
          promoterPartyId: promoter.partyId,
          promoterProjectId: projA.id,
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // 2. Loan deposit on VEFA dossier cannot be attributed before clearing, succeeds after clearing
      const loanInc = service.recordIncomingInstrument({
        accountCode: 'SDC',
        kind: 'transfer',
        dossierId: vefaDossier.id,
        partyId: buyer.id,
        sdcDepositKind: 'loan_deposit',
        instrumentNumber: 'CNEP-LOAN-01',
        externalRef: 'CNEP-LOAN-01',
        drawerName: 'بنك القرض',
        payeeName: 'الموثق',
        amountCentimes: 40_000_000,
        issueDate: '2026-12-01',
        markInHandImmediately: false,
        operatorName: 'الموثق',
      });

      expect(() =>
        service.attributeClearedSdcDepositToPromoter({
          depositId: loanInc.sdcDepositId!,
          promoterPartyId: promoter.partyId,
          promoterProjectId: projA.id,
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2026-12',
        openingBalanceCentimes: 62_000_000,
        closingBalanceCentimes: 102_000_000,
        sourceFilename: 'sdc_loan_clear.csv',
        fileHash: 'hash-sdc-loan',
        rows: [
          { lineDate: '2026-12-02', valueDate: '2026-12-02', credit: '400000.00', bankReference: 'STMT-LOAN-01', label: 'تحويل القرض' },
        ],
        operatorName: 'الموثق',
      });
      const loanLine = service.getStatementLines('SDC').find((l) => l.bankReference === 'STMT-LOAN-01')!;
      service.matchStatementLineToInstrument({ statementLineId: loanLine.id, instrumentId: loanInc.instrumentId, operatorName: 'الموثق' });

      service.attributeClearedSdcDepositToPromoter({
        depositId: loanInc.sdcDepositId!,
        promoterPartyId: promoter.partyId,
        promoterProjectId: projA.id,
        operatorName: 'الموثق',
      });
      expect(service.getPromoterSummaries('2026-12-16')[0].clearedGreenCentimes).toBe(40_000_000);

      // 3. Using OPN cheque book for promoter payout must fail
      expect(() =>
        service.issuePromoterBatchPayout({
          promoterPartyId: promoter.partyId,
          depositIds: [loanInc.sdcDepositId!],
          paymentMethod: 'cheque',
          sdcChequeBookId: opnBook.id,
          issueDate: '2026-12-03',
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // 4. Using a wrong/mixed promoter fails
      const promoter2Id = service.createParty({
        partyType: 'legal',
        isResident: true,
        fullName: 'شركة الترقية الثانية ش.ذ.م.م',
        address: 'وهران',
        rcNumber: '31/00-998877B20',
        nif: '002031099887700',
        promoterRegNumber: 'AGR-31-99',
        operatorName: 'الموثق',
      });
      expect(() =>
        service.createPromoterBatchDraft({
          promoterPartyId: promoter2Id,
          depositIds: [loanInc.sdcDepositId!],
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // 5. Deficit freeze blocks promoter payout; once balanced, partial statement debit match is rejected
      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2026-12',
        openingBalanceCentimes: 102_000_000,
        closingBalanceCentimes: 90_000_000, // artificial -12M deficit
        sourceFilename: 'sdc_deficit.csv',
        fileHash: 'hash-sdc-deficit',
        rows: [],
        operatorName: 'الموثق',
      });
      expect(service.computeCurrentReconciliation('SDC').isDeficit).toBe(true);
      expect(() =>
        service.issuePromoterBatchPayout({
          promoterPartyId: promoter.partyId,
          depositIds: [loanInc.sdcDepositId!],
          paymentMethod: 'cheque',
          sdcChequeBookId: sdcBook.id,
          issueDate: '2026-12-04',
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);

      // Restore balanced statement + partial debit line (half amount) -> match must reject
      service.importTreasuryStatement({
        accountCode: 'SDC',
        periodMonth: '2027-01',
        openingBalanceCentimes: 102_000_000,
        closingBalanceCentimes: 102_000_000,
        sourceFilename: 'sdc_restore.csv',
        fileHash: 'hash-sdc-restore',
        rows: [
          { lineDate: '2027-01-03', valueDate: '2027-01-03', debit: '200000.00', bankReference: 'STMT-HALF-DEBIT', label: 'خصم جزئي' },
        ],
        operatorName: 'الموثق',
      });
      const payout = service.issuePromoterBatchPayout({
        promoterPartyId: promoter.partyId,
        depositIds: [loanInc.sdcDepositId!],
        paymentMethod: 'cheque',
        sdcChequeBookId: sdcBook.id,
        issueDate: '2027-01-02',
        operatorName: 'الموثق',
      });
      const halfLine = service.getStatementLines('SDC').find((l) => l.bankReference === 'STMT-HALF-DEBIT')!;
      expect(() =>
        service.matchStatementLineToInstrument({
          statementLineId: halfLine.id,
          instrumentId: payout.instrumentId,
          operatorName: 'الموثق',
        })
      ).toThrowError(DomainComplianceError);
    } finally {
      adapter.close();
    }
  });
});
