import { describe, expect, it } from 'vitest';
import { assertSdcDepositKindAllowedInV1, computeSdcSettlement } from '../sdcSettlement';
import { dzdToCentimes } from '../money';
import { DomainComplianceError } from '../errors';

describe('SDC 2-Cheque Settlement Rules (Section 3.2)', () => {
  const deposit500k = dzdToCentimes('500000');

  it('Case 1: No tax debt -> 0 tax cheque, full deposit refunded to client', () => {
    const res = computeSdcSettlement({
      depositId: 1,
      depositStatus: 'suspended',
      incomingCleared: true,
      hasPostedEntry: true,
      releaseConditionMet: true,
      depositAmountCentimes: deposit500k,
      taxDoc: {
        taxOfficeName: 'قباضة الضرائب',
        documentRef: 'DOC-001',
        issuedDate: '2026-12-10',
        hasDebt: false,
        verifiedDebtCentimes: 0,
      },
    });
    expect(res.caseCode).toBe('NO_DEBT');
    expect(res.taxDebtPaidCentimes).toBe(0);
    expect(res.clientRefundCentimes).toBe(deposit500k);
    expect(res.unpaidClientDebtCentimes).toBe(0);
    expect(res.issueTaxCheque).toBe(false);
    expect(res.issueRefundCheque).toBe(true);
  });

  it('Case 2: Debt < deposit -> tax cheque = debt, refund cheque = deposit - debt', () => {
    const debt = dzdToCentimes('150000');
    const res = computeSdcSettlement({
      depositId: 1,
      depositStatus: 'suspended',
      incomingCleared: true,
      hasPostedEntry: true,
      releaseConditionMet: true,
      depositAmountCentimes: deposit500k,
      taxDoc: {
        taxOfficeName: 'قباضة الضرائب',
        documentRef: 'DOC-002',
        issuedDate: '2026-12-10',
        hasDebt: true,
        verifiedDebtCentimes: debt,
      },
    });
    expect(res.caseCode).toBe('DEBT_LESS_THAN_DEPOSIT');
    expect(res.taxDebtPaidCentimes).toBe(debt);
    expect(res.clientRefundCentimes).toBe(dzdToCentimes('350000'));
    expect(res.unpaidClientDebtCentimes).toBe(0);
    expect(res.issueTaxCheque).toBe(true);
    expect(res.issueRefundCheque).toBe(true);
  });

  it('Case 3: Debt == deposit -> tax cheque = deposit, refund = 0 (no refund cheque)', () => {
    const res = computeSdcSettlement({
      depositId: 1,
      depositStatus: 'suspended',
      incomingCleared: true,
      hasPostedEntry: true,
      releaseConditionMet: true,
      depositAmountCentimes: deposit500k,
      taxDoc: {
        taxOfficeName: 'قباضة الضرائب',
        documentRef: 'DOC-003',
        issuedDate: '2026-12-10',
        hasDebt: true,
        verifiedDebtCentimes: deposit500k,
      },
    });
    expect(res.caseCode).toBe('DEBT_EQUAL_DEPOSIT');
    expect(res.taxDebtPaidCentimes).toBe(deposit500k);
    expect(res.clientRefundCentimes).toBe(0);
    expect(res.unpaidClientDebtCentimes).toBe(0);
    expect(res.issueTaxCheque).toBe(true);
    expect(res.issueRefundCheque).toBe(false);
  });

  it('Case 4: Debt > deposit -> tax cheque = deposit, refund = 0, unpaid debt stays on client', () => {
    const debt = dzdToCentimes('750000');
    const res = computeSdcSettlement({
      depositId: 1,
      depositStatus: 'suspended',
      incomingCleared: true,
      hasPostedEntry: true,
      releaseConditionMet: true,
      depositAmountCentimes: deposit500k,
      taxDoc: {
        taxOfficeName: 'قباضة الضرائب',
        documentRef: 'DOC-004',
        issuedDate: '2026-12-10',
        hasDebt: true,
        verifiedDebtCentimes: debt,
      },
    });
    expect(res.caseCode).toBe('DEBT_GREATER_THAN_DEPOSIT');
    expect(res.taxDebtPaidCentimes).toBe(deposit500k);
    expect(res.clientRefundCentimes).toBe(0);
    expect(res.unpaidClientDebtCentimes).toBe(dzdToCentimes('250000'));
    expect(res.issueTaxCheque).toBe(true);
    expect(res.issueRefundCheque).toBe(false);
  });

  it('rejects Sec. 4.7-4.8 deferred escrow deposit kinds in v1', () => {
    expect(() => assertSdcDepositKindAllowedInV1('sequestre')).toThrowError(DomainComplianceError);
    expect(() => assertSdcDepositKindAllowedInV1('succession_partition')).toThrowError(DomainComplianceError);
    expect(() => assertSdcDepositKindAllowedInV1('liquidation')).toThrowError(DomainComplianceError);
  });
});
