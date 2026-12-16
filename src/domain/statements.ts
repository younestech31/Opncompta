import { AccountCode, DomainComplianceError } from './errors';
import { isCalendarDate } from './date';
import { JournalEntryRecord } from './journal';
import { Centimes, dzdToCentimes } from './money';

export interface RawStatementRow {
  lineDate?: string;
  valueDate?: string;
  direction?: string;
  debit?: string | number;
  credit?: string | number;
  amount?: string | number;
  bankReference?: string;
  label?: string;
}

export interface NormalizedStatementLine {
  lineDate: string;
  valueDate: string | null;
  direction: 'credit' | 'debit';
  amountCentimes: Centimes;
  bankReference: string;
  label: string;
}

export function normalizeStatementRows(
  accountCode: AccountCode,
  rows: RawStatementRow[],
  existingBankRefs: Set<string>
): NormalizedStatementLine[] {
  const seenInFile = new Set<string>();
  const normalized: NormalizedStatementLine[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const ref = (r.bankReference ?? '').trim();
    if (!ref) {
      throw new DomainComplianceError(
        'ERR_STATEMENT_MISSING_REFERENCE',
        accountCode,
        null,
        { rowIndex: i + 1 },
        `السطر ${i + 1} في كشف ${accountCode} خالٍ من مرجع العملية البنكية.`
      );
    }
    if (existingBankRefs.has(ref) || seenInFile.has(ref)) {
      throw new DomainComplianceError(
        'ERR_DUPLICATE_STATEMENT_REFERENCE',
        accountCode,
        null,
        { accountCode, bankReference: ref },
        `السطر ذو المرجع (${ref}) مستورد مسبقاً في كشف ${accountCode}.`
      );
    }
    seenInFile.add(ref);

    const lineDate = (r.lineDate ?? '').trim();
    if (!isCalendarDate(lineDate)) {
      throw new DomainComplianceError(
        'ERR_STATEMENT_INVALID_DATE',
        accountCode,
        null,
        { rowIndex: i + 1, lineDate },
        `تاريخ غير صالح في السطر ${i + 1} (المطلوب YYYY-MM-DD ميلادي).`
      );
    }

    const valueDate = r.valueDate?.trim() || null;
    if (valueDate !== null && !isCalendarDate(valueDate)) {
      throw new DomainComplianceError('ERR_STATEMENT_INVALID_VALUE_DATE', accountCode, null,
        { rowIndex: i + 1, valueDate }, `تاريخ القيمة في السطر ${i + 1} غير صالح.`);
    }

    let direction: 'credit' | 'debit';
    let amountCentimes: Centimes;

    const debitVal = r.debit !== undefined && String(r.debit).trim() !== '' ? dzdToCentimes(r.debit) : 0;
    const creditVal = r.credit !== undefined && String(r.credit).trim() !== '' ? dzdToCentimes(r.credit) : 0;

    if (debitVal < 0 || creditVal < 0 || (debitVal > 0 && creditVal > 0)) {
      throw new DomainComplianceError('ERR_STATEMENT_AMBIGUOUS_AMOUNT', accountCode, null,
        { rowIndex: i + 1 }, `مبالغ المدين والدائن متعارضة في السطر ${i + 1}.`);
    }
    const suppliedDirection = r.direction?.trim();
    if (suppliedDirection && suppliedDirection !== 'credit' && suppliedDirection !== 'debit') {
      throw new DomainComplianceError('ERR_STATEMENT_INVALID_DIRECTION', accountCode, null,
        { rowIndex: i + 1 }, `اتجاه العملية في السطر ${i + 1} غير صالح.`);
    }

    if (creditVal > 0 && debitVal === 0) {
      direction = 'credit';
      amountCentimes = creditVal;
    } else if (debitVal > 0 && creditVal === 0) {
      direction = 'debit';
      amountCentimes = debitVal;
    } else if (suppliedDirection === 'credit' || suppliedDirection === 'debit') {
      direction = suppliedDirection;
      amountCentimes = dzdToCentimes(r.amount ?? 0);
    } else {
      throw new DomainComplianceError(
        'ERR_STATEMENT_INVALID_AMOUNT',
        accountCode,
        null,
        { rowIndex: i + 1, row: r },
        `تعذر تحديد مبلغ الدائن/المدين في السطر ${i + 1}.`
      );
    }

    if ((suppliedDirection && suppliedDirection !== direction) ||
        ((debitVal > 0 || creditVal > 0) && r.amount !== undefined && String(r.amount).trim() !== '' &&
          dzdToCentimes(r.amount) !== amountCentimes)) {
      throw new DomainComplianceError('ERR_STATEMENT_AMBIGUOUS_AMOUNT', accountCode, null,
        { rowIndex: i + 1 }, `اتجاه أو مبلغ السطر ${i + 1} لا يطابق أعمدة المدين والدائن.`);
    }

    if (amountCentimes <= 0) {
      throw new DomainComplianceError(
        'ERR_STATEMENT_ZERO_AMOUNT',
        accountCode,
        null,
        { rowIndex: i + 1 },
        `المبلغ يجب أن يكون موجباً في السطر ${i + 1}.`
      );
    }

    normalized.push({
      lineDate,
      valueDate,
      direction,
      amountCentimes,
      bankReference: ref,
      label: (r.label ?? '').trim() || ref,
    });
  }

  return normalized;
}

export interface StatementLineRecord {
  id: number;
  statementId: number;
  accountCode: AccountCode;
  lineDate: string;
  direction: 'credit' | 'debit';
  amountCentimes: Centimes;
  bankReference: string;
  label: string;
  matchedJournalEntryId: number | null;
}

export function validateStatementLineMatch(
  line: StatementLineRecord,
  entry: JournalEntryRecord
): void {
  if (line.matchedJournalEntryId !== null) {
    throw new DomainComplianceError(
      'ERR_STATEMENT_LINE_ALREADY_MATCHED',
      line.accountCode,
      entry.dossierId ?? null,
      { lineId: line.id, existingEntryId: line.matchedJournalEntryId },
      'السطر المحسوم في كشف الخزينة لا يُطابق مرتين.'
    );
  }
  if (line.accountCode !== entry.accountCode) {
    throw new DomainComplianceError(
      'ERR_STATEMENT_MATCH_WRONG_ACCOUNT',
      line.accountCode,
      entry.dossierId ?? null,
      { lineAccount: line.accountCode, entryAccount: entry.accountCode },
      `لا يمكن مطابقة سطر كشف ${line.accountCode} مع قيد من حساب ${entry.accountCode}.`
    );
  }
  if (line.amountCentimes !== entry.amountCentimes) {
    throw new DomainComplianceError(
      'ERR_STATEMENT_MATCH_AMOUNT_MISMATCH',
      line.accountCode,
      entry.dossierId ?? null,
      { lineAmount: line.amountCentimes, entryAmount: entry.amountCentimes },
      'مبلغ سطر الكشف لا يساوي مبلغ القيد المحاسبي.'
    );
  }
}
