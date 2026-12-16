import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileWarning, Lock } from 'lucide-react';
import { TodayDashboardData } from '../../db/repositories/notaryService';
import { formatDzd } from '../../domain/money';
import { INSTRUMENT_STATUS_LABELS, NavTabId } from '../types';

interface TodayDashboardProps {
  data: TodayDashboardData;
  sdcAccountNumber: string;
  opnAccountNumber: string;
  onNavigate: (tab: NavTabId) => void;
}

export const TodayDashboard: React.FC<TodayDashboardProps> = ({
  data,
  sdcAccountNumber,
  opnAccountNumber,
  onNavigate,
}) => {
  const renderReconciliationCard = (
    title: string,
    subtitle: string,
    accNo: string,
    rec: TodayDashboardData['sdcReconciliation'],
    isSdc: boolean
  ) => {
    const accentBorder = isSdc ? 'border-teal-300' : 'border-indigo-300';
    const accentText = isSdc ? 'text-teal-900' : 'text-indigo-900';
    const accentSub = isSdc ? 'bg-teal-50/70 border-b border-teal-200' : 'bg-indigo-50/70 border-b border-indigo-200';

    return (
      <section className={`bg-white border ${accentBorder} rounded-xl overflow-hidden`}>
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
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Summary Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">لوحة المتابعة اليومية (اليوم — {data.todayIso})</h2>
          <p className="text-xs text-slate-600 mt-1">
            مراقبة توازن حسابي الخزينة SDC و OPN، آجال تقديم الصكوك، البنود غير المنسوبة، وتنبيهات التسجيل والإشهار.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('receipts')}
            className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            قبض صك أو وصل OPN جديد
          </button>
          <button
            type="button"
            onClick={() => onNavigate('statements')}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-100"
          >
            استيراد ومطابقة كشف الخزينة
          </button>
        </div>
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
            onClick={() => onNavigate('tariffs')}
            className="px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-medium hover:bg-amber-800 shrink-0"
          >
            تثبيت القيم من الجريدة الرسمية
          </button>
        </div>
      )}

      {/* Dual Treasury Reconciliation Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {renderReconciliationCard(
          'حساب ودائع الزبائن (SDC — Compte dépôts clients)',
          'الصرف مقصور على صك قباضة الضرائب وصك رد الباقي للزبون فقط',
          sdcAccountNumber,
          data.sdcReconciliation,
          true
        )}
        {renderReconciliationCard(
          'حساب المكتب (OPN — Compte de l’office)',
          'رسوم التسجيل، الإشهار العقاري، الأتعاب التوثيقية، ومصاريف المكتب',
          opnAccountNumber,
          data.opnReconciliation,
          false
        )}
      </div>

      {/* Unallocated SDC Credits & Cheque Deadlines */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Presentation Deadlines (Art. 501-503 Commercial Code) */}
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

        {/* Unallocated SDC Credits + Stub Gaps + Dossier Alerts */}
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">بنود SDC غير المنسوبة لملف (Non attribués)</h3>
              <button
                type="button"
                onClick={() => onNavigate('statements')}
                className="text-xs font-medium text-teal-800 hover:underline shrink-0"
              >
                تخصيص في الكشوف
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
                  {data.dossierAlerts.map((a, i) => (
                    <div key={i} className="p-4 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <span className="font-mono-num font-semibold text-slate-900 ml-2">{a.dossierNumber}</span>
                        <span className={a.severity === 'danger' ? 'text-red-700 font-medium' : 'text-amber-800'}>
                          {a.messageAr}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('dossiers')}
                        className="text-slate-700 hover:underline shrink-0"
                      >
                        عرض الملف
                      </button>
                    </div>
                  ))}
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
        </div>
      </div>
    </div>
  );
};
