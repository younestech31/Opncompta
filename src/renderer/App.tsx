import React, { useCallback, useEffect, useReducer, useState } from 'react';
import { initializeNotaryClient, NotaryClientContext } from './api/notaryClient';
import { LayoutRtl } from './components/LayoutRtl';
import { AccountCode, DomainComplianceError } from '../domain/errors';
import { AccountTabId, AppFeedback, SharedTabId } from './types';
import { TodayDashboard } from './pages/TodayDashboard';
import { OfficeSetupPage } from './pages/OfficeSetupPage';
import { DossiersPage } from './pages/DossiersPage';
import { ReceiptsDepositPage } from './pages/ReceiptsDepositPage';
import { InstrumentsPage } from './pages/InstrumentsPage';
import { StatementsPage } from './pages/StatementsPage';
import { TariffsPage } from './pages/TariffsPage';
import { AuditJournalPage } from './pages/AuditJournalPage';
import { DisabledModulesPage } from './pages/DisabledModulesPage';
import { PromotersPage } from './pages/PromotersPage';
import {
  getActiveNavTab,
  getWorkspaceAnnouncement,
  loadLedgerWorkspaceFromSession,
  OpnWorkspaceDrafts,
  reduceLedgerWorkspaceState,
  saveLedgerWorkspaceToSession,
  SdcWorkspaceDrafts,
} from './workspace/ledgerWorkspace';
import { useLedgerHotkeys } from './workspace/useLedgerHotkeys';

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function App() {
  const [ctx, setCtx] = useState<NotaryClientContext | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [workspace, dispatchWorkspace] = useReducer(
    reduceLedgerWorkspaceState,
    undefined,
    () => loadLedgerWorkspaceFromSession(typeof window !== 'undefined' ? window.sessionStorage : null, getLocalTodayIso())
  );
  const [operatorName, setOperatorName] = useState('الموثق');
  const [feedback, setFeedback] = useState<AppFeedback | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  const boot = useCallback(async () => {
    try {
      setInitError(null);
      const client = await initializeNotaryClient();
      setCtx(client);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    saveLedgerWorkspaceToSession(window.sessionStorage, workspace);
  }, [workspace]);

  useEffect(() => {
    const onFailure = (event: Event) => setPersistenceError(String((event as CustomEvent).detail));
    window.addEventListener('notary-persistence-error', onFailure);
    return () => window.removeEventListener('notary-persistence-error', onFailure);
  }, []);

  const handleSelectAccount = useCallback((account: AccountCode, tab?: AccountTabId) => {
    dispatchWorkspace({ type: 'ENTER_ACCOUNT', account, tab });
  }, []);

  const handleSelectAccountTab = useCallback((tab: AccountTabId) => {
    dispatchWorkspace({ type: 'SELECT_ACCOUNT_TAB', tab });
  }, []);

  const handleSelectSharedTab = useCallback((tab: SharedTabId) => {
    dispatchWorkspace({ type: 'ENTER_SHARED_TAB', tab });
  }, []);

  const handleToggleLastAccount = useCallback(() => {
    dispatchWorkspace({ type: 'TOGGLE_LAST_ACCOUNT' });
  }, []);

  const handleSelectLobby = useCallback(() => {
    dispatchWorkspace({ type: 'ENTER_SHARED_TAB', tab: 'lobby' });
  }, []);

  useLedgerHotkeys({
    onSelectAccount: handleSelectAccount,
    onSelectLobby: handleSelectLobby,
    onToggleLastAccount: handleToggleLastAccount,
  });

  const handleSuccess = useCallback((message: string) => {
    setFeedback({ type: 'success', message });
  }, []);

  const handleError = useCallback(
    (err: unknown) => {
      refresh();
      if (err instanceof DomainComplianceError) {
        setFeedback({ type: 'error', ruleCode: err.ruleCode, message: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'error', message });
    },
    [refresh]
  );

  const updateSdcDraft = useCallback(
    <K extends keyof SdcWorkspaceDrafts>(section: K, patch: Partial<SdcWorkspaceDrafts[K]>) => {
      dispatchWorkspace({ type: 'UPDATE_SDC_DRAFT', section, patch });
    },
    []
  );

  const updateOpnDraft = useCallback(
    <K extends keyof OpnWorkspaceDrafts>(section: K, patch: Partial<OpnWorkspaceDrafts[K]>) => {
      dispatchWorkspace({ type: 'UPDATE_OPN_DRAFT', section, patch });
    },
    []
  );

  if (initError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="bg-white border border-red-300 rounded-xl max-w-lg w-full p-6 space-y-3 text-sm">
          <div className="font-bold text-red-800">تعذر تشغيل قاعدة البيانات المحلية (SQLite WASM)</div>
          <div className="text-slate-700 font-mono-num text-xs">{initError}</div>
        </div>
      </div>
    );
  }

  if (!ctx) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-700" dir="rtl">
        جاري تهيئة خزينة الموثق (SQLite + القيود والقواعد القانونية)...
      </div>
    );
  }

  const { service, adapter } = ctx;
  const office = service.getOfficeConfig();
  const accounts = service.getTreasuryAccounts();
  const sdcAccNo = accounts.find((a) => a.code === 'SDC')?.accountNumber ?? '';
  const opnAccNo = accounts.find((a) => a.code === 'OPN')?.accountNumber ?? '';
  const todayIso = getLocalTodayIso();
  const dashboard = service.getTodayDashboard(todayIso);
  const tariff = service.getTariffVersion();
  const configTodoCount =
    (tariff.tvaIsConfigTodo ? 1 : 0) +
    (tariff.cashCeilingIsConfigTodo ? 1 : 0) +
    (tariff.registrationDeadlineIsConfigTodo ? 1 : 0) +
    (tariff.publicityAlertIsConfigTodo ? 1 : 0) +
    (tariff.dormantDepositIsConfigTodo ? 1 : 0) +
    (tariff.fgcmpiAlertIsConfigTodo ? 1 : 0) +
    tariff.taxRules.filter((r) => r.isConfigTodo).length +
    tariff.fixedActs.filter((f) => f.isConfigTodo).length +
    tariff.brackets.filter((b) => b.isConfigTodo).length;

  const activeAccount = workspace.activeAccount;
  const activeTab = getActiveNavTab(workspace);

  return (
    <>
      <div role="status" dir="rtl" className="no-print bg-amber-100 text-amber-950 px-4 py-2 text-xs sm:text-sm text-center font-bold">
        نسخة معاينة غير صالحة للإنتاج أو للعمليات والوثائق المالية الرسمية.
      </div>
      {persistenceError && (
        <div role="alert" dir="rtl" className="no-print bg-red-800 text-white px-4 py-3 text-xs sm:text-sm font-bold">
          فشل الحفظ المحلي؛ العمليات اللاحقة غير مضمونة. لا تغلق الصفحة. في المتصفح فقط، صدّر بيانات المعاينة المشفرة فوراً؛ تصدير Electron متوقف. {persistenceError}
        </div>
      )}
      <LayoutRtl
        activeAccount={activeAccount}
        lastAccount={workspace.lastAccount}
        activeTab={activeTab}
        onSelectAccount={handleSelectAccount}
        onSelectAccountTab={handleSelectAccountTab}
        onSelectSharedTab={handleSelectSharedTab}
        sdcAccountNumber={sdcAccNo}
        opnAccountNumber={opnAccNo}
        sdcIsDeficit={dashboard.sdcReconciliation.isDeficit}
        opnIsDeficit={dashboard.opnReconciliation.isDeficit}
        announcement={getWorkspaceAnnouncement(workspace)}
        notaryName={office?.notaryName ?? 'مكتب موثق — حساب غير مهيأ'}
        wilayaTreasury={office?.wilayaTreasury ?? 'خزينة الولاية'}
        operatorName={operatorName}
        onChangeOperatorName={setOperatorName}
        configTodoCount={configTodoCount}
        blockedAttemptsCount={dashboard.recentBlockedAttemptsCount}
        feedback={feedback}
        onDismissFeedback={() => setFeedback(null)}
      >
        {/* Account-Scoped Workspaces (SDC or OPN) */}
        {activeAccount !== null && activeTab === 'today' && (
          <TodayDashboard
            scope={activeAccount}
            data={dashboard}
            sdcAccountNumber={sdcAccNo}
            opnAccountNumber={opnAccNo}
            onEnterAccount={handleSelectAccount}
            onNavigateAccountTab={handleSelectAccountTab}
            onNavigateSharedTab={handleSelectSharedTab}
          />
        )}
        {activeAccount !== null && activeTab === 'receipts' && (
          <ReceiptsDepositPage
            service={service}
            accountCode={activeAccount}
            operatorName={operatorName}
            sdcDraft={workspace.drafts.SDC.receipts}
            onUpdateSdcDraft={(patch) => updateSdcDraft('receipts', patch)}
            opnDraft={workspace.drafts.OPN.receipts}
            onUpdateOpnDraft={(patch) => updateOpnDraft('receipts', patch)}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount !== null && activeTab === 'instruments' && (
          <InstrumentsPage
            service={service}
            accountCode={activeAccount}
            operatorName={operatorName}
            sdcDraft={workspace.drafts.SDC.instruments}
            onUpdateSdcDraft={(patch) => updateSdcDraft('instruments', patch)}
            opnDraft={workspace.drafts.OPN.instruments}
            onUpdateOpnDraft={(patch) => updateOpnDraft('instruments', patch)}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount !== null && activeTab === 'statements' && (
          <StatementsPage
            service={service}
            accountCode={activeAccount}
            operatorName={operatorName}
            draft={activeAccount === 'SDC' ? workspace.drafts.SDC.statements : workspace.drafts.OPN.statements}
            onUpdateDraft={(patch) =>
              activeAccount === 'SDC'
                ? updateSdcDraft('statements', patch)
                : updateOpnDraft('statements', patch)
            }
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount === 'SDC' && activeTab === 'promoters' && (
          <PromotersPage
            service={service}
            operatorName={operatorName}
            draft={workspace.drafts.SDC.promoters}
            onUpdateDraft={(patch) => updateSdcDraft('promoters', patch)}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount !== null && activeTab === 'journal' && (
          <AuditJournalPage
            service={service}
            accountCode={activeAccount}
            operatorName={operatorName}
            draft={activeAccount === 'SDC' ? workspace.drafts.SDC.journal : workspace.drafts.OPN.journal}
            onUpdateDraft={(patch) =>
              activeAccount === 'SDC' ? updateSdcDraft('journal', patch) : updateOpnDraft('journal', patch)
            }
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}

        {/* Read-Only Lobby & Shared Neutral Pages (Outside Account Colors) */}
        {activeAccount === null && activeTab === 'lobby' && (
          <TodayDashboard
            scope="LOBBY"
            data={dashboard}
            sdcAccountNumber={sdcAccNo}
            opnAccountNumber={opnAccNo}
            onEnterAccount={handleSelectAccount}
            onNavigateAccountTab={handleSelectAccountTab}
            onNavigateSharedTab={handleSelectSharedTab}
          />
        )}
        {activeAccount === null && activeTab === 'dossiers' && (
          <DossiersPage
            service={service}
            operatorName={operatorName}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount === null && activeTab === 'tariffs' && (
          <TariffsPage
            service={service}
            operatorName={operatorName}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount === null && activeTab === 'setup' && (
          <OfficeSetupPage
            service={service}
            adapter={adapter}
            operatorName={operatorName}
            onRefresh={refresh}
            onSuccess={handleSuccess}
            onError={handleError}
          />
        )}
        {activeAccount === null && activeTab === 'stubs' && (
          <DisabledModulesPage
            service={service}
            operatorName={operatorName}
            onRefresh={refresh}
            onError={handleError}
          />
        )}
      </LayoutRtl>
    </>
  );
}
