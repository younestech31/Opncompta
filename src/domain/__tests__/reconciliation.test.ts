import { describe, expect, it } from 'vitest';
import { computeOpnReconciliation, computeSdcReconciliation } from '../reconciliation';

describe('Dual Treasury Reconciliation Equations (Sec. 2.3 & Sec. 11)', () => {
  it('balances SDC with open unallocated credits, deposited-in-transit, and uncashed outgoing cheques', () => {
    const res = computeSdcReconciliation({
      statementBalanceCentimes: 62_000_000,
      suspendedDepositsCentimes: 12_000_000,
      taxVerifiedAwaitingRefundCentimes: 0,
      unallocatedSdcCentimes: 0,
      depositedNotClearedIncomingCentimes: 30_000_000,
      uncashedOutgoingChequesCentimes: 50_000_000,
    });
    expect(res.expectedBalanceCentimes).toBe(62_000_000);
    expect(res.isBalanced).toBe(true);
    expect(res.isDeficit).toBe(false);
    expect(res.disbursementsFrozen).toBe(false);
  });

  it('balances OPN when outgoing cheques are issued but not yet cashed on statement', () => {
    const res = computeOpnReconciliation({
      statementBalanceCentimes: 73_685_000,
      opnLedgerBalanceCentimes: 68_685_000, // reduced by 50k outgoing cheque on issuance
      depositedNotClearedIncomingCentimes: 10_000_000,
      uncashedOutgoingChequesCentimes: 5_000_000,
    });
    expect(res.expectedBalanceCentimes).toBe(73_685_000);
    expect(res.isBalanced).toBe(true);
  });

  it('freezes disbursements when SDC or OPN statement shows a deficit', () => {
    const sdcDeficit = computeSdcReconciliation({
      statementBalanceCentimes: 40_000_000,
      suspendedDepositsCentimes: 50_000_000,
      taxVerifiedAwaitingRefundCentimes: 0,
      unallocatedSdcCentimes: 0,
      depositedNotClearedIncomingCentimes: 0,
      uncashedOutgoingChequesCentimes: 0,
    });
    expect(sdcDeficit.isDeficit).toBe(true);
    expect(sdcDeficit.disbursementsFrozen).toBe(true);

    const opnDeficit = computeOpnReconciliation({
      statementBalanceCentimes: 10_000_000,
      opnLedgerBalanceCentimes: 15_000_000,
      depositedNotClearedIncomingCentimes: 0,
      uncashedOutgoingChequesCentimes: 0,
    });
    expect(opnDeficit.isDeficit).toBe(true);
    expect(opnDeficit.disbursementsFrozen).toBe(true);
  });
});

describe('reconciliation precision safeguards', () => {
  it('rejects unsafe sums and malformed input rather than reporting a potentially false balance', () => {
    const base = { statementBalanceCentimes: 0, suspendedDepositsCentimes: 0,
      taxVerifiedAwaitingRefundCentimes: 0, depositedNotClearedIncomingCentimes: 0,
      uncashedOutgoingChequesCentimes: 0 };
    expect(() => computeSdcReconciliation({ ...base, suspendedDepositsCentimes: Number.MAX_SAFE_INTEGER, uncashedOutgoingChequesCentimes: 1 })).toThrow();
    expect(() => computeSdcReconciliation({ ...base, suspendedDepositsCentimes: -1 })).toThrow();
    expect(() => computeSdcReconciliation({ ...base, statementBalanceCentimes: Number.NaN })).toThrow();
    expect(() => computeOpnReconciliation({ statementBalanceCentimes: Number.MIN_SAFE_INTEGER, opnLedgerBalanceCentimes: 1,
      depositedNotClearedIncomingCentimes: 0, uncashedOutgoingChequesCentimes: 0 })).toThrow();
    expect(computeOpnReconciliation({ statementBalanceCentimes: -5, opnLedgerBalanceCentimes: -5,
      depositedNotClearedIncomingCentimes: 0, uncashedOutgoingChequesCentimes: 0 }).isBalanced).toBe(true);
  });
});
