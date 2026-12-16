import { AccountCode, DomainComplianceError } from './errors';

export type ChequeBookStatus = 'active' | 'exhausted' | 'opposed';

export interface ChequeBookRecord {
  id: number;
  accountCode: AccountCode;
  bookLabel: string;
  seriesFrom: number;
  seriesTo: number;
  nextExpectedNumber: number;
  status: ChequeBookStatus;
  issuedAt: string;
  closedAt?: string | null;
  closureReason?: string | null;
}

export interface ChequeBookCreationCheck {
  crossAccountOverlapWarning: boolean;
  overlappingOtherAccountSeries?: { accountCode: AccountCode; seriesFrom: number; seriesTo: number };
}

export function validateNewChequeBook(
  existingBooks: ChequeBookRecord[],
  candidate: { accountCode: AccountCode; seriesFrom: number; seriesTo: number; bookLabel: string }
): ChequeBookCreationCheck {
  if (!Number.isSafeInteger(candidate.seriesFrom) || !Number.isSafeInteger(candidate.seriesTo) || candidate.seriesFrom < 1 || candidate.seriesTo < candidate.seriesFrom) {
    throw new DomainComplianceError(
      'ERR_INVALID_CHEQUE_SERIES',
      candidate.accountCode,
      null,
      candidate,
      'مدى ترقيم دفتر الصكوك غير صالح.'
    );
  }

  if (!candidate.bookLabel.trim()) {
    throw new DomainComplianceError('ERR_CHEQUE_BOOK_LABEL_REQUIRED', candidate.accountCode, null, {}, 'تسمية دفتر الصكوك إلزامية.');
  }

  let otherOverlap: ChequeBookCreationCheck['overlappingOtherAccountSeries'];
  for (const b of existingBooks) {
    const overlaps = candidate.seriesFrom <= b.seriesTo && candidate.seriesTo >= b.seriesFrom;
    if (overlaps && b.accountCode === candidate.accountCode) {
      throw new DomainComplianceError(
        'ERR_CHEQUE_BOOK_SAME_ACCOUNT_OVERLAP',
        candidate.accountCode,
        null,
        { existingBookId: b.id, candidate },
        `تداخل مرفوض في ترقيم الدفتر داخل حساب ${candidate.accountCode} (${b.seriesFrom}..${b.seriesTo}).`
      );
    }
    if (overlaps && b.accountCode !== candidate.accountCode && !otherOverlap) {
      otherOverlap = { accountCode: b.accountCode, seriesFrom: b.seriesFrom, seriesTo: b.seriesTo };
    }
  }

  return otherOverlap
    ? { crossAccountOverlapWarning: true, overlappingOtherAccountSeries: otherOverlap }
    : { crossAccountOverlapWarning: false };
}

export function validateOutgoingChequeFromBook(
  book: ChequeBookRecord,
  targetAccountCode: AccountCode,
  chequeNumberInt: number
): void {
  if (book.accountCode !== targetAccountCode) {
    throw new DomainComplianceError(
      'ERR_CHEQUE_BOOK_WRONG_ACCOUNT',
      targetAccountCode,
      null,
      { bookAccount: book.accountCode, targetAccountCode, chequeNumberInt },
      `ممنوع استعمال صك من دفتر ${book.accountCode} لحساب ${targetAccountCode} (القانون 06-02 مادة 42).`
    );
  }
  if (book.status !== 'active') {
    throw new DomainComplianceError(
      'ERR_CHEQUE_BOOK_NOT_ACTIVE',
      targetAccountCode,
      null,
      { bookId: book.id, status: book.status },
      `دفتر الصكوك (${book.bookLabel}) غير نشط (${book.status}).`
    );
  }
  if (chequeNumberInt !== book.nextExpectedNumber || chequeNumberInt > book.seriesTo) {
    throw new DomainComplianceError(
      'ERR_INVALID_OR_GAPPED_CHEQUE_NUMBER',
      targetAccountCode,
      null,
      { expected: book.nextExpectedNumber, actual: chequeNumberInt, seriesTo: book.seriesTo },
      `ترقيم الجذور متسلسل بدون فجوات: الرقم المنتظر هو ${book.nextExpectedNumber} وليس ${chequeNumberInt}.`
    );
  }
}

export function findStubGaps(book: ChequeBookRecord, issuedNumbers: number[]): number[] {
  const issuedSet = new Set(issuedNumbers);
  const gaps: number[] = [];
  for (let n = book.seriesFrom; n < book.nextExpectedNumber; n++) {
    if (!issuedSet.has(n)) {
      gaps.push(n);
    }
  }
  return gaps;
}
