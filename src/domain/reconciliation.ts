import { Centimes } from './money';

export interface SdcReconciliationInputs {
  statementBalanceCentimes: Centimes;
  suspendedDepositsCentimes: Centimes;
  taxVerifiedAwaitingRefundCentimes: Centimes;
  unallocatedSdcCentimes?: Centimes;
  depositedNotClearedIncomingCentimes: Centimes;
  uncashedOutgoingChequesCentimes: Centimes;
}

export interface OpnReconciliationInputs {
  statementBalanceCentimes: Centimes;
  opnLedgerBalanceCentimes: Centimes;
  depositedNotClearedIncomingCentimes: Centimes;
  uncashedOutgoingChequesCentimes: Centimes;
}

export interface ReconciliationResult {
  accountCode: 'SDC' | 'OPN';
  statementBalanceCentimes: Centimes;
  expectedBalanceCentimes: Centimes;
  discrepancyCentimes: Centimes;
  depositedNotClearedIncomingCentimes: Centimes;
  uncashedOutgoingChequesCentimes: Centimes;
  isBalanced: boolean;
  isDeficit: boolean;
  disbursementsFrozen: boolean;
}

function safeCentimes(value: number, name: string, nonNegative = false): number {
  if (!Number.isSafeInteger(value) || (nonNegative && value < 0)) {
    throw new Error(`Invalid reconciliation centimes: ${name}`);
  }
  return value;
}

function checkedSum(values: number[]): number {
  return values.reduce((total, value) => safeCentimes(total + value, 'calculated balance'), 0);
}

/**
 * Section 2.3 & Section 11 SDC monthly reconciliation equation:
 * Bank Statement + Deposited-In-Transit - Uncashed Outgoing
 *   = Cleared Suspended + Tax-Verified + Open Unallocated + Deposited-In-Transit
 * Simplifies directly against Treasury Statement balance to:
 *   Expected Statement = Suspended + Tax-Verified + Open Unallocated + Uncashed Outgoing Cheques
 * (Deposited incoming cheques not yet cleared are tracked separately in transit and excluded from Treasury cash.)
 */
export function computeSdcReconciliation(input: SdcReconciliationInputs): ReconciliationResult {
  safeCentimes(input.statementBalanceCentimes, 'statement balance');
  safeCentimes(input.depositedNotClearedIncomingCentimes, 'incoming in transit', true);
  const expected = checkedSum([
    safeCentimes(input.suspendedDepositsCentimes, 'suspended deposits', true),
    safeCentimes(input.taxVerifiedAwaitingRefundCentimes, 'tax verified deposits', true),
    safeCentimes(input.unallocatedSdcCentimes ?? 0, 'unallocated deposits', true),
    safeCentimes(input.uncashedOutgoingChequesCentimes, 'uncashed outgoing', true),
  ]);
  const discrepancy = safeCentimes(input.statementBalanceCentimes - expected, 'discrepancy');
  const isDeficit = input.statementBalanceCentimes < expected;

  return {
    accountCode: 'SDC',
    statementBalanceCentimes: input.statementBalanceCentimes,
    expectedBalanceCentimes: expected,
    discrepancyCentimes: discrepancy,
    depositedNotClearedIncomingCentimes: input.depositedNotClearedIncomingCentimes,
    uncashedOutgoingChequesCentimes: input.uncashedOutgoingChequesCentimes,
    isBalanced: discrepancy === 0,
    isDeficit,
    // Sec. 11: Deficit on SDC freezes new SDC disbursements
    disbursementsFrozen: isDeficit,
  };
}

/**
 * Section 2.3 OPN monthly reconciliation equation:
 * OPN_TREASURY ledger credits outgoing cheques on issuance and debits incoming cheques only upon statement clearance.
 * Therefore:
 *   Expected Statement = OPN_TREASURY Ledger Balance + Uncashed Outgoing OPN Cheques
 */
export function computeOpnReconciliation(input: OpnReconciliationInputs): ReconciliationResult {
  safeCentimes(input.statementBalanceCentimes, 'statement balance');
  safeCentimes(input.depositedNotClearedIncomingCentimes, 'incoming in transit', true);
  const expected = checkedSum([
    safeCentimes(input.opnLedgerBalanceCentimes, 'ledger balance'),
    safeCentimes(input.uncashedOutgoingChequesCentimes, 'uncashed outgoing', true),
  ]);
  const discrepancy = safeCentimes(input.statementBalanceCentimes - expected, 'discrepancy');
  const isDeficit = input.statementBalanceCentimes < expected;

  return {
    accountCode: 'OPN',
    statementBalanceCentimes: input.statementBalanceCentimes,
    expectedBalanceCentimes: expected,
    discrepancyCentimes: discrepancy,
    depositedNotClearedIncomingCentimes: input.depositedNotClearedIncomingCentimes,
    uncashedOutgoingChequesCentimes: input.uncashedOutgoingChequesCentimes,
    isBalanced: discrepancy === 0,
    isDeficit,
    // Sec. 11: Deficit on OPN freezes office expenses
    disbursementsFrozen: isDeficit,
  };
}
