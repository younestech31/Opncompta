import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BetterSqliteAdapter } from '../../../db/adapters/betterSqliteAdapter';
import { NotaryService } from '../../../db/repositories/notaryService';
import { seedDemoOfficeDataIfEmpty } from '../../../db/seed/demoOfficeSeed';
import { DomainComplianceError } from '../../../domain/errors';
import {
  AuditJournalPage,
  assertReversalTargetMatchesWorkspace,
} from '../../pages/AuditJournalPage';
import { LayoutRtl } from '../../components/LayoutRtl';
import { InstrumentsPage } from '../../pages/InstrumentsPage';
import { PromotersPage } from '../../pages/PromotersPage';
import { ReceiptsDepositPage } from '../../pages/ReceiptsDepositPage';
import { StatementsPage } from '../../pages/StatementsPage';
import { TodayDashboard } from '../../pages/TodayDashboard';
import {
  createInitialLedgerWorkspaceState,
  getActiveNavTab,
  getWorkspaceAnnouncement,
  loadLedgerWorkspaceFromSession,
  reduceLedgerWorkspaceState,
  saveLedgerWorkspaceToSession,
} from '../ledgerWorkspace';
import { isEditableEventTarget, resolveLedgerHotkeyAction } from '../useLedgerHotkeys';

function createMemoryStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function createBootedService(): { adapter: BetterSqliteAdapter; service: NotaryService } {
  const adapter = new BetterSqliteAdapter({ filePath: ':memory:' });
  adapter.initSchema();
  seedDemoOfficeDataIfEmpty(adapter);
  return { adapter, service: new NotaryService(adapter) };
}

describe('LedgerWorkspace isolation, hotkeys, and view persistence', () => {
  it('remembers separate navigation tabs and isolated drafts per workspace without triggering mutations', () => {
    let state = createInitialLedgerWorkspaceState('2026-12-16');
    expect(state.activeAccount).toBeNull();
    expect(getActiveNavTab(state)).toBe('lobby');
    expect(getWorkspaceAnnouncement(state)).toBe('انتقلت إلى ردهة المكتب للقراءة فقط');

    // Enter SDC and navigate to statements, fill a receipt draft
    state = reduceLedgerWorkspaceState(state, { type: 'ENTER_ACCOUNT', account: 'SDC' });
    expect(getWorkspaceAnnouncement(state)).toBe('انتقلت إلى حساب ودائع الزبائن');
    state = reduceLedgerWorkspaceState(state, { type: 'SELECT_ACCOUNT_TAB', tab: 'statements' });
    state = reduceLedgerWorkspaceState(state, {
      type: 'UPDATE_SDC_DRAFT',
      section: 'receipts',
      patch: { instrumentNumber: 'BNA-SDC-777', amountDzd: '500000' },
    });

    // Switch to OPN, navigate to receipts, fill an OPN draft
    state = reduceLedgerWorkspaceState(state, { type: 'ENTER_ACCOUNT', account: 'OPN' });
    expect(getWorkspaceAnnouncement(state)).toBe('انتقلت إلى حساب المكتب');
    expect(getActiveNavTab(state)).toBe('today');
    state = reduceLedgerWorkspaceState(state, { type: 'SELECT_ACCOUNT_TAB', tab: 'receipts' });
    state = reduceLedgerWorkspaceState(state, {
      type: 'UPDATE_OPN_DRAFT',
      section: 'receipts',
      patch: { instrumentNumber: 'OPN-REC-888', recNumber: 'REC-09' },
    });

    // Toggle back to SDC via Ctrl+\ action -> returns to SDC 'statements', drafts stay strictly separated
    state = reduceLedgerWorkspaceState(state, { type: 'TOGGLE_LAST_ACCOUNT' });
    expect(state.activeAccount).toBe('SDC');
    expect(getActiveNavTab(state)).toBe('statements');
    expect(state.drafts.SDC.receipts.instrumentNumber).toBe('BNA-SDC-777');
    expect(state.drafts.OPN.receipts.instrumentNumber).toBe('OPN-REC-888');
  });

  it('restores last workspace, per-account tabs, and drafts across simulated page reload via sessionStorage', () => {
    const storage = createMemoryStorage();
    let state = createInitialLedgerWorkspaceState('2026-12-16');
    state = reduceLedgerWorkspaceState(state, { type: 'ENTER_ACCOUNT', account: 'OPN', tab: 'instruments' });
    state = reduceLedgerWorkspaceState(state, {
      type: 'UPDATE_OPN_DRAFT',
      section: 'instruments',
      patch: { opnPayee: 'قباضة التسجيل', opnAmountDzd: '125000' },
    });
    saveLedgerWorkspaceToSession(storage, state);

    const restored = loadLedgerWorkspaceFromSession(storage, '2026-12-16');
    expect(restored.activeAccount).toBe('OPN');
    expect(getActiveNavTab(restored)).toBe('instruments');
    expect(restored.drafts.OPN.instruments.opnPayee).toBe('قباضة التسجيل');
    expect(restored.drafts.OPN.instruments.opnAmountDzd).toBe('125000');
  });

  it('resolves QWERTY/AZERTY-safe numeric shortcuts and ignores hotkeys inside inputs and dialogs', () => {
    // AZERTY sends '&' as event.key for Digit1 without Shift, so code='Digit1' must match
    expect(
      resolveLedgerHotkeyAction(
        { key: '&', code: 'Digit1', ctrlKey: true, altKey: true },
        { isEditableTarget: false, hasOpenDialog: false }
      )
    ).toEqual({ type: 'ENTER_ACCOUNT', account: 'SDC' });

    expect(
      resolveLedgerHotkeyAction(
        { key: 'é', code: 'Digit2', ctrlKey: true, altKey: true },
        { isEditableTarget: false, hasOpenDialog: false }
      )
    ).toEqual({ type: 'ENTER_ACCOUNT', account: 'OPN' });

    expect(
      resolveLedgerHotkeyAction(
        { key: 'à', code: 'Digit0', ctrlKey: true, altKey: true },
        { isEditableTarget: false, hasOpenDialog: false }
      )
    ).toEqual({ type: 'ENTER_LOBBY' });

    expect(
      resolveLedgerHotkeyAction(
        { key: '\\', code: 'Backslash', ctrlKey: true, altKey: false },
        { isEditableTarget: false, hasOpenDialog: false }
      )
    ).toEqual({ type: 'TOGGLE_LAST_ACCOUNT' });

    // Ignored inside <input>, <textarea>, <select>, contenteditable, or modal dialog
    expect(
      resolveLedgerHotkeyAction(
        { key: '2', code: 'Digit2', ctrlKey: true, altKey: true },
        { isEditableTarget: true, hasOpenDialog: false }
      )
    ).toBeNull();
    expect(
      resolveLedgerHotkeyAction(
        { key: '2', code: 'Digit2', ctrlKey: true, altKey: true },
        { isEditableTarget: false, hasOpenDialog: true }
      )
    ).toBeNull();
    expect(isEditableEventTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON' })).toBe(false);
  });

  it('renders strictly isolated SDC and OPN branches with no cross-account switchers and preserves FEE_BRIDGE ban', () => {
    const { adapter, service } = createBootedService();
    try {
      const state = createInitialLedgerWorkspaceState('2026-12-16');
      const noop = vi.fn();
      const dash = service.getTodayDashboard('2026-12-16');

      // 1. SDC Receipts renders NO select-account-OPN and NO OPN receipt/refund forms
      const sdcReceiptsHtml = renderToStaticMarkup(
        React.createElement(ReceiptsDepositPage, {
          service,
          accountCode: 'SDC',
          operatorName: 'الموثق',
          sdcDraft: state.drafts.SDC.receipts,
          onUpdateSdcDraft: noop,
          opnDraft: state.drafts.OPN.receipts,
          onUpdateOpnDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(sdcReceiptsHtml).toContain('workspace-receipts-SDC');
      expect(sdcReceiptsHtml).not.toContain('select-account-OPN');
      expect(sdcReceiptsHtml).not.toContain('OPN_PROVISION_REFUND');
      expect(sdcReceiptsHtml).not.toContain('submit-create-receipt');

      // 2. OPN Receipts renders NO select-account-SDC and NO SDC deposit form
      const opnReceiptsHtml = renderToStaticMarkup(
        React.createElement(ReceiptsDepositPage, {
          service,
          accountCode: 'OPN',
          operatorName: 'الموثق',
          sdcDraft: state.drafts.SDC.receipts,
          onUpdateSdcDraft: noop,
          opnDraft: state.drafts.OPN.receipts,
          onUpdateOpnDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(opnReceiptsHtml).toContain('workspace-receipts-OPN');
      expect(opnReceiptsHtml).not.toContain('select-account-SDC');
      expect(opnReceiptsHtml).not.toContain('contract_deposit');

      // 3. InstrumentsPage renders only SDC settlement in SDC, only OPN outgoing in OPN
      const sdcInstrumentsHtml = renderToStaticMarkup(
        React.createElement(InstrumentsPage, {
          service,
          accountCode: 'SDC',
          operatorName: 'الموثق',
          sdcDraft: state.drafts.SDC.instruments,
          onUpdateSdcDraft: noop,
          opnDraft: state.drafts.OPN.instruments,
          onUpdateOpnDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(sdcInstrumentsHtml).toContain('workspace-instruments-SDC');
      expect(sdcInstrumentsHtml).not.toContain('REGISTRATION_TAX');

      const opnInstrumentsHtml = renderToStaticMarkup(
        React.createElement(InstrumentsPage, {
          service,
          accountCode: 'OPN',
          operatorName: 'الموثق',
          sdcDraft: state.drafts.SDC.instruments,
          onUpdateSdcDraft: noop,
          opnDraft: state.drafts.OPN.instruments,
          onUpdateOpnDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(opnInstrumentsHtml).toContain('workspace-instruments-OPN');
      expect(opnInstrumentsHtml).not.toContain('execute-sdc-settlement-btn');

      // 4. StatementsPage has no local toggle and hides SDC unallocated credits inside OPN
      const opnStatementsHtml = renderToStaticMarkup(
        React.createElement(StatementsPage, {
          service,
          accountCode: 'OPN',
          operatorName: 'الموثق',
          draft: state.drafts.OPN.statements,
          onUpdateDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(opnStatementsHtml).toContain('workspace-statements-OPN');
      expect(opnStatementsHtml).not.toContain('كشف حساب SDC');

      // 5. AuditJournalPage has NO 'ALL' filter and enforces workspace-matching reversal
      const sdcJournalHtml = renderToStaticMarkup(
        React.createElement(AuditJournalPage, {
          service,
          accountCode: 'SDC',
          operatorName: 'الموثق',
          draft: state.drafts.SDC.journal,
          onUpdateDraft: noop,
          onRefresh: noop,
          onSuccess: noop,
          onError: noop,
        })
      );
      expect(sdcJournalHtml).toContain('workspace-journal-SDC');
      expect(sdcJournalHtml).not.toContain('الكل (SDC + OPN)');
      expect(() => assertReversalTargetMatchesWorkspace('OPN', 'SDC')).toThrowError(DomainComplianceError);

      // 6. Read-Only Lobby renders both reconciliation cards + no-transfer banner + zero forms
      const lobbyHtml = renderToStaticMarkup(
        React.createElement(TodayDashboard, {
          scope: 'LOBBY',
          data: dash,
          sdcAccountNumber: 'SDC-001',
          opnAccountNumber: 'OPN-001',
          onEnterAccount: noop,
          onNavigateAccountTab: noop,
          onNavigateSharedTab: noop,
        })
      );
      expect(lobbyHtml).toContain('lobby-no-transfer-banner');
      expect(lobbyHtml).toContain('reconciliation-card-SDC');
      expect(lobbyHtml).toContain('reconciliation-card-OPN');
      expect(lobbyHtml).not.toContain('<form');

      // 7. Switching workspaces never calls recording methods, and FEE_BRIDGE remains permanently blocked
      expect(() => service.invokeStub('FEE_BRIDGE', 'الموثق')).toThrowError(DomainComplianceError);

      // 8. Promoters tab ('promoters') is strictly allowed in SDC and excluded from OPN navigation and state
      let opnBlockedState = reduceLedgerWorkspaceState(state, { type: 'ENTER_ACCOUNT', account: 'OPN' });
      opnBlockedState = reduceLedgerWorkspaceState(opnBlockedState, { type: 'SELECT_ACCOUNT_TAB', tab: 'promoters' });
      expect(getActiveNavTab(opnBlockedState)).toBe('today');

      const sdcAllowedState = reduceLedgerWorkspaceState(state, {
        type: 'ENTER_ACCOUNT',
        account: 'SDC',
        tab: 'promoters',
      });
      expect(getActiveNavTab(sdcAllowedState)).toBe('promoters');

      const sdcLayoutHtml = renderToStaticMarkup(
        React.createElement(LayoutRtl, {
          activeAccount: 'SDC',
          lastAccount: 'SDC',
          activeTab: 'promoters',
          onSelectAccount: noop,
          onSelectAccountTab: noop,
          onSelectSharedTab: noop,
          sdcAccountNumber: 'SDC-001',
          opnAccountNumber: 'OPN-001',
          sdcIsDeficit: false,
          opnIsDeficit: false,
          announcement: '',
          notaryName: 'مكتب تجريبي',
          wilayaTreasury: 'الجزائر',
          operatorName: 'الموثق',
          onChangeOperatorName: noop,
          configTodoCount: 0,
          blockedAttemptsCount: 0,
          feedback: null,
          onDismissFeedback: noop,
          children: React.createElement(PromotersPage, {
            service,
            operatorName: 'الموثق',
            draft: state.drafts.SDC.promoters,
            onUpdateDraft: noop,
            onRefresh: noop,
            onSuccess: noop,
            onError: noop,
          }),
        })
      );
      expect(sdcLayoutHtml).toContain('nav-promoters');
      expect(sdcLayoutHtml).toContain('workspace-promoters-SDC');

      const opnLayoutHtml = renderToStaticMarkup(
        React.createElement(LayoutRtl, {
          activeAccount: 'OPN',
          lastAccount: 'OPN',
          activeTab: 'today',
          onSelectAccount: noop,
          onSelectAccountTab: noop,
          onSelectSharedTab: noop,
          sdcAccountNumber: 'SDC-001',
          opnAccountNumber: 'OPN-001',
          sdcIsDeficit: false,
          opnIsDeficit: false,
          announcement: '',
          notaryName: 'مكتب تجريبي',
          wilayaTreasury: 'الجزائر',
          operatorName: 'الموثق',
          onChangeOperatorName: noop,
          configTodoCount: 0,
          blockedAttemptsCount: 0,
          feedback: null,
          onDismissFeedback: noop,
          children: React.createElement('div'),
        })
      );
      expect(opnLayoutHtml).not.toContain('nav-promoters');
    } finally {
      adapter.close();
    }
  });
});
