import { isCalendarDate } from './date';
import { AccountCode, DomainComplianceError } from './errors';

export interface TreasuryAccountRecord {
  code: AccountCode;
  accountNumber: string;
  certificateTitle: string;
  certificateRef: string;
  openedAt: string;
  authorizedSignatory: string;
  certificateScanPath?: string | null;
}

export interface OfficeConfigRecord {
  notaryName: string;
  officeAddress: string;
  wilayaTreasury: string;
  assujettiTva: boolean;
  activeTariffVersionId: number | null;
  dbCipherMode: 'sqlcipher' | 'wasm_preview' | 'sqlite_unencrypted';
  lastEncryptedBackupAt?: string | null;
}

export interface LedgerAccountSeed {
  code: string;
  accountCode: AccountCode;
  labelAr: string;
  labelFr: string;
  normalSide: 'debit' | 'credit';
}

export const LEDGER_ACCOUNT_SEEDS: readonly LedgerAccountSeed[] = [
  // SDC Ledger (Client Deposits - Escrow)
  {
    code: 'SDC_TREASURY',
    accountCode: 'SDC',
    labelAr: 'خزينة الولاية — حساب الودائع (SDC)',
    labelFr: 'Trésor de Wilaya — Compte SDC',
    normalSide: 'debit',
  },
  {
    code: 'SDC_CHEQUES_IN_COLLECTION',
    accountCode: 'SDC',
    labelAr: 'صكوك قيد التحصيل — SDC',
    labelFr: 'Chèques à l’encaissement — SDC',
    normalSide: 'debit',
  },
  {
    code: 'SDC_CLIENT_DEPOSITS',
    accountCode: 'SDC',
    labelAr: 'ودائع الزبائن المعلّقة — SDC',
    labelFr: 'Dépôts clients consignés — SDC',
    normalSide: 'credit',
  },
  {
    code: 'SDC_TAX_DEBT_PAYABLE',
    accountCode: 'SDC',
    labelAr: 'ديون جبائية محققة لقباضة الضرائب — SDC',
    labelFr: 'Dettes fiscales vérifiées — SDC',
    normalSide: 'debit',
  },
  {
    code: 'SDC_REFUND_PAYABLE',
    accountCode: 'SDC',
    labelAr: 'رد باقي الوديعة للزبون — SDC',
    labelFr: 'Restitution solde client — SDC',
    normalSide: 'debit',
  },
  // OPN Ledger (Office Account & Deed Registration/Publicity Taxes)
  {
    code: 'OPN_TREASURY',
    accountCode: 'OPN',
    labelAr: 'خزينة الولاية — حساب المكتب (OPN)',
    labelFr: 'Trésor de Wilaya — Compte OPN',
    normalSide: 'debit',
  },
  {
    code: 'OPN_CHEQUES_IN_COLLECTION',
    accountCode: 'OPN',
    labelAr: 'صكوك قيد التحصيل — OPN',
    labelFr: 'Chèques à l’encaissement — OPN',
    normalSide: 'debit',
  },
  {
    code: 'OPN_TAX_PROVISIONS',
    accountCode: 'OPN',
    labelAr: 'مخصصات رسوم التسجيل والإشهار — OPN',
    labelFr: 'Provisions droits enregistrement & publicité — OPN',
    normalSide: 'credit',
  },
  {
    code: 'OPN_ART6_ADVANCES',
    accountCode: 'OPN',
    labelAr: 'تسبيقات المادة 6 (مرسوم 08-243) — OPN',
    labelFr: 'Provisions Art. 6 (Décret 08-243) — OPN',
    normalSide: 'credit',
  },
  {
    code: 'OPN_FEES_EARNED',
    accountCode: 'OPN',
    labelAr: 'أتعاب الموثق المكتسبة — OPN',
    labelFr: 'Honoraires acquis — OPN',
    normalSide: 'credit',
  },
  {
    code: 'OPN_TVA_COLLECTED',
    accountCode: 'OPN',
    labelAr: 'الرسم على القيمة المضافة المحصّل (G50) — OPN',
    labelFr: 'TVA collectée (G50) — OPN',
    normalSide: 'credit',
  },
  {
    code: 'OPN_OFFICE_EXPENSES',
    accountCode: 'OPN',
    labelAr: 'مصاريف وتكاليف المكتب — OPN',
    labelFr: 'Charges et frais de l’étude — OPN',
    normalSide: 'debit',
  },
];

export function validateTreasuryAccountInput(acc: TreasuryAccountRecord): void {
  if (acc.code !== 'SDC' && acc.code !== 'OPN') {
    throw new DomainComplianceError(
      'ERR_INVALID_ACCOUNT_CODE',
      null,
      null,
      { code: acc.code },
      'الرمز المعتمد يجب أن يكون SDC أو OPN فقط كما ورد في شهادة الفتح.'
    );
  }
  if (!acc.accountNumber.trim() || !acc.certificateTitle.trim() || !acc.certificateRef.trim() ||
      !acc.authorizedSignatory.trim() || !isCalendarDate(acc.openedAt)) {
    throw new DomainComplianceError(
      'ERR_INCOMPLETE_CERTIFICATE',
      acc.code,
      null,
      { acc },
      'بيانات شهادة فتح الحساب (الرقم، العنوان، المرجع، الموقّع وتاريخ صحيح) إلزامية.'
    );
  }
}

export function assertDualAccountsAndBooksReady(
  accounts: TreasuryAccountRecord[],
  chequeBookAccounts: AccountCode[]
): void {
  const hasSdcAcc = accounts.some((a) => a.code === 'SDC');
  const hasOpnAcc = accounts.some((a) => a.code === 'OPN');
  if (!hasSdcAcc || !hasOpnAcc) {
    throw new DomainComplianceError(
      'ERR_BOTH_ACCOUNTS_MUST_BE_OPENED',
      null,
      null,
      { hasSdcAcc, hasOpnAcc },
      'لا يمكن بدء القيود قبل تسجيل شهادتي فتح الحسابين SDC و OPN لدى خزينة الولاية.'
    );
  }
  const hasSdcBook = chequeBookAccounts.includes('SDC');
  const hasOpnBook = chequeBookAccounts.includes('OPN');
  if (!hasSdcBook || !hasOpnBook) {
    throw new DomainComplianceError(
      'ERR_BOTH_CHEQUE_BOOKS_REQUIRED',
      null,
      null,
      { hasSdcBook, hasOpnBook },
      'يجب تسجيل أول دفتر صكوك لكل من حساب SDC وحساب OPN قبل أي عملية مالية.'
    );
  }
}

export function assertDistinctAccountNumbers(sdcNumber: string, opnNumber: string): void {
  if (sdcNumber.trim() === opnNumber.trim()) {
    throw new DomainComplianceError(
      'ERR_DUPLICATE_TREASURY_ACCOUNT_NUMBER',
      null,
      null,
      { sdcNumber, opnNumber },
      'لا يجوز أن يحمل حسابا SDC و OPN رقم الحساب نفسه لدى الخزينة.'
    );
  }
}
