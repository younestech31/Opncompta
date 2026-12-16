import { AccountCode, DomainComplianceError } from './errors';
import { assertPositiveCentimes, Centimes } from './money';
import { DossierType } from './dossiers';

/**
 * مسار حسابي الخزينة (الأقسام 1–4 + الدراسة الموحدة 16 ديسمبر 2026):
 * - SDC: يستقبل ودائع الزبائن (صك، تحويل، دفع إلكتروني، أو نقد خارج منع المادة 207).
 *   ولا يصرف منه إلا حسب نوع الوديعة وبوابتها القانونية (`TAX_DEBT` و `CLIENT_REFUND`).
 * - OPN: يستقبل مباشرة وبأداة مستقلة (دون أي جسر من SDC) كلاً من:
 *   مؤونات التسجيل والإشهار (`OPN_TAX_PROVISIONS`)، تسبيقات المادة 6 (`OPN_ART6_ADVANCES`)،
 *   والأتعاب + TVA (`OPN_FEES_EARNED`). ويصرف منه رسوم التسجيل (`REGISTRATION_TAX`)،
 *   الإشهار (`PUBLICITY_FEE`)، مصاريف المكتب (`OFFICE_EXPENSE`)، ورد فائض مؤونة/تسبيق OPN المرصود (`OPN_PROVISION_REFUND`).
 */
export type InstrumentDirection = 'in' | 'out';
export type InstrumentKind = 'bank_cheque' | 'personal_cheque' | 'transfer' | 'electronic' | 'cash';
export type SdcOutgoingRole = 'TAX_DEBT' | 'CLIENT_REFUND' | 'PROMOTER_PAYOUT';
export type OpnOutgoingRole = 'REGISTRATION_TAX' | 'PUBLICITY_FEE' | 'OFFICE_EXPENSE' | 'OPN_PROVISION_REFUND';
export type OpnIntakeTarget = 'OPN_TAX_PROVISIONS' | 'OPN_ART6_ADVANCES' | 'OPN_FEES_EARNED';

export type AmountLayer = 'in_office' | 'in_transit' | 'cleared' | 'statement_only';

export interface AmountLayerBadge {
  layer: AmountLayer;
  labelAr: string;
}

export function getInstrumentAmountLayerInfo(
  direction: InstrumentDirection,
  status: InstrumentStatus
): AmountLayerBadge {
  if (status === 'cleared') {
    return { layer: 'cleared', labelAr: 'مرصود' };
  }
  if (direction === 'out') {
    if (status === 'cancelled' || status === 'rejected' || status === 'opposed') {
      return { layer: 'in_office', labelAr: 'ملغى / مرفوض' };
    }
    return { layer: 'in_transit', labelAr: 'لم يُخصم' };
  }
  if (status === 'deposited' || status === 'clearing') {
    return { layer: 'in_transit', labelAr: 'على جدول الإرسال' };
  }
  if (status === 'rejected' || status === 'cancelled' || status === 'opposed') {
    return { layer: 'in_office', labelAr: 'مرفوض / ملغى' };
  }
  return { layer: 'in_office', labelAr: 'في المكتب' };
}

export function isChequeKind(kind: InstrumentKind): boolean {
  return kind === 'bank_cheque' || kind === 'personal_cheque';
}

export function isDirectStatementKind(kind: InstrumentKind): boolean {
  return kind === 'transfer' || kind === 'electronic';
}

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

export interface IncomingWarning {
  ruleCode: string;
  messageAr: string;
}

export interface IncomingInstrumentInput {
  accountCode: AccountCode;
  kind: InstrumentKind;
  dossierId?: number | null;
  dossierType?: DossierType | null;
  sdcDepositKind?: string | null;
  amountCentimes: Centimes;
  isMixedDepositAndFee?: boolean;
  isForeignCurrency?: boolean;
  isEndorsedToThirdParty?: boolean;
  cashCeilingCentimes: Centimes;
  overrideReason?: string | null;
}

export function evaluateIncomingCashWarnings(input: {
  accountCode: AccountCode;
  kind: InstrumentKind;
  dossierType?: DossierType | null;
  sdcDepositKind?: string | null;
  amountCentimes: Centimes;
  cashCeilingCentimes: Centimes;
}): IncomingWarning[] {
  if (input.kind !== 'cash') return [];
  const warnings: IncomingWarning[] = [];

  if (
    input.dossierType === 'promesse' ||
    input.dossierType === 'reservation' ||
    input.sdcDepositKind === 'arrhes'
  ) {
    warnings.push({
      ruleCode: 'WARN_CASH_PROMESSE_OR_RESERVATION',
      messageAr:
        'تنبيه [تأكيد]: الدفع نقداً في الوعد بالبيع أو حفظ الحق قد يدخل في منع المادة 207 (ق.م 2025)؛ يلزم توثيق سبب كتابي.',
    });
  }

  if (input.amountCentimes > input.cashCeilingCentimes) {
    warnings.push({
      ruleCode: 'WARN_CASH_EXCEEDS_SOFT_CEILING',
      messageAr:
        'تنبيه [قرار]: المبلغ النقدي يتجاوز سقف 100,000 دج الاستئناسي؛ مسموح بتحذير وسبب مكتوب.',
    });
  }

  if (input.accountCode === 'SDC') {
    warnings.push({
      ruleCode: 'WARN_SDC_CASH_REQUIRES_DEPOSIT_SLIP',
      messageAr:
        'تنبيه النقد على SDC: يتطلب وصل إيداع نقدي إلى رقم SDC ثم مطابقة سطر الكشف قبل اعتباره مرصوداً.',
    });
  }

  return warnings;
}

export function validateIncomingInstrument(input: IncomingInstrumentInput): { warnings: IncomingWarning[] } {
  assertPositiveCentimes(input.amountCentimes, 'amountCentimes');

  if (input.isForeignCurrency) {
    throw new DomainComplianceError(
      'ERR_FOREIGN_CURRENCY_FORBIDDEN',
      input.accountCode,
      input.dossierId ?? null,
      {},
      'العملة المعتمدة هي الدينار الجزائري فقط؛ يُمنع إيداع صك أو أداة بعملة أجنبية.'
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
      'يُرفض الصك أو التحويل الذي يجمع بين وديعة SDC ورسوم/أتعاب OPN؛ تُطلب أداتان منفصلتان.'
    );
  }

  if (input.kind === 'cash') {
    // Finance Law 2025 Art. 207 + Treasury Instruction 1 (Jan 7, 2025): hard statutory ban
    if (
      input.dossierType === 'vente_ancien' ||
      input.dossierType === 'vente_vehicule' ||
      input.dossierType === 'vefa' ||
      input.sdcDepositKind === 'price_fifth'
    ) {
      throw new DomainComplianceError(
        'ERR_CASH_BANNED_ON_DOSSIER_TYPE',
        input.accountCode,
        input.dossierId ?? null,
        { dossierType: input.dossierType ?? null, sdcDepositKind: input.sdcDepositKind ?? null },
        'الدفع نقداً ممنوع قانوناً في المعاملات العقارية وبيوع المركبات والبيع على التصاميم (المادة 207 ق.م 2025).'
      );
    }

    const warnings = evaluateIncomingCashWarnings(input);
    if (warnings.length > 0 && (!input.overrideReason || !input.overrideReason.trim())) {
      throw new DomainComplianceError(
        'ERR_CASH_WARNING_REQUIRES_OVERRIDE_REASON',
        input.accountCode,
        input.dossierId ?? null,
        { warnings },
        warnings.map((w) => w.messageAr).join(' ')
      );
    }
    return { warnings };
  }

  return { warnings: [] };
}

const ALLOWED_TRANSITIONS: Record<InstrumentStatus, InstrumentStatus[]> = {
  recorded: ['in_hand', 'deposited', 'cleared', 'cancelled'],
  in_hand: ['deposited', 'cleared', 'rejected', 'cancelled', 'opposed'],
  deposited: ['clearing', 'cleared', 'rejected', 'opposed'],
  clearing: ['cleared', 'rejected', 'cancelled', 'opposed'],
  cleared: [],
  rejected: ['deposited', 'cancelled'], // Sec. 6.3 / §8: Re-presentation or cancellation without deletion
  cancelled: [],
  opposed: ['rejected', 'cancelled'],
};

export function validateInstrumentTransition(params: {
  accountCode: AccountCode;
  direction: InstrumentDirection;
  kind?: InstrumentKind;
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
      `انتقال حالة الأداة من (${params.fromStatus}) إلى (${params.toStatus}) غير مسموح.`
    );
  }

  const directStatement = params.kind ? isDirectStatementKind(params.kind) : false;

  if (params.direction === 'in') {
    if (directStatement) {
      if (params.toStatus === 'deposited' || params.toStatus === 'clearing' || params.toStatus === 'in_hand') {
        throw new DomainComplianceError(
          'ERR_DIRECT_TRANSFER_SKIPS_DEPOSIT_SLIP',
          params.accountCode,
          null,
          { kind: params.kind, toStatus: params.toStatus },
          'التحويل والدفع الإلكتروني ينتقلان من «مُبلَّغ» إلى «مرصود» مباشرة بسطر الكشف دون قسيمة إيداع.'
        );
      }
    } else {
      if (params.fromStatus === 'recorded' && params.toStatus === 'cleared') {
        throw new DomainComplianceError(
          'ERR_DEPOSIT_SLIP_REQUIRED',
          params.accountCode,
          null,
          { toStatus: params.toStatus, kind: params.kind ?? null },
          'الشيكات والنقد الوارد لا يُرصَد قبل إدراجه في قسيمة / وصل إيداع.'
        );
      }
      if (params.toStatus === 'deposited' || params.toStatus === 'clearing' || params.toStatus === 'cleared') {
        if (!params.depositSlipId) {
          throw new DomainComplianceError(
            'ERR_DEPOSIT_SLIP_REQUIRED',
            params.accountCode,
            null,
            { toStatus: params.toStatus },
            'الإيداع يتطلب قسيمة / وصل إيداع يحمل رمز الحساب الصحيح.'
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
    }
  }

  if (params.toStatus === 'cleared') {
    if (!params.postedEntryId || !params.clearanceDate) {
      throw new DomainComplianceError(
        'ERR_INSTRUMENT_CLEARED_REQUIRES_POSTED_ENTRY',
        params.accountCode,
        null,
        {},
        'لا يُعد الصك أو التحويل محصّلاً قبل ترحيل القيد المحاسبي وتاريخ التحصيل.'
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
      'يجب توثيق سبب الإلغاء (الأثر والقيد العكسي يبقيان دون حذف).'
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
 * Applies ONLY to cheques (§8 line 122); overdue cheques are flagged "خارج الأجل" and NEVER auto-cancelled.
 */
export function computeChequePresentationDeadline(
  issueDateIso: string,
  originZone: OriginZone,
  todayIso: string,
  status: InstrumentStatus,
  kind: InstrumentKind = 'personal_cheque'
): ChequeDeadlineInfo | null {
  if (!isChequeKind(kind)) return null;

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
