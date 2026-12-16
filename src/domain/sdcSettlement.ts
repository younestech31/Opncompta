import { addCalendarMonthsIso, addDaysIso } from './date';
import { DomainComplianceError } from './errors';
import { assertNonNegativeCentimes, assertPositiveCentimes, Centimes } from './money';

export type SdcDepositKind =
  | 'price_fifth'
  | 'contract_deposit'
  | 'company_capital'
  | 'vefa_installment'
  | 'arrhes'
  | 'loan_deposit';

export type BlockedV1DepositKind = 'sequestre' | 'succession_partition' | 'liquidation';

export type SdcSettlementBasis =
  | 'TAX_DOC'
  | 'ART256_30D_TIMEOUT'
  | 'ART257_EXEMPTION'
  | 'COMPANY_CAPITAL_RC'
  | 'COMPANY_CAPITAL_6M_REFUND'
  | 'VEFA_PROMOTER_RELEASE';

export type SdcExemptionBasis =
  | 'NONE'
  | 'SUBSIDIZED_HOUSING'
  | 'BANK_MURABAHA'
  | 'VEFA_CLEAN_TAX_EXTRACT_3M'
  | 'OTHER_STATUTORY';

export interface TaxClearanceDocInput {
  taxOfficeName: string;
  documentRef: string;
  issuedDate: string;
  hasDebt: boolean;
  verifiedDebtCentimes: Centimes;
}

export interface SdcSettlementComputation {
  settlementBasis: SdcSettlementBasis;
  recipientRole: 'beneficiary' | 'payer';
  caseCode: 'NO_DEBT' | 'DEBT_LESS_THAN_DEPOSIT' | 'DEBT_EQUAL_DEPOSIT' | 'DEBT_GREATER_THAN_DEPOSIT';
  depositAmountCentimes: Centimes;
  verifiedDebtCentimes: Centimes;
  taxDebtPaidCentimes: Centimes;
  clientRefundCentimes: Centimes;
  unpaidClientDebtCentimes: Centimes;
  issueTaxCheque: boolean;
  issueRefundCheque: boolean;
}

const VALID_SDC_DEPOSIT_KINDS = new Set<string>([
  'price_fifth',
  'contract_deposit',
  'company_capital',
  'vefa_installment',
  'arrhes',
  'loan_deposit',
]);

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
  if (!VALID_SDC_DEPOSIT_KINDS.has(kind)) {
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

function buildTaxDocComputation(
  deposit: Centimes,
  taxDoc: TaxClearanceDocInput,
  recipientRole: 'beneficiary' | 'payer' = 'beneficiary'
): SdcSettlementComputation {
  validateTaxClearanceDoc(taxDoc);
  const debt = taxDoc.hasDebt ? taxDoc.verifiedDebtCentimes : 0;

  if (debt === 0) {
    return {
      settlementBasis: 'TAX_DOC',
      recipientRole,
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
      settlementBasis: 'TAX_DOC',
      recipientRole,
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
      settlementBasis: 'TAX_DOC',
      recipientRole,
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
    settlementBasis: 'TAX_DOC',
    recipientRole,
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

function buildFullReleaseComputation(
  deposit: Centimes,
  settlementBasis: SdcSettlementBasis,
  recipientRole: 'beneficiary' | 'payer'
): SdcSettlementComputation {
  return {
    settlementBasis,
    recipientRole,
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

/**
 * Unified Study §5, §6 & Section 3.2 SDC settlement gates & calculation:
 * - arrhes: disbursement disabled ([تأكيد])
 * - loan_deposit: seller/mortgagee payout closed ([قرار])
 * - price_fifth / contract_deposit: TaxClearanceDoc (4 cases) OR Art. 256 30-day timeout OR Art. 257 exemption -> remainder to Seller (beneficiary)
 * - company_capital: Commercial Registry (`companyRcRef`) -> Manager (beneficiary) OR 6-month non-incorporation (Art. 567) -> Subscriber (payer)
 * - vefa_installment: Art. 257 clean tax extract (<= 3 months) OR Art. 256 tax clearance / 30d timeout -> Promoter (beneficiary)
 */
export function computeSdcSettlement(params: {
  depositId: number;
  depositKind?: SdcDepositKind;
  depositStatus: 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled';
  incomingCleared: boolean;
  hasPostedEntry: boolean;
  releaseConditionMet: boolean;
  depositAmountCentimes: Centimes;
  issueDate?: string;
  taxDoc: TaxClearanceDocInput | null;
  taxRequestFiledAt?: string | null;
  taxResponseAt?: string | null;
  exemptionBasis?: SdcExemptionBasis | null;
  exemptionDocRef?: string | null;
  exemptionDocDate?: string | null;
  companyRcRef?: string | null;
  companyRcDate?: string | null;
  subscribedAt?: string | null;
}): SdcSettlementComputation {
  assertPositiveCentimes(params.depositAmountCentimes, 'depositAmountCentimes');
  const depositKind: SdcDepositKind = params.depositKind ?? 'price_fifth';
  const issueDate = (params.issueDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10);

  if (depositKind === 'arrhes') {
    throw new DomainComplianceError(
      'ERR_SDC_ARRHES_DISBURSEMENT_DISABLED',
      'SDC',
      null,
      { depositId: params.depositId, depositKind },
      'صرف وديعة العربون / تسبيق الوعد (arrhes) غير مفعّل في هذا الإصدار بانتظار التأكيد.'
    );
  }

  if (depositKind === 'loan_deposit') {
    throw new DomainComplianceError(
      'ERR_SDC_LOAN_DEPOSIT_LOCKED',
      'SDC',
      null,
      { depositId: params.depositId, depositKind },
      'مال القرض (loan_deposit) محبوس على SDC؛ صرف البائع أو المرتهن مغلق بقرار المكتب.'
    );
  }

  if (!params.incomingCleared || !params.hasPostedEntry) {
    throw new DomainComplianceError(
      'ERR_SDC_OUTGOING_REQUIRES_CLEARED_FUNDS',
      'SDC',
      null,
      { depositId: params.depositId },
      'لا يُصرف أي مبلغ من SDC قبل تحصيل الصك أو التحويل الوارد في كشف SDC ووجود قيد مرحّل.'
    );
  }

  if (params.depositStatus !== 'tax_verified' && params.depositStatus !== 'suspended') {
    throw new DomainComplianceError(
      'ERR_SDC_TAX_CLEARANCE_REQUIRED',
      'SDC',
      null,
      { depositId: params.depositId, status: params.depositStatus },
      'الوديعة ليست في حالة تسمح بالصرف (يجب أن تكون محصّلة وفي الانتظار أو محققة جبائياً).'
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

  const deposit = params.depositAmountCentimes;

  if (depositKind === 'company_capital') {
    if (params.companyRcRef?.trim() && params.companyRcDate?.trim()) {
      return buildFullReleaseComputation(deposit, 'COMPANY_CAPITAL_RC', 'beneficiary');
    }
    if (params.subscribedAt?.trim() && issueDate >= addCalendarMonthsIso(params.subscribedAt, 6)) {
      return buildFullReleaseComputation(deposit, 'COMPANY_CAPITAL_6M_REFUND', 'payer');
    }
    throw new DomainComplianceError(
      'ERR_SDC_COMPANY_CAPITAL_GATE_UNMET',
      'SDC',
      null,
      {
        depositId: params.depositId,
        subscribedAt: params.subscribedAt ?? null,
        companyRcRef: params.companyRcRef ?? null,
      },
      'صرف رأس مال شركة (ش.ذ.م.م) يتطلب القيد في السجل التجاري لدفعه للمسيّر، أو انقضاء 6 أشهر من الاكتتاب دون تأسيس لرده للشريك (م.567 ق.ت).'
    );
  }

  if (depositKind === 'vefa_installment') {
    if (params.exemptionBasis === 'VEFA_CLEAN_TAX_EXTRACT_3M') {
      if (!params.exemptionDocRef?.trim() || !params.exemptionDocDate?.trim()) {
        throw new DomainComplianceError(
          'ERR_SDC_VEFA_PROMOTER_GATE_UNMET',
          'SDC',
          null,
          { depositId: params.depositId },
          'يجب إدخال مرجع وتاريخ المستخرج الضريبي المصفّى للمرقي (المادة 257).'
        );
      }
      if (issueDate > addCalendarMonthsIso(params.exemptionDocDate, 3)) {
        throw new DomainComplianceError(
          'ERR_SDC_EXEMPTION_DOC_EXPIRED',
          'SDC',
          null,
          { depositId: params.depositId, exemptionDocDate: params.exemptionDocDate, issueDate },
          'المستخرج الضريبي المصفّى للمرقي تجاوز مدة ثلاثة أشهر ويجب تجديده (المادة 257).'
        );
      }
      return buildFullReleaseComputation(deposit, 'VEFA_PROMOTER_RELEASE', 'beneficiary');
    }
    if (params.taxDoc) {
      return buildTaxDocComputation(deposit, params.taxDoc, 'beneficiary');
    }
    if (
      params.taxRequestFiledAt?.trim() &&
      !params.taxResponseAt &&
      issueDate >= addDaysIso(params.taxRequestFiledAt, 30)
    ) {
      return buildFullReleaseComputation(deposit, 'VEFA_PROMOTER_RELEASE', 'beneficiary');
    }
    throw new DomainComplianceError(
      'ERR_SDC_VEFA_PROMOTER_GATE_UNMET',
      'SDC',
      null,
      { depositId: params.depositId },
      'صرف قسط الترقية للمرقي يتطلب مستخرجاً ضريبياً مصفّى لا يتجاوز 3 أشهر (م.257) أو إتمام مسار المادة 256.'
    );
  }

  // price_fifth or contract_deposit
  if (params.taxDoc) {
    return buildTaxDocComputation(deposit, params.taxDoc, 'beneficiary');
  }

  if (params.exemptionBasis && params.exemptionBasis !== 'NONE') {
    if (!params.exemptionDocRef?.trim() || !params.exemptionDocDate?.trim()) {
      throw new DomainComplianceError(
        'ERR_SDC_EXEMPTION_DOC_INCOMPLETE',
        'SDC',
        null,
        { depositId: params.depositId, exemptionBasis: params.exemptionBasis },
        'توثيق إعفاء المادة 257 يتطلب رقم المرجع وتاريخ الوثيقة.'
      );
    }
    if (
      params.exemptionBasis === 'VEFA_CLEAN_TAX_EXTRACT_3M' &&
      issueDate > addCalendarMonthsIso(params.exemptionDocDate, 3)
    ) {
      throw new DomainComplianceError(
        'ERR_SDC_EXEMPTION_DOC_EXPIRED',
        'SDC',
        null,
        { depositId: params.depositId, exemptionDocDate: params.exemptionDocDate, issueDate },
        'وثيقة الإعفاء (مستخرج ضريبي مصفّى 3 أشهر) منتهية الصلاحية.'
      );
    }
    return buildFullReleaseComputation(deposit, 'ART257_EXEMPTION', 'beneficiary');
  }

  if (params.taxRequestFiledAt?.trim() && !params.taxResponseAt) {
    if (issueDate < addDaysIso(params.taxRequestFiledAt, 30)) {
      throw new DomainComplianceError(
        'ERR_SDC_ART256_30D_NOT_ELAPSED',
        'SDC',
        null,
        { depositId: params.depositId, taxRequestFiledAt: params.taxRequestFiledAt, issueDate },
        'لم تنقضِ مهلة 30 يوماً من تاريخ إيداع طلب الوضعية الجبائية بعد (المادة 256).'
      );
    }
    return buildFullReleaseComputation(deposit, 'ART256_30D_TIMEOUT', 'beneficiary');
  }

  throw new DomainComplianceError(
    'ERR_SDC_TAX_CLEARANCE_REQUIRED',
    'SDC',
    null,
    { depositId: params.depositId, status: params.depositStatus },
    'لا صرف من حساب SDC قبل تسجيل وثيقة الوضعية الجبائية، أو وثيقة إعفاء المادة 257، أو انقضاء 30 يوماً على طلب المادة 256.'
  );
}
