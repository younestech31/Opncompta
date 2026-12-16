import { AccountCode } from '../../domain/errors';
import { InstrumentKind, OpnIntakeTarget, OpnOutgoingRole } from '../../domain/instruments';
import { ReceiptStatus } from '../../domain/receipt';
import { SdcDepositKind, SdcExemptionBasis } from '../../domain/sdcSettlement';
import { TaxProfile } from '../../domain/tariffs';
import { ACCOUNT_TAB_IDS, AccountTabId, isAccountTabAllowedForAccount, SHARED_TAB_IDS, SharedTabId } from '../types';

export const LEDGER_WORKSPACE_STORAGE_KEY = 'opncompta.ui.ledger_workspace.v1';

export type SdcIncomingKind = InstrumentKind;

export interface SdcReceiptDraft {
  kind: SdcIncomingKind;
  sdcDepositKind: string;
  dossierId: string;
  partyId: string;
  beneficiaryPartyId: string;
  promoterPartyId: string;
  promoterProjectId: string;
  instrumentNumber: string;
  externalRef: string;
  amountDzd: string;
  issueDate: string;
  isMixed: boolean;
  overrideReason: string;
  contractSignedAt: string;
  taxRequestFiledAt: string;
  taxRequestReceiptRef: string;
  subscribedAt: string;
  slipNumber: string;
  selectedForSlip: number[];
}

export interface OpnReceiptDraft {
  kind: InstrumentKind;
  opnTarget: OpnIntakeTarget;
  dossierId: string;
  partyId: string;
  instrumentNumber: string;
  externalRef: string;
  amountDzd: string;
  issueDate: string;
  isMixed: boolean;
  overrideReason: string;
  slipNumber: string;
  selectedForSlip: number[];
  recNumber: string;
  recStatus: ReceiptStatus;
  recDossierId: string;
  recPartyId: string;
  recActType: string;
  recTaxProfile: TaxProfile;
  recPrixDzd: string;
  recDisbDzd: string;
  recPaidCash: boolean;
  recIsArt6: boolean;
  refundDossierId: string;
  refundPaymentMethod: 'cheque' | 'transfer';
  refundBookId: string;
  refundExternalRef: string;
  refundPayee: string;
  refundAmountDzd: string;
  refundDocRef: string;
}

export interface SdcInstrumentsDraft {
  selectedDepositId: number | null;
  taxOfficeName: string;
  taxDocRef: string;
  taxIssuedDate: string;
  hasDebt: boolean;
  debtDzd: string;
  filingDate: string;
  filingRef: string;
  contractSignedAt: string;
  exemptionBasis: SdcExemptionBasis;
  exemptionDocRef: string;
  exemptionDocDate: string;
  companyRcRef: string;
  companyRcDate: string;
  subscribedAt: string;
  paymentMethod: 'cheque' | 'transfer';
  settleBookId: string;
  transferRef: string;
}

export interface OpnInstrumentsDraft {
  opnPaymentMethod: 'cheque' | 'transfer';
  opnBookId: string;
  opnExternalRef: string;
  opnRole: OpnOutgoingRole;
  opnDossierId: string;
  opnPayee: string;
  opnAmountDzd: string;
  opnDocRef: string;
}

export interface AccountStatementDraft {
  periodMonth: string;
  openingDzd: string;
  closingDzd: string;
  selectedLineId: number | null;
  selectedInstrumentId: number | null;
}

export interface SdcStatementDraft extends AccountStatementDraft {
  attrUnallocId: number | null;
  attrDossierId: string;
  attrPartyId: string;
  attrBeneficiaryPartyId: string;
  attrPromoterPartyId: string;
  attrPromoterProjectId: string;
  attrKind: SdcDepositKind;
}

export interface SdcPromotersDraft {
  subView: 'directory' | 'review' | 'payout';
  selectedPromoterPartyId: string;
  selectedProjectId: string;
  filterPeriodMonth: string;
  filterLayer: string;
  selectedDepositIds: number[];
  activeBatchId: number | null;
  paymentMethod: 'cheque' | 'transfer';
  sdcBookId: string;
  externalRef: string;
  issueDate: string;
  notes: string;
}

export interface AccountJournalDraft {
  reverseReason: string;
}

export interface SdcWorkspaceDrafts {
  receipts: SdcReceiptDraft;
  instruments: SdcInstrumentsDraft;
  promoters: SdcPromotersDraft;
  statements: SdcStatementDraft;
  journal: AccountJournalDraft;
}

export interface OpnWorkspaceDrafts {
  receipts: OpnReceiptDraft;
  instruments: OpnInstrumentsDraft;
  statements: AccountStatementDraft;
  journal: AccountJournalDraft;
}

export interface LedgerWorkspaceState {
  /** Active account workspace, or null when viewing the read-only lobby or a shared page. */
  activeAccount: AccountCode | null;
  /** Most recently active account workspace, used by Ctrl+\ toggle and quick re-entry. */
  lastAccount: AccountCode;
  /** Last shared/lobby tab selected when activeAccount is null. */
  sharedTab: SharedTabId;
  /** Separate navigation tab memory per account workspace. */
  tabByAccount: Record<AccountCode, AccountTabId>;
  /** Strictly isolated per-account unsubmitted form drafts (never shared across accounts). */
  drafts: {
    SDC: SdcWorkspaceDrafts;
    OPN: OpnWorkspaceDrafts;
  };
}

export type LedgerWorkspaceAction =
  | { type: 'ENTER_ACCOUNT'; account: AccountCode; tab?: AccountTabId }
  | { type: 'ENTER_SHARED_TAB'; tab: SharedTabId }
  | { type: 'SELECT_ACCOUNT_TAB'; tab: AccountTabId }
  | { type: 'TOGGLE_LAST_ACCOUNT' }
  | { type: 'UPDATE_SDC_DRAFT'; section: keyof SdcWorkspaceDrafts; patch: Partial<SdcWorkspaceDrafts[keyof SdcWorkspaceDrafts]> }
  | { type: 'UPDATE_OPN_DRAFT'; section: keyof OpnWorkspaceDrafts; patch: Partial<OpnWorkspaceDrafts[keyof OpnWorkspaceDrafts]> };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createInitialLedgerWorkspaceState(todayIso = new Date().toISOString().slice(0, 10)): LedgerWorkspaceState {
  return {
    activeAccount: null,
    lastAccount: 'SDC',
    sharedTab: 'lobby',
    tabByAccount: {
      SDC: 'today',
      OPN: 'today',
    },
    drafts: {
      SDC: {
        receipts: {
          kind: 'bank_cheque',
          sdcDepositKind: 'price_fifth',
          dossierId: '',
          partyId: '',
          beneficiaryPartyId: '',
          promoterPartyId: '',
          promoterProjectId: '',
          instrumentNumber: '',
          externalRef: '',
          amountDzd: '',
          issueDate: todayIso,
          isMixed: false,
          overrideReason: '',
          contractSignedAt: '',
          taxRequestFiledAt: '',
          taxRequestReceiptRef: '',
          subscribedAt: '',
          slipNumber: '',
          selectedForSlip: [],
        },
        instruments: {
          selectedDepositId: null,
          taxOfficeName: '',
          taxDocRef: '',
          taxIssuedDate: '',
          hasDebt: true,
          debtDzd: '',
          filingDate: todayIso,
          filingRef: '',
          contractSignedAt: '',
          exemptionBasis: 'SUBSIDIZED_HOUSING',
          exemptionDocRef: '',
          exemptionDocDate: todayIso,
          companyRcRef: '',
          companyRcDate: todayIso,
          subscribedAt: '',
          paymentMethod: 'cheque',
          settleBookId: '',
          transferRef: '',
        },
        promoters: {
          subView: 'directory',
          selectedPromoterPartyId: '',
          selectedProjectId: '',
          filterPeriodMonth: '',
          filterLayer: 'all',
          selectedDepositIds: [],
          activeBatchId: null,
          paymentMethod: 'cheque',
          sdcBookId: '',
          externalRef: '',
          issueDate: todayIso,
          notes: '',
        },
        statements: {
          periodMonth: '',
          openingDzd: '',
          closingDzd: '',
          selectedLineId: null,
          selectedInstrumentId: null,
          attrUnallocId: null,
          attrDossierId: '',
          attrPartyId: '',
          attrBeneficiaryPartyId: '',
          attrPromoterPartyId: '',
          attrPromoterProjectId: '',
          attrKind: 'contract_deposit',
        },
        journal: {
          reverseReason: '',
        },
      },
      OPN: {
        receipts: {
          kind: 'bank_cheque',
          opnTarget: 'OPN_TAX_PROVISIONS',
          dossierId: '',
          partyId: '',
          instrumentNumber: '',
          externalRef: '',
          amountDzd: '',
          issueDate: todayIso,
          isMixed: false,
          overrideReason: '',
          slipNumber: '',
          selectedForSlip: [],
          recNumber: '',
          recStatus: 'draft',
          recDossierId: '',
          recPartyId: '',
          recActType: 'vente_ancien',
          recTaxProfile: 'ancien',
          recPrixDzd: '',
          recDisbDzd: '0',
          recPaidCash: false,
          recIsArt6: false,
          refundDossierId: '',
          refundPaymentMethod: 'cheque',
          refundBookId: '',
          refundExternalRef: '',
          refundPayee: '',
          refundAmountDzd: '',
          refundDocRef: '',
        },
        instruments: {
          opnPaymentMethod: 'cheque',
          opnBookId: '',
          opnExternalRef: '',
          opnRole: 'REGISTRATION_TAX',
          opnDossierId: '',
          opnPayee: '',
          opnAmountDzd: '',
          opnDocRef: '',
        },
        statements: {
          periodMonth: '',
          openingDzd: '',
          closingDzd: '',
          selectedLineId: null,
          selectedInstrumentId: null,
        },
        journal: {
          reverseReason: '',
        },
      },
    },
  };
}

export function reduceLedgerWorkspaceState(
  state: LedgerWorkspaceState,
  action: LedgerWorkspaceAction
): LedgerWorkspaceState {
  switch (action.type) {
    case 'ENTER_ACCOUNT': {
      const requestedTab = action.tab ?? state.tabByAccount[action.account];
      const nextTab = isAccountTabAllowedForAccount(action.account, requestedTab) ? requestedTab : 'today';
      return {
        ...state,
        activeAccount: action.account,
        lastAccount: action.account,
        tabByAccount: {
          ...state.tabByAccount,
          [action.account]: nextTab,
        },
      };
    }
    case 'ENTER_SHARED_TAB': {
      return {
        ...state,
        activeAccount: null,
        sharedTab: action.tab,
      };
    }
    case 'SELECT_ACCOUNT_TAB': {
      const targetAccount = state.activeAccount ?? state.lastAccount;
      const nextTab = isAccountTabAllowedForAccount(targetAccount, action.tab) ? action.tab : 'today';
      return {
        ...state,
        activeAccount: targetAccount,
        lastAccount: targetAccount,
        tabByAccount: {
          ...state.tabByAccount,
          [targetAccount]: nextTab,
        },
      };
    }
    case 'TOGGLE_LAST_ACCOUNT': {
      const nextAccount: AccountCode =
        state.activeAccount === null
          ? state.lastAccount
          : state.activeAccount === 'SDC'
          ? 'OPN'
          : 'SDC';
      return {
        ...state,
        activeAccount: nextAccount,
        lastAccount: nextAccount,
      };
    }
    case 'UPDATE_SDC_DRAFT': {
      return {
        ...state,
        drafts: {
          ...state.drafts,
          SDC: {
            ...state.drafts.SDC,
            [action.section]: {
              ...state.drafts.SDC[action.section],
              ...action.patch,
            },
          },
        },
      };
    }
    case 'UPDATE_OPN_DRAFT': {
      return {
        ...state,
        drafts: {
          ...state.drafts,
          OPN: {
            ...state.drafts.OPN,
            [action.section]: {
              ...state.drafts.OPN[action.section],
              ...action.patch,
            },
          },
        },
      };
    }
  }
}

export function getActiveNavTab(state: LedgerWorkspaceState): AccountTabId | SharedTabId {
  return state.activeAccount ? state.tabByAccount[state.activeAccount] : state.sharedTab;
}

export function getWorkspaceAnnouncement(state: LedgerWorkspaceState): string {
  if (state.activeAccount === 'SDC') return 'انتقلت إلى حساب ودائع الزبائن';
  if (state.activeAccount === 'OPN') return 'انتقلت إلى حساب المكتب';
  if (state.sharedTab === 'lobby') return 'انتقلت إلى ردهة المكتب للقراءة فقط';
  return 'انتقلت إلى القسم المشترك خارج حسابي الخزينة';
}

function isAccountCode(value: unknown): value is AccountCode {
  return value === 'SDC' || value === 'OPN';
}

function isAccountTab(value: unknown): value is AccountTabId {
  return typeof value === 'string' && (ACCOUNT_TAB_IDS as readonly string[]).includes(value);
}

function isSharedTab(value: unknown): value is SharedTabId {
  return typeof value === 'string' && (SHARED_TAB_IDS as readonly string[]).includes(value);
}

function mergePlainObject<T extends object>(base: T, raw: unknown): T {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const result = { ...base } as Record<string, unknown>;
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(base)) {
    const val = source[key];
    if (val === undefined) continue;
    const baseVal = result[key];
    if (Array.isArray(baseVal)) {
      if (Array.isArray(val)) result[key] = val.filter((n) => typeof n === 'number');
    } else if (baseVal === null || typeof val === typeof baseVal) {
      result[key] = val;
    }
  }
  return result as T;
}

/**
 * Loads view-only workspace navigation preferences and unsubmitted UI drafts from sessionStorage.
 * Never persists or mutates financial ledger state.
 */
export function loadLedgerWorkspaceFromSession(
  storage: Pick<StorageLike, 'getItem'> | null | undefined,
  todayIso?: string
): LedgerWorkspaceState {
  const base = createInitialLedgerWorkspaceState(todayIso);
  if (!storage) return base;
  try {
    const raw = storage.getItem(LEDGER_WORKSPACE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const activeAccount = isAccountCode(parsed.activeAccount) ? parsed.activeAccount : null;
    const lastAccount = isAccountCode(parsed.lastAccount) ? parsed.lastAccount : base.lastAccount;
    const sharedTab = isSharedTab(parsed.sharedTab) ? parsed.sharedTab : base.sharedTab;
    const rawTabs = (parsed.tabByAccount && typeof parsed.tabByAccount === 'object' ? parsed.tabByAccount : {}) as Record<string, unknown>;
    const tabByAccount: Record<AccountCode, AccountTabId> = {
      SDC: isAccountTab(rawTabs.SDC) ? rawTabs.SDC : base.tabByAccount.SDC,
      OPN:
        isAccountTab(rawTabs.OPN) && isAccountTabAllowedForAccount('OPN', rawTabs.OPN)
          ? rawTabs.OPN
          : base.tabByAccount.OPN,
    };

    const rawDrafts = (parsed.drafts && typeof parsed.drafts === 'object' ? parsed.drafts : {}) as Record<string, unknown>;
    const rawSdc = (rawDrafts.SDC && typeof rawDrafts.SDC === 'object' ? rawDrafts.SDC : {}) as Record<string, unknown>;
    const rawOpn = (rawDrafts.OPN && typeof rawDrafts.OPN === 'object' ? rawDrafts.OPN : {}) as Record<string, unknown>;

    return {
      activeAccount,
      lastAccount,
      sharedTab,
      tabByAccount,
      drafts: {
        SDC: {
          receipts: mergePlainObject(base.drafts.SDC.receipts, rawSdc.receipts),
          instruments: mergePlainObject(base.drafts.SDC.instruments, rawSdc.instruments),
          promoters: mergePlainObject(base.drafts.SDC.promoters, rawSdc.promoters),
          statements: mergePlainObject(base.drafts.SDC.statements, rawSdc.statements),
          journal: mergePlainObject(base.drafts.SDC.journal, rawSdc.journal),
        },
        OPN: {
          receipts: mergePlainObject(base.drafts.OPN.receipts, rawOpn.receipts),
          instruments: mergePlainObject(base.drafts.OPN.instruments, rawOpn.instruments),
          statements: mergePlainObject(base.drafts.OPN.statements, rawOpn.statements),
          journal: mergePlainObject(base.drafts.OPN.journal, rawOpn.journal),
        },
      },
    };
  } catch {
    return base;
  }
}

export function saveLedgerWorkspaceToSession(
  storage: Pick<StorageLike, 'setItem'> | null | undefined,
  state: LedgerWorkspaceState
): void {
  if (!storage) return;
  try {
    storage.setItem(LEDGER_WORKSPACE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private-browsing errors for UI-only view preferences.
  }
}
