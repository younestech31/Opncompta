export type AccountTabId = 'today' | 'receipts' | 'instruments' | 'promoters' | 'statements' | 'journal';

export type SharedTabId = 'lobby' | 'dossiers' | 'tariffs' | 'setup' | 'stubs';

export type NavTabId = AccountTabId | SharedTabId;

export type WorkspaceScope = 'LOBBY' | 'SDC' | 'OPN';

export const ACCOUNT_TAB_IDS: readonly AccountTabId[] = [
  'today',
  'receipts',
  'instruments',
  'promoters',
  'statements',
  'journal',
] as const;

export const SHARED_TAB_IDS: readonly SharedTabId[] = [
  'lobby',
  'dossiers',
  'tariffs',
  'setup',
  'stubs',
] as const;

export function isAccountTabId(tab: NavTabId): tab is AccountTabId {
  return (ACCOUNT_TAB_IDS as readonly string[]).includes(tab);
}

export function isAccountTabAllowedForAccount(account: 'SDC' | 'OPN', tab: AccountTabId): boolean {
  if (tab === 'promoters') return account === 'SDC';
  return true;
}

export interface AppFeedback {
  type: 'success' | 'error' | 'warning';
  ruleCode?: string;
  message: string;
}

export const DOSSIER_TYPE_LABELS: Record<string, string> = {
  vente_ancien: 'بيع عقار قديم (Vente immeuble ancien)',
  vente_vehicule: 'بيع مركبة (Vente véhicule)',
  promesse: 'وعد بالبيع (Promesse de vente)',
  vefa: 'بيع على التصاميم (VEFA — 13-431)',
  reservation: 'حجز ترقية عقارية (Réservation)',
  hypotheque: 'رهن رسمي (Hypothèque)',
  mainlevee: 'رفع اليد عن رهن (Mainlevée)',
  societe: 'تأسيس / تعديل شركة (Société)',
  succession: 'فريضة / تركة (Succession)',
  donation: 'هبة (Donation)',
  autre: 'عقد آخر (Autre acte)',
};

export const DOSSIER_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة (Brouillon)',
  funded: 'ممّول (Approvisionné)',
  signed: 'موقّع (Signé)',
  registered: 'مسجّل (Enregistré)',
  published: 'مُشهر (Publié)',
  closed: 'مغلق (Clôturé)',
};

export const INSTRUMENT_STATUS_LABELS: Record<string, string> = {
  recorded: 'مُبلَّغ / مسجّل (Enregistré)',
  in_hand: 'في المكتب (En main)',
  deposited: 'على جدول الإرسال (Déposé)',
  clearing: 'قيد التحصيل / الصرف (En cours)',
  cleared: 'مرصود / محصّل (Encaissé / Débité)',
  rejected: 'مرفوض (Rejeté)',
  cancelled: 'ملغى (Annulé)',
  opposed: 'معارض عليه (En opposition)',
};

export const SDC_DEPOSIT_KIND_LABELS: Record<string, string> = {
  price_fifth: 'خُمس الثمن — م. 256 (1/5e prix)',
  contract_deposit: 'وديعة ثمن / عقد (Dépôt contrat)',
  company_capital: 'رأس مال شركة ش.ذ.م.م — م. 567 ق.ت (Capital SARL)',
  vefa_installment: 'قسط ترقية عقارية — م. 257 (Tranche VEFA)',
  arrhes: 'عربون / تسبيق — صرف معلّق [تأكيد] (Arrhes)',
  loan_deposit: 'وديعة قرض — محبوس بقرار المكتب (Dépôt prêt)',
  sequestre: 'حراسة قضائية (4.7 — محظورة v1)',
};

export const SDC_DEPOSIT_STATUS_LABELS: Record<string, string> = {
  pending_clearance: 'قيد التحصيل بالكشف',
  suspended: 'مرصودة ومعلّقة للتسوية',
  tax_verified: 'محققة جبائياً — جاهزة للصرف',
  disbursed: 'صرف صادر — بانتظار خصم الكشف',
  settled: 'مصفّاة ومثبتة الخصم',
};

export const INSTRUMENT_KIND_LABELS: Record<string, string> = {
  bank_cheque: 'شيك بنكي مسطّر (Chèque de banque)',
  personal_cheque: 'شيك عادي مسطّر (Chèque barré)',
  transfer: 'تحويل بنكي / بريدي (Virement)',
  electronic: 'دفع إلكتروني — TPE / CIB / بريد (Électronique)',
  cash: 'نقداً (Espèces)',
};

export const AMOUNT_LAYER_STYLES: Record<string, string> = {
  in_office: 'bg-slate-100 text-slate-800 border-slate-300',
  in_transit: 'bg-amber-50 text-amber-900 border-amber-300',
  cleared: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  statement_only: 'bg-amber-100 text-amber-950 border-amber-400',
};

