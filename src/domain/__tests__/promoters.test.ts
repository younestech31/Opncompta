import { describe, expect, it } from 'vitest';
import { DomainComplianceError } from '../errors';
import {
  classifyPromoterDepositLayer,
  evaluateFgcmpiAlert,
  PromoterBatchCandidateDeposit,
  validatePromoterBatchSelection,
} from '../promoters';

function makeCandidate(overrides: Partial<PromoterBatchCandidateDeposit> = {}): PromoterBatchCandidateDeposit {
  return {
    depositId: 1,
    dossierId: 10,
    dossierNumber: 'DOS-VEFA-001',
    dossierType: 'vefa',
    depositKind: 'vefa_installment',
    depositStatus: 'suspended',
    amountCentimes: 25_000_000,
    promoterPartyId: 100,
    promoterPartyType: 'legal',
    promoterProjectId: 50,
    projectName: 'إقامة الياسمين',
    projectRef: 'PROJ-YAS-01',
    payerName: 'المشتري الأول',
    drawerBank: 'BNA',
    incomingInstrumentStatus: 'cleared',
    incomingPostedEntryId: 901,
    incomingStatementRef: 'STMT-CR-001',
    incomingStatementDate: '2026-12-01',
    hasDepositSlip: true,
    activeBatchId: null,
    activeBatchStatus: null,
    ...overrides,
  };
}

describe('Domain: Promoters 5-layer classification, FGCMPI alerts, and batch validation', () => {
  it('classifies deposits strictly across the 5 layers without conflating office/transit with cleared funds', () => {
    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'pending_clearance',
        incomingInstrumentStatus: 'in_hand',
        hasDepositSlip: false,
        activeBatchStatus: null,
      })
    ).toBe('in_office');

    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'pending_clearance',
        incomingInstrumentStatus: 'clearing',
        hasDepositSlip: true,
        activeBatchStatus: null,
      })
    ).toBe('in_transit');

    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'suspended',
        incomingInstrumentStatus: 'cleared',
        hasDepositSlip: true,
        activeBatchStatus: null,
      })
    ).toBe('cleared_green');

    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'suspended',
        incomingInstrumentStatus: 'cleared',
        hasDepositSlip: true,
        activeBatchStatus: 'draft',
      })
    ).toBe('reserved_blue');

    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'disbursed',
        incomingInstrumentStatus: 'cleared',
        hasDepositSlip: true,
        activeBatchStatus: 'issued',
      })
    ).toBe('reserved_blue');

    expect(
      classifyPromoterDepositLayer({
        depositStatus: 'settled',
        incomingInstrumentStatus: 'cleared',
        hasDepositSlip: true,
        activeBatchStatus: 'paid',
      })
    ).toBe('paid');
  });

  it('evaluates FGCMPI certificate validity as ok, expiring_soon, expired, or missing', () => {
    expect(
      evaluateFgcmpiAlert({
        fgcmpiCertRef: 'FGCMPI-2027-01',
        fgcmpiExpiresAt: '2027-06-01',
        todayIso: '2026-12-16',
        alertDays: 30,
      }).status
    ).toBe('ok');

    const expiring = evaluateFgcmpiAlert({
      fgcmpiCertRef: 'FGCMPI-2027-02',
      fgcmpiExpiresAt: '2026-12-30',
      todayIso: '2026-12-16',
      alertDays: 30,
    });
    expect(expiring.status).toBe('expiring_soon');
    expect(expiring.severity).toBe('warning');

    const expired = evaluateFgcmpiAlert({
      fgcmpiCertRef: 'FGCMPI-2025-99',
      fgcmpiExpiresAt: '2026-10-01',
      todayIso: '2026-12-16',
      alertDays: 30,
    });
    expect(expired.status).toBe('expired');
    expect(expired.severity).toBe('danger');

    expect(
      evaluateFgcmpiAlert({
        fgcmpiCertRef: null,
        fgcmpiExpiresAt: null,
        todayIso: '2026-12-16',
      }).status
    ).toBe('missing');
  });

  it('computes exact multi-project integer centime total and matching annex rows', () => {
    const dep1 = makeCandidate({ depositId: 1, promoterProjectId: 50, projectName: 'مشروع أ', amountCentimes: 12_500_000 });
    const dep2 = makeCandidate({ depositId: 2, promoterProjectId: 51, projectName: 'مشروع ب', amountCentimes: 37_500_000 });

    const res = validatePromoterBatchSelection({
      promoterPartyId: 100,
      promoterPartyType: 'legal',
      deposits: [dep1, dep2],
    });

    expect(res.totalAmountCentimes).toBe(50_000_000);
    expect(res.projectIds).toEqual([50, 51]);
    expect(res.annexRows).toHaveLength(2);
    expect(res.annexRows.reduce((acc, r) => acc + r.amountCentimes, 0)).toBe(res.totalAmountCentimes);
  });

  it('rejects empty selection, natural promoter, mixed promoters, un-cleared, reserved, arrhes, loan_deposit, and vente_ancien/price_fifth', () => {
    expect(() =>
      validatePromoterBatchSelection({ promoterPartyId: 100, promoterPartyType: 'natural', deposits: [makeCandidate()] })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({ promoterPartyId: 100, promoterPartyType: 'legal', deposits: [] })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ depositId: 1 }), makeCandidate({ depositId: 2, promoterPartyId: 200 })],
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ depositStatus: 'pending_clearance', incomingInstrumentStatus: 'clearing', incomingPostedEntryId: null })],
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ activeBatchId: 99, activeBatchStatus: 'draft' })],
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ depositKind: 'arrhes' })],
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ depositKind: 'loan_deposit' })],
      })
    ).toThrowError(DomainComplianceError);

    expect(() =>
      validatePromoterBatchSelection({
        promoterPartyId: 100,
        promoterPartyType: 'legal',
        deposits: [makeCandidate({ dossierType: 'vente_ancien', depositKind: 'price_fifth' })],
      })
    ).toThrowError(DomainComplianceError);
  });
});
