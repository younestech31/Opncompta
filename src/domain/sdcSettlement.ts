import { DomainComplianceError } from './errors';
import { assertNonNegativeCentimes, assertPositiveCentimes, Centimes } from './money';

export type SdcDepositKind = 'contract_deposit' | 'arrhes' | 'loan_deposit';
export type BlockedV1DepositKind = 'sequestre' | 'succession_partition' | 'liquidation';

export interface TaxClearanceDocInput {
  taxOfficeName: string;
  documentRef: string;
  issuedDate: string;
  hasDebt: boolean;
  verifiedDebtCentimes: Centimes;
}

export interface SdcSettlementComputation {
  caseCode: 'NO_DEBT' | 'DEBT_LESS_THAN_DEPOSIT' | 'DEBT_EQUAL_DEPOSIT' | 'DEBT_GREATER_THAN_DEPOSIT';
  depositAmountCentimes: Centimes;
  verifiedDebtCentimes: Centimes;
  taxDebtPaidCentimes: Centimes;
  clientRefundCentimes: Centimes;
  unpaidClientDebtCentimes: Centimes;
  issueTaxCheque: boolean;
  issueRefundCheque: boolean;
}

export function assertSdcDepositKindAllowedInV1(kind: string): asserts kind is SdcDepositKind {
  if (kind === 'sequestre' || kind === 'succession_partition' || kind === 'liquidation') {
    throw new DomainComplianceError(
      'ERR_V1_ESCROW_4_7_4_8_BLOCKED',
      'SDC',
      null,
      { depositKind: kind },
      'ودائع القسمة والتركات والتصفية والضمان الاتفاقي (4.7–4.8) مؤجلة للإصدار الثاني.'
    );
  }
  if (kind !== 'contract_deposit' && kind !== 'arrhes' && kind !== 'loan_deposit') {
    throw new DomainComplianceError(
      'ERR_INVALID_SDC_DEPOSIT_KIND',
      'SDC',
      null,
      { depositKind: kind },
      `نوع الوديعة غير صالح: ${kind}`
    );
  }
}

export function validateTaxClearanceDoc(input: TaxClearanceDocInput): void {
  if (typeof input.hasDebt !== 'boolean') {
    throw new DomainComplianceError('ERR_TAX_DOC_INCONSISTENT', 'SDC', null, {}, 'يجب تحديد وجود الدين من عدمه.');
  }
  if (!input.taxOfficeName.trim() || !input.documentRef.trim() || !input.issuedDate.trim()) {
    throw new DomainComplianceError(
      'ERR_TAX_CLEARANCE_DOC_INCOMPLETE',
      'SDC',
      null,
      { taxDoc: input },
      'وثيقة الوضعية الجبائية يجب أن تسمّي القباضة والمرجع والتاريخ.'
    );
  }

  assertNonNegativeCentimes(input.verifiedDebtCentimes, 'verifiedDebtCentimes');

  if (!input.hasDebt && input.verifiedDebtCentimes > 0) {
    throw new DomainComplianceError(
      'ERR_TAX_DOC_INCONSISTENT',
      'SDC',
      null,
      { taxDoc: input },
      'لا يمكن وجود مبلغ دين مع اختيار "لا دين".'
    );
  }
  if (input.hasDebt && input.verifiedDebtCentimes === 0) {
    throw new DomainComplianceError(
      'ERR_TAX_DOC_INCONSISTENT',
      'SDC',
      null,
      { taxDoc: input },
      'عند وجود دين جبائي يجب إدخال مبلغ أكبر من الصفر.'
    );
  }
}

/**
 * Section 3.2 SDC settlement calculation — 4 authoritative cases:
 * 1) No debt: 0 tax cheque, full deposit refunded to client.
 * 2) Debt < deposit: tax cheque = debt, refund cheque = deposit - debt.
 * 3) Debt = deposit: tax cheque = deposit, refund = 0 (no refund cheque).
 * 4) Debt > deposit: tax cheque = deposit, refund = 0, unpaid balance stays on client.
 */
export function computeSdcSettlement(params: {
  depositId: number;
  depositStatus: 'pending_clearance' | 'suspended' | 'tax_verified' | 'settled';
  incomingCleared: boolean;
  hasPostedEntry: boolean;
  releaseConditionMet: boolean;
  depositAmountCentimes: Centimes;
  taxDoc: TaxClearanceDocInput | null;
}): SdcSettlementComputation {
  assertPositiveCentimes(params.depositAmountCentimes, 'depositAmountCentimes');

  if (!params.incomingCleared || !params.hasPostedEntry) {
    throw new DomainComplianceError(
      'ERR_SDC_OUTGOING_REQUIRES_CLEARED_FUNDS',
      'SDC',
      null,
      { depositId: params.depositId },
      'لا يُصرف أي مبلغ من SDC قبل تحصيل الصك الوارد في كشف SDC ووجود قيد مرحّل.'
    );
  }

  if (!params.taxDoc || (params.depositStatus !== 'tax_verified' && params.depositStatus !== 'suspended')) {
    throw new DomainComplianceError(
      'ERR_SDC_TAX_CLEARANCE_REQUIRED',
      'SDC',
      null,
      { depositId: params.depositId, status: params.depositStatus },
      'لا صرف من حساب SDC قبل تسجيل وثيقة التحقق من الوضعية الجبائية.'
    );
  }

  if (!params.releaseConditionMet) {
    throw new DomainComplianceError(
      'ERR_SDC_RELEASE_CONDITION_NOT_MET',
      'SDC',
      null,
      { depositId: params.depositId },
      'شرط الإفراج المرتبط بالوديعة غير مستوفى بعد.'
    );
  }

  validateTaxClearanceDoc(params.taxDoc);

  const deposit = params.depositAmountCentimes;
  const debt = params.taxDoc.hasDebt ? params.taxDoc.verifiedDebtCentimes : 0;

  if (debt === 0) {
    return {
      caseCode: 'NO_DEBT',
      depositAmountCentimes: deposit,
      verifiedDebtCentimes: 0,
      taxDebtPaidCentimes: 0,
      clientRefundCentimes: deposit,
      unpaidClientDebtCentimes: 0,
      issueTaxCheque: false,
      issueRefundCheque: true,
    };
  }

  if (debt < deposit) {
    return {
      caseCode: 'DEBT_LESS_THAN_DEPOSIT',
      depositAmountCentimes: deposit,
      verifiedDebtCentimes: debt,
      taxDebtPaidCentimes: debt,
      clientRefundCentimes: deposit - debt,
      unpaidClientDebtCentimes: 0,
      issueTaxCheque: true,
      issueRefundCheque: true,
    };
  }

  if (debt === deposit) {
    return {
      caseCode: 'DEBT_EQUAL_DEPOSIT',
      depositAmountCentimes: deposit,
      verifiedDebtCentimes: debt,
      taxDebtPaidCentimes: deposit,
      clientRefundCentimes: 0,
      unpaidClientDebtCentimes: 0,
      issueTaxCheque: true,
      issueRefundCheque: false,
    };
  }

  return {
    caseCode: 'DEBT_GREATER_THAN_DEPOSIT',
    depositAmountCentimes: deposit,
    verifiedDebtCentimes: debt,
    taxDebtPaidCentimes: deposit,
    clientRefundCentimes: 0,
    unpaidClientDebtCentimes: debt - deposit,
    issueTaxCheque: true,
    issueRefundCheque: false,
  };
}
