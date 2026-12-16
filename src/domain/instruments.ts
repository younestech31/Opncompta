import { AccountCode, DomainComplianceError } from './errors';
import { assertPositiveCentimes, Centimes } from './money';
import { DossierType } from './dossiers';

/**
 * مسار حسابي الخزينة (الأقسام 1–4 — القاعدة الآمرة):
 * - SDC: يستقبل ودائع الزبائن (صك/تحويل فقط) ولا يصرف منه إلا صكان بعد الوثيقة الجبائية:
 *   `TAX_DEBT` (قباضة الضرائب) و `CLIENT_REFUND` (رد الباقي للزبون).
 * - OPN: يستقبل مباشرة وبصك/تحويل مستقل (دون أي جسر من SDC) كلاً من:
 *   مؤونات التسجيل والإشهار (`OPN_TAX_PROVISIONS`)، تسبيقات المادة 6 (`OPN_ART6_ADVANCES`)،
 *   والأتعاب + TVA (`OPN_FEES_EARNED`). ويصرف منه رسوم التسجيل (`REGISTRATION_TAX`)،
 *   الإشهار (`PUBLICITY_FEE`)، مصاريف المكتب (`OFFICE_EXPENSE`)، ورد فائض مؤونة/تسبيق OPN (`OPN_PROVISION_REFUND`).
 */
export type InstrumentDirection = 'in' | 'out';
export type InstrumentKind = 'bank_cheque' | 'personal_cheque' | 'transfer' | 'cash' | 'other';
export type SdcOutgoingRole = 'TAX_DEBT' | 'CLIENT_REFUND';
export type OpnOutgoingRole = 'REGISTRATION_TAX' | 'PUBLICITY_FEE' | 'OFFICE_EXPENSE' | 'OPN_PROVISION_REFUND';
export type OpnIntakeTarget = 'OPN_TAX_PROVISIONS' | 'OPN_ART6_ADVANCES' | 'OPN_FEES_EARNED';

export function formatOpnIntakeNote(target: OpnIntakeTarget, opnReceiptRef?: string | null): string {
  const cleanRef = opnReceiptRef?.trim();
  return cleanRef ? `${target} | OPN_RECEIPT=${cleanRef}` : target;
}

export function parseOpnIntakeNote(actionNote?: string | null): {
  opnIntakeTarget: OpnIntakeTarget | null;
  opnReceiptRef: string | null;
} {
  if (!actionNote) return { opnIntakeTarget: null, opnReceiptRef: null };
  let opnIntakeTarget: OpnIntakeTarget | null = null;
  if (actionNote.includes('OPN_FEES_EARNED')) opnIntakeTarget = 'OPN_FEES_EARNED';
  else if (actionNote.includes('OPN_ART6_ADVANCES')) opnIntakeTarget = 'OPN_ART6_ADVANCES';
  else if (actionNote.includes('OPN_TAX_PROVISIONS')) opnIntakeTarget = 'OPN_TAX_PROVISIONS';

  const receiptMatch = actionNote.match(/OPN_RECEIPT=([^\s|]+)/);
  return {
    opnIntakeTarget,
    opnReceiptRef: receiptMatch ? receiptMatch[1] : null,
  };
}
export type InstrumentStatus =
  | 'recorded'
  | 'in_hand'
  | 'deposited'
  | 'clearing'
  | 'cleared'
  | 'rejected'
  | 'cancelled'
  | 'opposed';
export type OriginZone = 'DZ' | 'MED_EU' | 'OTHER';

export interface IncomingInstrumentInput {
  accountCode: AccountCode;
  kind: InstrumentKind;
  dossierId?: number | null;
  dossierType?: DossierType | null;
  amountCentimes: Centimes;
  isMixedDepositAndFee?: boolean;
  isForeignCurrency?: boolean;
  isEndorsedToThirdParty?: boolean;
  cashCeilingCentimes: Centimes;
}

export function validateIncomingInstrument(input: IncomingInstrumentInput): void {
  assertPositiveCentimes(input.amountCentimes, 'amountCentimes');

  if (input.isForeignCurrency) {
    throw new DomainComplianceError(
      'ERR_FOREIGN_CURRENCY_FORBIDDEN',
      input.accountCode,
      input.dossierId ?? null,
      {},
      'العملة المعتمدة هي الدينار الجزائري فقط؛ يُمنع إيداع صك بعملة أجنبية.'
    );
  }

  if (input.isEndorsedToThirdParty) {
    throw new DomainComplianceError(
      'ERR_CHEQUE_ENDORSEMENT_FORBIDDEN',
      input.accountCode,
      input.dossierId ?? null,
      {},
      'الصك يجب أن يكون مسطّراً وغير قابل للتظهير؛ يمنع تظهير صك زبون.'
    );
  }

  if (input.isMixedDepositAndFee) {
    throw new DomainComplianceError(
      'ERR_MIXED_CHEQUE_REJECTED',
      input.accountCode,
      input.dossierId ?? null,
      { accountCode: input.accountCode },
      'يُرفض الصك الذي يجمع بين وديعة SDC ورسوم/أتعاب OPN؛ يُطلب صكان منفصلان.'
    );
  }

  if (input.kind === 'cash') {
    if (input.accountCode === 'SDC') {
      throw new DomainComplianceError(
        'ERR_CASH_FORBIDDEN_ON_SDC',
        'SDC',
        input.dossierId ?? null,
        { amountCentimes: input.amountCentimes },
        'ممنوع قبض النقد على حساب الودائع SDC (القانون 06-02 وقانون المالية 2025).'
      );
    }
    if (
      input.dossierType === 'vente_ancien' ||
      input.dossierType === 'vente_vehicule' ||
      input.dossierType === 'vefa'
    ) {
      throw new DomainComplianceError(
        'ERR_CASH_BANNED_ON_DOSSIER_TYPE',
        input.accountCode,
        input.dossierId ?? null,
        { dossierType: input.dossierType },
        'الدفع نقداً ممنوع قانوناً في بيوع العقارات والمركبات والبيع على التصاميم (قانون المالية 2025).'
      );
    }
    if (input.amountCentimes > input.cashCeilingCentimes) {
      throw new DomainComplianceError(
        'ERR_CASH_EXCEEDS_FINANCE_LAW_CEILING',
        input.accountCode,
        input.dossierId ?? null,
        { amountCentimes: input.amountCentimes, cashCeilingCentimes: input.cashCeilingCentimes },
        'المبلغ النقدي يتجاوز السقف المحدد في جدول التعريفة الساري.'
      );
    }
  }
}

const ALLOWED_TRANSITIONS: Record<InstrumentStatus, InstrumentStatus[]> = {
  recorded: ['in_hand', 'deposited', 'cancelled'],
  in_hand: ['deposited', 'rejected', 'cancelled', 'opposed'],
  deposited: ['clearing', 'cleared', 'rejected', 'opposed'],
  clearing: ['cleared', 'rejected', 'opposed'],
  cleared: [],
  rejected: ['deposited', 'cancelled'], // Sec. 6.3: Re-presentation allowed without deletion
  cancelled: [],
  opposed: ['rejected', 'cancelled'],
};

export function validateInstrumentTransition(params: {
  accountCode: AccountCode;
  direction: InstrumentDirection;
  fromStatus: InstrumentStatus;
  toStatus: InstrumentStatus;
  depositSlipId?: number | null;
  depositSlipAccountCode?: AccountCode | null;
  postedEntryId?: number | null;
  matchedStatementLineAccountCode?: AccountCode | null;
  clearanceDate?: string | null;
  reason?: string | null;
}): void {
  if (params.fromStatus === params.toStatus) return;

  const allowed = ALLOWED_TRANSITIONS[params.fromStatus] ?? [];
  if (!allowed.includes(params.toStatus)) {
    throw new DomainComplianceError(
      'ERR_INVALID_INSTRUMENT_TRANSITION',
      params.accountCode,
      null,
      { from: params.fromStatus, to: params.toStatus },
      `انتقال حالة الصك من (${params.fromStatus}) إلى (${params.toStatus}) غير مسموح.`
    );
  }

  if (
    params.direction === 'in' &&
    (params.toStatus === 'deposited' || params.toStatus === 'clearing' || params.toStatus === 'cleared')
  ) {
    if (!params.depositSlipId) {
      throw new DomainComplianceError(
        'ERR_DEPOSIT_SLIP_REQUIRED',
        params.accountCode,
        null,
        { toStatus: params.toStatus },
        'الإيداع يتطلب قسيمة إيداع تحمل رمز الحساب الصحيح.'
      );
    }
    if (params.depositSlipAccountCode && params.depositSlipAccountCode !== params.accountCode) {
      throw new DomainComplianceError(
        'ERR_DEPOSIT_SLIP_WRONG_ACCOUNT',
        params.accountCode,
        null,
        { slipAccount: params.depositSlipAccountCode, instrumentAccount: params.accountCode },
        `قسيمة الإيداع خاصة بحساب ${params.depositSlipAccountCode} ولا تصلح لحساب ${params.accountCode}.`
      );
    }
  }

  if (params.toStatus === 'cleared') {
    if (!params.postedEntryId || !params.clearanceDate) {
      throw new DomainComplianceError(
        'ERR_INSTRUMENT_CLEARED_REQUIRES_POSTED_ENTRY',
        params.accountCode,
        null,
        {},
        'لا يُعد الصك محصّلاً قبل ترحيل القيد المحاسبي وتاريخ التحصيل.'
      );
    }
    if (params.matchedStatementLineAccountCode !== params.accountCode) {
      throw new DomainComplianceError(
        'ERR_INSTRUMENT_CLEARED_REQUIRES_STATEMENT_MATCH',
        params.accountCode,
        null,
        { matchedAccount: params.matchedStatementLineAccountCode, expected: params.accountCode },
        `التحصيل لا يكتمل إلا بمطابقة سطر في كشف حساب ${params.accountCode} نفسه.`
      );
    }
  }

  if (params.toStatus === 'rejected' && (!params.reason || !params.reason.trim())) {
    throw new DomainComplianceError(
      'ERR_INSTRUMENT_REJECTION_REQUIRES_REASON',
      params.accountCode,
      null,
      {},
      'يجب تسجيل سبب رفض الصك (بدون رصيد / توقيع / معارضة).'
    );
  }

  if (params.toStatus === 'cancelled' && (!params.reason || !params.reason.trim())) {
    throw new DomainComplianceError(
      'ERR_INSTRUMENT_CANCELLATION_REQUIRES_REASON',
      params.accountCode,
      null,
      {},
      'يجب توثيق سبب إلغاء الصك (يُستهلك الرقم ولا يُحذف).'
    );
  }
}

export interface ChequeDeadlineInfo {
  limitDays: 20 | 30 | 70;
  deadlineDate: string;
  daysRemaining: number;
  isOverdue: boolean;
  isExpiringSoon: boolean;
  labelAr: string;
}

/**
 * Commercial Code Art. 501–503: 20d DZ, 30d MED/EU, 70d other.
 * Overdue cheques are flagged "خارج الأجل" and NEVER auto-cancelled (Art. 503).
 */
export function computeChequePresentationDeadline(
  issueDateIso: string,
  originZone: OriginZone,
  todayIso: string,
  status: InstrumentStatus
): ChequeDeadlineInfo {
  const limitDays: 20 | 30 | 70 = originZone === 'DZ' ? 20 : originZone === 'MED_EU' ? 30 : 70;
  const issueMs = Date.parse(`${issueDateIso.slice(0, 10)}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  const deadlineMs = issueMs + limitDays * 86400000;
  const deadlineDate = new Date(deadlineMs).toISOString().slice(0, 10);
  const daysRemaining = Math.floor((deadlineMs - todayMs) / 86400000);
  const active = status !== 'cleared' && status !== 'cancelled';
  const isOverdue = active && daysRemaining < 0;
  const isExpiringSoon = active && daysRemaining >= 0 && daysRemaining <= 5;

  const labelAr = isOverdue
    ? `خارج الأجل (${Math.abs(daysRemaining)} يوم تأخير — المادة 503 تجاري: لا يُلغى آلياً)`
    : isExpiringSoon
    ? `يقترب من أجل ${limitDays} يوماً (متبقي ${daysRemaining} يوم)`
    : `ضمن الأجل (${daysRemaining} يوم متبقي من ${limitDays})`;

  return { limitDays, deadlineDate, daysRemaining, isOverdue, isExpiringSoon, labelAr };
}
