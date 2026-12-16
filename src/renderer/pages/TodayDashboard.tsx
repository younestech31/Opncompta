import React from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Eye, FileWarning, Lock, ShieldCheck } from 'lucide-react';
import { TodayDashboardData } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { formatDzd } from '../../domain/money';
import { AccountTabId, INSTRUMENT_STATUS_LABELS, SharedTabId, WorkspaceScope } from '../types';

interface TodayDashboardProps {
  scope: WorkspaceScope;
  data: TodayDashboardData;
  sdcAccountNumber: string;
  opnAccountNumber: string;
  onEnterAccount: (account: AccountCode, tab?: AccountTabId) => void;
  onNavigateAccountTab: (tab: AccountTabId) => void;
  onNavigateSharedTab: (tab: SharedTabId) => void;
}

export const TodayDashboard: React.FC<TodayDashboardProps> = ({
  scope,
  data,
  sdcAccountNumber,
  opnAccountNumber,
  onEnterAccount,
  onNavigateAccountTab,
  onNavigateSharedTab,
}) => {
  const renderReconciliationCard = (
    title: string,
    subtitle: string,
    accNo: string,
    rec: TodayDashboardData['sdcReconciliation'],
    account: AccountCode,
    showEnterButton: boolean
  ) => {
    const isSdc = account === 'SDC';
    const accentBorder = isSdc ? 'border-teal-300' : 'border-indigo-300';
    const accentText = isSdc ? 'text-teal-900' : 'text-indigo-900';
    const accentSub = isSdc ? 'bg-teal-50/70 border-b border-teal-200' : 'bg-indigo-50/70 border-b border-indigo-200';
    const enterBtnCls = isSdc
      ? 'bg-teal-800 hover:bg-teal-900 text-white'
      : 'bg-indigo-900 hover:bg-indigo-950 text-white';

    return (
      <section
        data-testid={`reconciliation-card-${account}`}
        className={`bg-white border ${accentBorder} rounded-xl overflow-hidden`}
      >
        <div className={`px-4 sm:px-5 py-3.5 ${accentSub} flex flex-wrap items-center justify-between gap-2`}>
          <div className="min-w-0">
            <h3 className={`text-sm font-bold ${accentText}`}>{title}</h3>
            <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
          </div>
          <span className="font-mono-num text-xs font-medium text-slate-700 shrink-0">{accNo || 'غير مهيأ'}</span>
        </div>

        <div className="p-4 sm:p-5 space-y-3 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-slate-500">رصيد آخر كشف خزينة (Solde relevé)</div>
              <div className="font-mono-num text-lg font-bold text-slate-900 mt-0.5">
                {formatDzd(rec.statementBalanceCentimes)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">الرصيد النظري بالمطابقة (Solde théorique)</div>
              <div className="font-mono-num text-lg font-bold text-slate-900 mt-0.5">
                {formatDzd(rec.expectedBalanceCentimes)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 pt-2 border-t border-slate-100 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">وارد قيد التحصيل:</span>
              <span className="font-mono-num text-slate-800">{formatDzd(rec.depositedNotClearedIncomingCentimes)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">صكوك صادرة غير مصروفة:</span>
              <span className="font-mono-num text-slate-800">{formatDzd(rec.uncashedOutgoingChequesCentimes)}</span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">الفرق في معادلة المطابقة (Écart):</span>
            <div className="flex items-center gap-2">
              <span
                className={`font-mono-num font-bold ${
                  rec.isBalanced ? 'text-teal-800' : rec.isDeficit ? 'text-red-700' : 'text-amber-800'
                }`}
              >
                {formatDzd(rec.discrepancyCentimes)}
              </span>
              {rec.isBalanced ? (
                <span className="inline-flex items-center gap-1 text-teal-800 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> متطابق
                </span>
              ) : rec.isDeficit ? (
                <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                  <Lock className="w-3.5 h-3.5" /> عجز — الصرف مجمّد
                </span>
              ) : (
                <span className="text-amber-800 font-medium">فائض غير مبرر</span>
              )}
            </div>
          </div>

          {showEnterButton && (
            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                data-testid={`lobby-enter-${account}`}
                onClick={() => onEnterAccount(account, 'today')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${enterBtnCls}`}
              >
                <span>الدخول إلى مساحة {account}</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </section>
    );
  };

  // 1. Read-Only Office Lobby (Only place where both balances are visible together)
  if (scope === 'LOBBY') {
    return (
      <div className="space-y-6" data-testid="office-lobby-view">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1">
              <Eye className="w-3.5 h-3.5" />
              <span>ردهة المكتب — قراءة فقط</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">نظرة المكتب الشاملة (اليوم — {data.todayIso})</h2>
            <p className="text-xs text-slate-600 mt-1">
              شاشة قراءة ومراقبة فقط بلا أي نموذج كتابة. لإدخال صك أو وصل أو كشف، ادخل إلى مساحة الحساب المعني.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateSharedTab('dossiers')}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-100"
            >
              الملفات والأطراف (مشترك)
            </button>
            <button
              type="button"
              onClick={() => onNavigateSharedTab('setup')}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-100"
            >
              إعداد المكتب والنسخ
            </button>
          </div>
        </div>

        {/* Fixed No-Transfer Strip */}
        <div
          role="note"
          data-testid="lobby-no-transfer-banner"
          className="bg-slate-900 text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="w-4 h-4 text-teal-300 shrink-0" />
            <span>لا تحويل بين الرقمين: رصيد SDC للزبائن ورصيد OPN للمكتب منفصلان قانونياً ومحاسبياً (المادة 42).</span>
          </div>
          <span className="text-slate-300 font-mono-num">FEE_BRIDGE محظور نهائياً</span>
        </div>

        {/* CONFIG_TODO Banner */}
        {data.configTodoWarnings.length > 0 && (
          <div
            data-testid="config-todo-banner"
            className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-start justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-bold text-amber-950">
                  تنبيه التعريفة (CONFIG_TODO): بعض القيم ما زالت أولية وتنتظر التأكيد من الجريدة الرسمية
                </div>
                <ul className="text-xs text-amber-900 space-y-0.5 list-disc pr-4">
                  {data.configTodoWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSharedTab('tariffs')}
              className="px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-medium hover:bg-amber-800 shrink-0"
            >
              تثبيت القيم من الجريدة الرسمية
            </button>
          </div>
        )}

        {/* Dual Treasury Reconciliation Side-by-Side (Read-Only) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {renderReconciliationCard(
            'حساب ودائع الزبائن (SDC — Compte dépôts clients)',
            'الصرف مقصور على صك قباضة الضرائب وصك رد الباقي للزبون فقط',
            sdcAccountNumber,
            data.sdcReconciliation,
            'SDC',
            true
          )}
          {renderReconciliationCard(
            'حساب المكتب (OPN — Compte de l’office)',
            'رسوم التسجيل، الإشهار العقاري، الأتعاب التوثيقية، ومصاريف المكتب',
            opnAccountNumber,
            data.opnReconciliation,
            'OPN',
            true
          )}
        </div>

        {/* Shared Alerts Summary (Read-Only) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">آجال تقديم الصكوك (المواد 501–503 تجاري)</h3>
              </div>
              <span className="text-xs text-slate-500">20 / 30 / 70 يوماً</span>
            </div>
            <div className="divide-y divide-slate-100">
              {data.chequeDeadlines.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">لا توجد صكوك قيد المتابعة حالياً.</div>
              ) : (
                data.chequeDeadlines.map((c) => (
                  <div key={c.instrumentId} className="p-4 flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="font-medium text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded font-mono-num text-[10px] text-white ${
                            c.accountCode === 'SDC' ? 'bg-teal-800' : 'bg-indigo-900'
                          }`}
                        >
                          {c.accountCode}
                        </span>
                        <span>
                          صك <span className="font-mono-num">{c.instrumentNumber}</span> · {c.drawerName}
                        </span>
                      </div>
                      <div className="text-slate-600">
                        {INSTRUMENT_STATUS_LABELS[c.status] ?? c.status} · أجل التقديم:{' '}
                        <span className="font-mono-num">{c.deadline.deadlineDate}</span>
                      </div>
                      <div
                        className={`font-medium ${
                          c.deadline.isOverdue
                            ? 'text-red-700'
                            : c.deadline.isExpiringSoon
                            ? 'text-amber-800'
                            : 'text-slate-600'
                        }`}
                      >
                        {c.deadline.labelAr}
                      </div>
                    </div>
                    <div className="font-mono-num font-semibold text-slate-900 shrink-0">
                      {formatDzd(c.amountCentimes)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <div className="space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">بنود SDC غير المنسوبة لملف (Non attribués)</h3>
                <button
                  type="button"
                  onClick={() => onEnterAccount('SDC', 'statements')}
                  className="text-xs font-medium text-teal-800 hover:underline shrink-0"
                >
                  فتح كشف SDC للتخصيص
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {data.unallocatedSdcItems.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">جميع دائنات كشف SDC منسوبة لودائعها.</div>
                ) : (
                  data.unallocatedSdcItems.map((u) => (
                    <div key={u.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-medium text-slate-900">{u.label}</div>
                        <div className="text-slate-500 mt-0.5">
                          المرجع: <span className="font-mono-num">{u.bankReference}</span> · التاريخ:{' '}
                          <span className="font-mono-num">{u.lineDate}</span>
                        </div>
                      </div>
                      <span className="font-mono-num font-bold text-amber-800">{formatDzd(u.amountCentimes)}</span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">تنبيهات التسجيل والإشهار وفجوات الجذور</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {data.dossierAlerts.length === 0 && data.stubGaps.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">لا توجد تنبيهات آجال ملفات أو فجوات في دفاتر الصكوك.</div>
                ) : (
                  <>
                    {data.dossierAlerts.map((a, i) => {
                      const isSdcAlert =
                        a.kind === 'DORMANT_SDC_DEPOSIT' || a.kind.startsWith('ART256_');
                      return (
                        <div key={i} className="p-4 flex items-center justify-between gap-3 text-xs">
                          <div className="space-y-0.5">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded font-mono-num text-[10px] text-white ml-2 ${
                                isSdcAlert ? 'bg-teal-800' : 'bg-indigo-900'
                              }`}
                            >
                              {isSdcAlert ? 'SDC' : 'OPN'}
                            </span>
                            <span className="font-mono-num font-semibold text-slate-900 ml-2">{a.dossierNumber}</span>
                            <span className={a.severity === 'danger' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                              {a.messageAr}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onNavigateSharedTab('dossiers')}
                            className="text-slate-700 hover:underline shrink-0"
                          >
                            عرض الملف
                          </button>
                        </div>
                      );
                    })}
                    {data.stubGaps.map((g) => (
                      <div key={g.bookId} className="p-4 text-xs text-red-700">
                        فجوة في ترقيم جذور دفتر <span className="font-semibold">{g.bookLabel}</span> ({g.accountCode}): أرقام
                        مفقودة <span className="font-mono-num">{g.missingNumbers.join(', ')}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </section>

            {data.fgcmpiAlerts.length > 0 && (
              <section
                data-testid="lobby-fgcmpi-alerts"
                className="bg-white border border-amber-300 rounded-xl overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-amber-200 bg-amber-50/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <h3 className="text-sm font-bold text-amber-950">تنبيهات شهادات الضمان FGCMPI للمرقين (SDC)</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEnterAccount('SDC', 'promoters')}
                    className="text-xs font-medium text-teal-800 hover:underline shrink-0"
                  >
                    فتح قسم المرقين
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {data.fgcmpiAlerts.map((item) => (
                    <div key={item.projectId} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900">
                          {item.projectName} ({item.projectRef}) — {item.promoterName}
                        </div>
                        <div className={item.alert.status === 'expired' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                          {item.alert.messageAr}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEnterAccount('SDC', 'promoters')}
                        className="text-teal-800 font-medium hover:underline shrink-0"
                      >
                        مراجعة في SDC
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. Scoped Today View for SDC or OPN Workspace (Single account only)
  const isSdc = scope === 'SDC';
  const rec = isSdc ? data.sdcReconciliation : data.opnReconciliation;
  const accountNo = isSdc ? sdcAccountNumber : opnAccountNumber;
  const scopedDeadlines = data.chequeDeadlines.filter((c) => c.accountCode === scope);
  const scopedStubGaps = data.stubGaps.filter((g) => g.accountCode === scope);
  const sdcDossierAlerts = data.dossierAlerts.filter(
    (a) => a.kind === 'DORMANT_SDC_DEPOSIT' || a.kind.startsWith('ART256_')
  );
  const opnDossierAlerts = data.dossierAlerts.filter(
    (a) => a.kind === 'REGISTRATION_DEADLINE' || a.kind === 'PUBLICITY_ALERT'
  );
  const primaryBtnCls = isSdc
    ? 'bg-teal-800 hover:bg-teal-900 text-white'
    : 'bg-indigo-900 hover:bg-indigo-950 text-white';

  return (
    <div className="space-y-6" data-testid={`today-workspace-${scope}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`text-xl font-bold ${isSdc ? 'text-teal-950' : 'text-indigo-950'}`}>
            {isSdc
              ? `اليوم والتنبيهات — حساب ودائع الزبائن SDC (${data.todayIso})`
              : `اليوم والتنبيهات — حساب المكتب OPN (${data.todayIso})`}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            {isSdc
              ? 'متابعة رصيد SDC، قسائم الإيداع، الودائع الجبائية غير المسوّاة، والبنود غير المنسوبة.'
              : 'متابعة رصيد OPN، الوصولات التوثيقية، رسوم التسجيل والإشهار العقاري، وفوائض المؤونات.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateAccountTab('receipts')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium ${primaryBtnCls}`}
          >
            {isSdc ? 'قبض وديعة / قسيمة SDC' : 'قبض رسوم / وصل OPN جديد'}
          </button>
          <button
            type="button"
            onClick={() => onNavigateAccountTab('instruments')}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-100"
          >
            {isSdc ? 'التسوية الجبائية وصكوك SDC' : 'صكوك الصرف وسجل OPN'}
          </button>
          <button
            type="button"
            onClick={() => onNavigateAccountTab('statements')}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-100"
          >
            كشف ومطابقة {scope}
          </button>
        </div>
      </div>

      {!isSdc && data.configTodoWarnings.length > 0 && (
        <div
          data-testid="config-todo-banner"
          className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-start justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-bold text-amber-950">
                تنبيه التعريفة (CONFIG_TODO): الوصولات الصادرة على OPN تبقى مسودة فقط حتى التأكيد
              </div>
              <ul className="text-xs text-amber-900 space-y-0.5 list-disc pr-4">
                {data.configTodoWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSharedTab('tariffs')}
            className="px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-medium hover:bg-amber-800 shrink-0"
          >
            تثبيت القيم من الجريدة الرسمية
          </button>
        </div>
      )}

      {renderReconciliationCard(
        isSdc
          ? 'حساب ودائع الزبائن (SDC — Compte dépôts clients)'
          : 'حساب المكتب (OPN — Compte de l’office)',
        isSdc
          ? 'الصرف مقصور على صك قباضة الضرائب وصك رد الباقي للزبون فقط'
          : 'رسوم التسجيل، الإشهار العقاري، الأتعاب التوثيقية، ومصاريف المكتب',
        accountNo,
        rec,
        scope,
        false
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-600 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">آجال تقديم صكوك {scope} (المواد 501–503 تجاري)</h3>
            </div>
            <span className="text-xs text-slate-500">20 / 30 / 70 يوماً</span>
          </div>
          <div className="divide-y divide-slate-100">
            {scopedDeadlines.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">لا توجد صكوك {scope} قيد المتابعة حالياً.</div>
            ) : (
              scopedDeadlines.map((c) => (
                <div key={c.instrumentId} className="p-4 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-medium text-slate-900">
                      <span className="font-mono-num font-semibold">{c.accountCode}</span> · صك{' '}
                      <span className="font-mono-num">{c.instrumentNumber}</span> · {c.drawerName}
                    </div>
                    <div className="text-slate-600">
                      {INSTRUMENT_STATUS_LABELS[c.status] ?? c.status} · أجل التقديم:{' '}
                      <span className="font-mono-num">{c.deadline.deadlineDate}</span>
                    </div>
                    <div
                      className={`font-medium ${
                        c.deadline.isOverdue
                          ? 'text-red-700'
                          : c.deadline.isExpiringSoon
                          ? 'text-amber-800'
                          : 'text-slate-600'
                      }`}
                    >
                      {c.deadline.labelAr}
                    </div>
                  </div>
                  <div className="font-mono-num font-semibold text-slate-900 shrink-0">
                    {formatDzd(c.amountCentimes)}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <div className="space-y-5">
          {isSdc ? (
            <>
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">بنود SDC غير المنسوبة لملف (Non attribués)</h3>
                  <button
                    type="button"
                    onClick={() => onNavigateAccountTab('statements')}
                    className="text-xs font-medium text-teal-800 hover:underline shrink-0"
                  >
                    تخصيص في كشف SDC
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {data.unallocatedSdcItems.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">جميع دائنات كشف SDC منسوبة لودائعها.</div>
                  ) : (
                    data.unallocatedSdcItems.map((u) => (
                      <div key={u.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-medium text-slate-900">{u.label}</div>
                          <div className="text-slate-500 mt-0.5">
                            المرجع: <span className="font-mono-num">{u.bankReference}</span> · التاريخ:{' '}
                            <span className="font-mono-num">{u.lineDate}</span>
                          </div>
                        </div>
                        <span className="font-mono-num font-bold text-amber-800">{formatDzd(u.amountCentimes)}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="bg-white border border-teal-200 rounded-xl overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-teal-200 flex flex-wrap items-center justify-between gap-2 bg-teal-50/40">
                  <div className="flex items-center gap-2">
                    <FileWarning className="w-4 h-4 text-teal-800 shrink-0" />
                    <h3 className="text-sm font-bold text-teal-950">آجال المادة 256 والودائع النائمة (SDC)</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateAccountTab('instruments')}
                    className="text-xs font-medium text-teal-800 hover:underline shrink-0"
                  >
                    فتح تسوية SDC
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {sdcDossierAlerts.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">لا توجد تنبيهات مادة 256 أو ودائع نائمة حالياً.</div>
                  ) : (
                    sdcDossierAlerts.map((a, i) => (
                      <div key={i} className="p-4 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="inline-block px-1.5 py-0.5 rounded bg-teal-800 text-white font-mono-num text-[10px] ml-2">
                            SDC
                          </span>
                          <span className="font-mono-num font-semibold text-slate-900 ml-2">{a.dossierNumber}</span>
                          <span className={a.severity === 'danger' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                            {a.messageAr}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigateAccountTab('instruments')}
                          className="text-teal-800 hover:underline shrink-0"
                        >
                          معالجة
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section
                data-testid="sdc-fgcmpi-alerts"
                className="bg-white border border-amber-300 rounded-xl overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 bg-amber-50/50">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <h3 className="text-sm font-bold text-amber-950">تنبيهات شهادات FGCMPI للمرقين (تحذيرية غير حاصرة)</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateAccountTab('promoters')}
                    className="text-xs font-medium text-teal-800 hover:underline shrink-0"
                  >
                    فتح قسم المرقين
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {data.fgcmpiAlerts.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">جميع شهادات الضمان FGCMPI سارية المفعول.</div>
                  ) : (
                    data.fgcmpiAlerts.map((item) => (
                      <div key={item.projectId} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-slate-900">
                            {item.projectName} ({item.projectRef}) — {item.promoterName}
                          </div>
                          <div className={item.alert.status === 'expired' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                            {item.alert.messageAr}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigateAccountTab('promoters')}
                          className="text-teal-800 font-medium hover:underline shrink-0"
                        >
                          تحديث الشهادة
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          ) : (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">تنبيهات التسجيل والإشهار (OPN)</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {opnDossierAlerts.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">لا توجد تنبيهات تسجيل أو إشهار متأخرة.</div>
                ) : (
                  opnDossierAlerts.map((a, i) => (
                    <div key={i} className="p-4 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <span className="inline-block px-1.5 py-0.5 rounded bg-indigo-900 text-white font-mono-num text-[10px] ml-2">
                          OPN
                        </span>
                        <span className="font-mono-num font-semibold text-slate-900 ml-2">{a.dossierNumber}</span>
                        <span className={a.severity === 'danger' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                          {a.messageAr}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigateSharedTab('dossiers')}
                        className="text-slate-700 hover:underline shrink-0"
                      >
                        عرض الملف
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
              <FileWarning className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-bold text-slate-900">فجوات ترقيم دفاتر صكوك {scope}</h3>
            </div>
            <div className="divide-y divide-slate-100">
              {scopedStubGaps.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">لا توجد فجوات في تسلسل دفاتر {scope}.</div>
              ) : (
                scopedStubGaps.map((g) => (
                  <div key={g.bookId} className="p-4 text-xs text-red-700">
                    فجوة في ترقيم جذور دفتر <span className="font-semibold">{g.bookLabel}</span> ({g.accountCode}): أرقام
                    مفقودة <span className="font-mono-num">{g.missingNumbers.join(', ')}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
