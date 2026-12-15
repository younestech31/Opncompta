import React, { useCallback, useEffect, useState } from 'react';
import { initializeNotaryClient, NotaryClientContext } from './api/notaryClient';
import { LayoutRtl } from './components/LayoutRtl';
import { DomainComplianceError } from '../domain/errors';
import { AppFeedback, NavTabId } from './types';
import { TodayDashboard } from './pages/TodayDashboard';
import { OfficeSetupPage } from './pages/OfficeSetupPage';
import { DossiersPage } from './pages/DossiersPage';
import { ReceiptsDepositPage } from './pages/ReceiptsDepositPage';
import { InstrumentsPage } from './pages/InstrumentsPage';
import { StatementsPage } from './pages/StatementsPage';
import { TariffsPage } from './pages/TariffsPage';
import { AuditJournalPage } from './pages/AuditJournalPage';
import { DisabledModulesPage } from './pages/DisabledModulesPage';

export default function App() {
  const [ctx, setCtx] = useState<NotaryClientContext | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('today');
  const [operatorName, setOperatorName] = useState('الأستاذة سلمى بن عمار (الموثقة)');
  const [feedback, setFeedback] = useState<AppFeedback | null>(null);
  const [, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  const boot = useCallback(async (resetDemo = false) => {
    try {
      setInitError(null);
      const client = await initializeNotaryClient({ resetDemo });
      setCtx(client);
      if (resetDemo) {
        setFeedback({ type: 'success', message: 'تمت إعادة تهيئة قاعدة البيانات التجريبية بنجاح.' });
      }
    } catch (err) {
      setInitError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void boot(false);
  }, [boot]);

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
  const todayIso = '2026-12-15';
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

  return (
    <LayoutRtl
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notaryName={office?.notaryName ?? 'مكتب موثق — حساب غير مهيأ'}
      wilayaTreasury={office?.wilayaTreasury ?? 'خزينة الولاية'}
      operatorName={operatorName}
      onChangeOperatorName={setOperatorName}
      configTodoCount={configTodoCount}
      blockedAttemptsCount={dashboard.recentBlockedAttemptsCount}
      feedback={feedback}
      onDismissFeedback={() => setFeedback(null)}
    >
      {activeTab === 'today' && (
        <TodayDashboard
          data={dashboard}
          sdcAccountNumber={sdcAccNo}
          opnAccountNumber={opnAccNo}
          onNavigate={setActiveTab}
        />
      )}
      {activeTab === 'receipts' && (
        <ReceiptsDepositPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'instruments' && (
        <InstrumentsPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'statements' && (
        <StatementsPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'dossiers' && (
        <DossiersPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'tariffs' && (
        <TariffsPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'journal' && (
        <AuditJournalPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
        />
      )}
      {activeTab === 'setup' && (
        <OfficeSetupPage
          service={service}
          adapter={adapter}
          operatorName={operatorName}
          onRefresh={refresh}
          onSuccess={handleSuccess}
          onError={handleError}
          onResetDemo={() => boot(true)}
        />
      )}
      {activeTab === 'stubs' && (
        <DisabledModulesPage
          service={service}
          operatorName={operatorName}
          onRefresh={refresh}
          onError={handleError}
        />
      )}
    </LayoutRtl>
  );
}
