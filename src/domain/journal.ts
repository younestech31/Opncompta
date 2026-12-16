import { AccountCode, DomainComplianceError } from './errors';
import { assertPositiveCentimes } from './money';
import { LEDGER_ACCOUNT_SEEDS } from './office';

/**
 * قيود اليومية المعزولة (Append-Only Journal):
 * - يُحظر نهائياً أي قيد جسر أو تحويل داخلي بين SDC و OPN (`FEE_BRIDGE` / `INTER_ACCOUNT_TRANSFER`).
 * - الأتعاب و TVA ومؤونات التسجيل والإشهار وتسبيقات المادة 6 تُقيّد مباشرة على حساب OPN
 *   عبر `OPN_INCOMING_RECORDED` (دائن: `OPN_FEES_EARNED` أو `OPN_TAX_PROVISIONS` أو `OPN_ART6_ADVANCES`)
 *   ثم `OPN_INCOMING_CLEARED` عند مطابقة كشف خزينة OPN.
 * - حقوق التسجيل والإشهار تُصرف من OPN فقط (`OPN_TAX_PAID`).
 * - التصحيحات تتم بقيد عكسي (`REVERSAL`) على نفس الحساب دون تعديل أو حذف القيود السابقة.
 */
export type JournalEntryType =
  | 'SDC_INCOMING_RECORDED'
  | 'SDC_INCOMING_CLEARED'
  | 'SDC_INCOMING_REJECTED'
  | 'SDC_TAX_DEBT_PAID'
  | 'SDC_DEPOSIT_REFUND'
  | 'SDC_PROMOTER_PAYOUT'
  | 'OPN_INCOMING_RECORDED'
  | 'OPN_INCOMING_CLEARED'
  | 'OPN_INCOMING_REJECTED'
  | 'OPN_TAX_PAID'
  | 'OPN_EXPENSE_PAID'
  | 'OPN_PROVISION_REFUND'
  | 'REVERSAL';

export interface JournalEntryInput {
  accountCode: AccountCode;
  entryDate: string;
  entryType: JournalEntryType | string;
  debitAccount: string;
  creditAccount: string;
  amountCentimes: number;
  dossierId?: number | null;
  instrumentId?: number | null;
  documentRef: string;
  description: string;
  reversesEntryId?: number | null;
  operatorName: string;
}

export interface JournalEntryRecord extends JournalEntryInput {
  id: number;
  createdAt: string;
}

const SDC_TYPES = new Set<string>([
  'SDC_INCOMING_RECORDED',
  'SDC_INCOMING_CLEARED',
  'SDC_INCOMING_REJECTED',
  'SDC_TAX_DEBT_PAID',
  'SDC_DEPOSIT_REFUND',
  'SDC_PROMOTER_PAYOUT',
  'REVERSAL',
]);

const OPN_TYPES = new Set<string>([
  'OPN_INCOMING_RECORDED',
  'OPN_INCOMING_CLEARED',
  'OPN_INCOMING_REJECTED',
  'OPN_TAX_PAID',
  'OPN_EXPENSE_PAID',
  'OPN_PROVISION_REFUND',
  'REVERSAL',
]);

export function validateJournalEntryInput(input: JournalEntryInput): void {
  if (input.entryType === 'FEE_BRIDGE' || input.entryType === 'INTER_ACCOUNT_TRANSFER') {
    throw new DomainComplianceError(
      'ERR_FEE_BRIDGE_PERMANENTLY_PROHIBITED',
      input.accountCode,
      input.dossierId ?? null,
      { entryType: input.entryType },
      'الجسر أو التحويل بين SDC و OPN محظور نهائياً (القانون 06-02 مادة 42).'
    );
  }

  assertPositiveCentimes(input.amountCentimes, 'amountCentimes');

  if (!input.operatorName.trim() || !input.documentRef.trim()) {
    throw new DomainComplianceError(
      'ERR_JOURNAL_MISSING_DOCUMENT_OR_OPERATOR',
      input.accountCode,
      input.dossierId ?? null,
      { documentRef: input.documentRef, operatorName: input.operatorName },
      'لا قيد بلا مرجع وثيقة واسم المستخدم (Operator).'
    );
  }

  if (input.debitAccount === input.creditAccount) {
    throw new DomainComplianceError(
      'ERR_SAME_DEBIT_CREDIT_ACCOUNT',
      input.accountCode,
      input.dossierId ?? null,
      { debitAccount: input.debitAccount },
      'حساب المدين والدائن يجب أن يكونا مختلفين.'
    );
  }

  const debitSeed = LEDGER_ACCOUNT_SEEDS.find((a) => a.code === input.debitAccount);
  const creditSeed = LEDGER_ACCOUNT_SEEDS.find((a) => a.code === input.creditAccount);
  if (!debitSeed || debitSeed.accountCode !== input.accountCode || !creditSeed || creditSeed.accountCode !== input.accountCode) {
    throw new DomainComplianceError(
      'ERR_LEDGER_ACCOUNT_CROSS_CONTAMINATION',
      input.accountCode,
      input.dossierId ?? null,
      { accountCode: input.accountCode, debitAccount: input.debitAccount, creditAccount: input.creditAccount },
      `ممنوع خلط حسابات الدفترين: كل أطراف القيد في ${input.accountCode} يجب أن تنتمي لدفتر ${input.accountCode} وحده.`
    );
  }

  const allowed = input.accountCode === 'SDC' ? SDC_TYPES : OPN_TYPES;
  if (!allowed.has(input.entryType)) {
    throw new DomainComplianceError(
      `ERR_INVALID_ENTRY_TYPE_FOR_${input.accountCode}`,
      input.accountCode,
      input.dossierId ?? null,
      { entryType: input.entryType },
      `نوع القيد ${input.entryType} غير مسموح به على حساب ${input.accountCode}.`
    );
  }

  if (input.entryType === 'REVERSAL' && !input.reversesEntryId) {
    throw new DomainComplianceError(
      'ERR_REVERSAL_MISSING_TARGET',
      input.accountCode,
      input.dossierId ?? null,
      {},
      'القيد العكسي يجب أن يشير إلى القيد الأصلي.'
    );
  }
  if (input.entryType !== 'REVERSAL' && input.reversesEntryId) {
    throw new DomainComplianceError(
      'ERR_NON_REVERSAL_HAS_TARGET',
      input.accountCode,
      input.dossierId ?? null,
      {},
      'لا يمكن ربط قيد عادي بمعرّف قيد معكوس.'
    );
  }
}

export function buildReversalEntry(
  original: JournalEntryRecord,
  targetAccountCode: AccountCode,
  reason: string,
  operatorName: string,
  reversalDate: string
): JournalEntryInput {
  if (original.accountCode !== targetAccountCode) {
    throw new DomainComplianceError(
      'ERR_REVERSAL_WRONG_ACCOUNT',
      targetAccountCode,
      original.dossierId ?? null,
      { originalAccount: original.accountCode, targetAccountCode },
      'التصحيح بقيد عكسي يجب أن يقع على نفس الحساب (SDC أو OPN) ولا يُنقل للحساب الآخر.'
    );
  }
  if (!reason.trim()) {
    throw new DomainComplianceError(
      'ERR_REVERSAL_REQUIRES_REASON',
      original.accountCode,
      original.dossierId ?? null,
      {},
      'يجب توثيق سبب القيد العكسي.'
    );
  }
  return {
    accountCode: original.accountCode,
    entryDate: reversalDate,
    entryType: 'REVERSAL',
    debitAccount: original.creditAccount,
    creditAccount: original.debitAccount,
    amountCentimes: original.amountCentimes,
    dossierId: original.dossierId ?? null,
    instrumentId: original.instrumentId ?? null,
    documentRef: `EXTOURNE-${original.id}`,
    description: `قيد عكسي للقيد #${original.id}: ${reason}`,
    reversesEntryId: original.id,
    operatorName,
  };
}
