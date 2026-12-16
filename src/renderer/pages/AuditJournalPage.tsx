import React, { useState } from 'react';
import { BookOpen, RotateCcw, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode, DomainComplianceError } from '../../domain/errors';
import { formatDzd } from '../../domain/money';
import { AccountJournalDraft } from '../workspace/ledgerWorkspace';

interface AuditJournalPageProps {
  service: NotaryService;
  accountCode: AccountCode;
  operatorName: string;
  draft: AccountJournalDraft;
  onUpdateDraft: (patch: Partial<AccountJournalDraft>) => void;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export function assertReversalTargetMatchesWorkspace(
  entryAccountCode: AccountCode,
  displayedAccountCode: AccountCode
): void {
  if (entryAccountCode !== displayedAccountCode) {
    throw new DomainComplianceError(
      'ERR_REVERSAL_WRONG_ACCOUNT',
      displayedAccountCode,
      null,
      { entryAccountCode, displayedAccountCode },
      `ممنوع عكس قيد حساب ${entryAccountCode} من داخل يومية ${displayedAccountCode}. يجب الانتقال إلى مساحة الحساب المطابق أولاً.`
    );
  }
}

export const AuditJournalPage: React.FC<AuditJournalPageProps> = ({
  service,
  accountCode,
  operatorName,
  draft,
  onUpdateDraft,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const [reverseTarget, setReverseTarget] = useState<{ id: number; accountCode: AccountCode; ref: string } | null>(null);

  const entries = service.getJournalEntries(accountCode);
  const attempts = service.getComplianceAttempts(100).filter((a) => a.accountCode === accountCode);
  const events = service.getInstrumentEvents(50).filter((ev) => ev.accountCode === accountCode);

  const isSdc = accountCode === 'SDC';
  const headingColor = isSdc ? 'text-teal-950' : 'text-indigo-950';
  const accentBorder = isSdc ? 'border-teal-200' : 'border-indigo-200';
  const primaryBtnCls = isSdc ? 'bg-teal-800 hover:bg-teal-900 text-white' : 'bg-indigo-900 hover:bg-indigo-950 text-white';

  const handleReverse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      assertReversalTargetMatchesWorkspace(reverseTarget.accountCode, accountCode);
      service.reverseJournalEntry(
        reverseTarget.id,
        accountCode,
        draft.reverseReason,
        operatorName,
        new Date().toISOString().slice(0, 10)
      );
      setReverseTarget(null);
      onUpdateDraft({ reverseReason: '' });
      onRefresh();
      onSuccess(`تم تسجيل قيد عكسي مؤرخ على نفس الحساب (${accountCode}) دون تعديل القيد الأصلي.`);
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6" data-testid={`workspace-journal-${accountCode}`}>
      <div>
        <h2 className={`text-xl font-bold ${headingColor}`}>
          يومية {accountCode} وسجل الامتثال
        </h2>
        <p className="text-xs text-slate-600 mt-1">
          سجل غير قابل للتعديل (Append-Only) يعرض قيود وأحداث حساب {accountCode} فقط (لا يوجد عرض مدمج للكل). التصحيح يتم بقيد عكسي مؤرخ على {accountCode} حصراً.
        </p>
      </div>

      {/* Compliance Violation Log for this Account */}
      <section className="bg-white border border-red-200 rounded-xl overflow-hidden text-xs">
        <div className="px-4 sm:px-5 py-3.5 bg-red-50/70 border-b border-red-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-red-950">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
            <span>سجل محاولات المخالفة والامتثال لحساب {accountCode} ({attempts.length})</span>
          </div>
          <span className="text-red-900">القانون 06-02 م. 42 · لا يقبل الحذف أو التعديل</span>
        </div>
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto" data-testid="compliance-log-list">
          {attempts.length === 0 ? (
            <div className="p-4 text-slate-500">لا توجد أحداث امتثال مسجلة لحساب {accountCode} بعد.</div>
          ) : (
            attempts.map((a) => {
              let parsedDetails: Record<string, unknown> | null = null;
              try {
                parsedDetails = JSON.parse(a.detailsJson) as Record<string, unknown>;
              } catch {
                parsedDetails = null;
              }
              const action = typeof parsedDetails?.action === 'string' ? parsedDetails.action : null;
              const overrideReason =
                typeof parsedDetails?.overrideReason === 'string' ? parsedDetails.overrideReason : null;
              let formattedMessage: string | null =
                typeof parsedDetails?.message === 'string' ? parsedDetails.message : null;

              if (!formattedMessage && parsedDetails) {
                if (a.eventType === 'RECONCILIATION_DISCREPANCY') {
                  const stBal = Number(parsedDetails.statementBalanceCentimes ?? 0);
                  const expBal = Number(parsedDetails.expectedBalanceCentimes ?? 0);
                  const transit = Number(parsedDetails.depositedNotClearedIncomingCentimes ?? 0);
                  formattedMessage = `رصيد الكشف ${formatDzd(stBal)} مقابل الرصيد النظري ${formatDzd(
                    expBal
                  )}${transit > 0 ? ` (صكوك قيد المطابقة والتحصيل: ${formatDzd(transit)})` : ''}`;
                } else if (a.eventType === 'TARIFF_CONFIG_VERIFIED') {
                  formattedMessage = `تأكيد قاعدة التعريفة من الجريدة الرسمية: ${String(parsedDetails.gazetteRef ?? '')}`;
                } else if (a.eventType === 'CTRF_EXPORT_DECISION') {
                  formattedMessage = `تصدير حزمة CTRF يدوياً: ${String(parsedDetails.suspicionReason ?? '')}`;
                } else if (typeof parsedDetails.module === 'string') {
                  formattedMessage = `وحدة معطلة (${String(parsedDetails.module)}) — المرجع: ${String(
                    parsedDetails.openQuestionRef ?? 'OPEN_QUESTIONS.md'
                  )}`;
                }
              }

              const isOverride = a.eventType === 'RULE_WARNING_OVERRIDDEN';
              const isBlocked = a.eventType === 'RULE_VIOLATION_BLOCKED';

              return (
                <div
                  key={a.id}
                  className={`p-3.5 flex flex-wrap items-start justify-between gap-2 ${
                    isOverride ? 'bg-amber-50/40' : ''
                  }`}
                >
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                      {a.accountCode && (
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded font-mono-num text-[10px] text-white ${
                            a.accountCode === 'SDC' ? 'bg-teal-800' : 'bg-indigo-900'
                          }`}
                        >
                          {a.accountCode}
                        </span>
                      )}
                      <span
                        className={
                          isBlocked
                            ? 'text-red-700'
                            : isOverride
                            ? 'text-amber-800'
                            : 'text-indigo-900'
                        }
                      >
                        {a.eventType}
                      </span>
                      <span>·</span>
                      <span className="font-mono-num">{a.ruleCode}</span>
                      {action ? <span>· {action}</span> : null}
                    </div>
                    <div className="text-slate-700 text-xs">{formattedMessage || a.ruleCode}</div>
                    {overrideReason && (
                      <div className="text-amber-900 text-xs font-medium">
                        سبب التجاوز الموثّق: {overrideReason}
                      </div>
                    )}
                  </div>
                  <div className="text-slate-500 shrink-0">
                    {a.operatorName} · <span className="font-mono-num">{a.createdAt.slice(0, 10)}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Append-Only Journal Table */}
      <section className={`bg-white border ${accentBorder} rounded-xl overflow-hidden text-xs`}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 font-bold text-sm text-slate-900">
          <BookOpen className="w-4 h-4 text-slate-700" />
          <span>القيود المحاسبية الدائمة لحساب {accountCode} ({entries.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3 text-right">#</th>
                <th className="p-3 text-right">الحساب</th>
                <th className="p-3 text-right">التاريخ</th>
                <th className="p-3 text-right">النوع</th>
                <th className="p-3 text-right">مدين ← دائن</th>
                <th className="p-3 text-right">البيان والمرجع</th>
                <th className="p-3 text-left">المبلغ</th>
                <th className="p-3 text-right">تصحيح عكسي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-4 text-slate-500 text-center">
                    لا توجد قيود محاسبية مسجلة لحساب {accountCode} بعد.
                  </td>
                </tr>
              ) : (
                entries.map((e) => (
                  <tr key={e.id}>
                    <td className="p-3 font-mono-num text-slate-500 whitespace-nowrap">{e.id}</td>
                    <td className="p-3 whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded font-mono-num text-[10px] font-bold text-white ${
                          e.accountCode === 'SDC' ? 'bg-teal-800' : 'bg-indigo-900'
                        }`}
                      >
                        {e.accountCode}
                      </span>
                    </td>
                    <td className="p-3 font-mono-num whitespace-nowrap">{e.entryDate}</td>
                    <td className="p-3 font-mono-num text-[11px] whitespace-nowrap">{e.entryType}</td>
                    <td className="p-3 font-mono-num text-[11px]">
                      {e.debitAccount} / {e.creditAccount}
                    </td>
                    <td className="p-3">
                      <div className="text-slate-900">{e.description}</div>
                      <div className="text-slate-500 text-[11px]">
                        سند: <span className="font-mono-num">{e.documentRef}</span> · {e.operatorName}
                      </div>
                    </td>
                    <td className="p-3 text-left font-mono-num font-semibold whitespace-nowrap">{formatDzd(e.amountCentimes)}</td>
                    <td className="p-3">
                      {e.entryType !== 'REVERSAL' && (
                        <button
                          type="button"
                          onClick={() => setReverseTarget({ id: e.id, accountCode: e.accountCode, ref: e.documentRef })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100"
                        >
                          <RotateCcw className="w-3 h-3" /> عكس ({accountCode})
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Instrument Audit Events for this Account */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="px-5 py-3 border-b border-slate-200 font-bold text-sm text-slate-900">
          سجل تتبع صكوك {accountCode} ({events.length})
        </div>
        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
          {events.length === 0 ? (
            <div className="p-4 text-slate-500">لا توجد أحداث صكوك مسجلة لحساب {accountCode} بعد.</div>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="p-3 flex flex-wrap justify-between gap-2">
                <div className="min-w-0 break-words">
                  <span className="font-mono-num font-semibold">{ev.accountCode}</span> ·{' '}
                  <span className="font-mono-num">{ev.internalRef}</span> · {ev.fromStatus ?? 'جديد'} →{' '}
                  <strong>{ev.toStatus}</strong> {ev.actionNote ? `(${ev.actionNote})` : ''}
                </div>
                <div className="text-slate-500 shrink-0">{ev.operatorName}</div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Reversal Modal (Account Locked to Active Workspace) */}
      {reverseTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleReverse} className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              إنشاء قيد عكسي للقيد #{reverseTarget.id} ({reverseTarget.ref})
            </h3>
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
              حساب القيد العكسي المقفول على المساحة النشطة: <strong className="font-mono-num">{accountCode}</strong>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">سبب العكس الإلزامي</span>
              <input
                type="text"
                required
                value={draft.reverseReason}
                onChange={(e) => onUpdateDraft({ reverseReason: e.target.value })}
                placeholder="مثال: تصحيح خطأ إدخال رقم الملف"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTarget(null)} className="px-3 py-1.5 border rounded-lg">
                إلغاء
              </button>
              <button type="submit" className={`px-3 py-1.5 rounded-lg font-medium ${primaryBtnCls}`}>
                ترحيل القيد العكسي ({accountCode})
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
