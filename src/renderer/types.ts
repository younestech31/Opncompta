export type AccountTabId = 'today' | 'receipts' | 'instruments' | 'statements' | 'journal';

export type SharedTabId = 'lobby' | 'dossiers' | 'tariffs' | 'setup' | 'stubs';

export type NavTabId = AccountTabId | SharedTabId;

export type WorkspaceScope = 'LOBBY' | 'SDC' | 'OPN';

export const ACCOUNT_TAB_IDS: readonly AccountTabId[] = [
  'today',
  'receipts',
  'instruments',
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
  recorded: 'مسجل (Enregistré)',
  in_hand: 'في اليد (En main)',
  deposited: 'مودع بقسيمة (Déposé)',
  clearing: 'قيد التحصيل (En cours)',
  cleared: 'محصّل (Encaissé / Débité)',
  rejected: 'مرفوض (Rejeté)',
  cancelled: 'ملغى (Annulé)',
  opposed: 'معارض عليه (En opposition)',
};
