import React, { useState } from 'react';
import { BookOpen, RotateCcw, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { formatDzd } from '../../domain/money';

interface AuditJournalPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const AuditJournalPage: React.FC<AuditJournalPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const [filterAccount, setFilterAccount] = useState<AccountCode | 'ALL'>('ALL');
  const [reverseTarget, setReverseTarget] = useState<{ id: number; accountCode: AccountCode; ref: string } | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseAccountTarget, setReverseAccountTarget] = useState<AccountCode>('SDC');

  const entries = service.getJournalEntries(filterAccount === 'ALL' ? undefined : filterAccount);
  const attempts = service.getComplianceAttempts(100);
  const events = service.getInstrumentEvents(50);

  const handleReverse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      service.reverseJournalEntry(
        reverseTarget.id,
        reverseAccountTarget,
        reverseReason,
        operatorName,
        new Date().toISOString().slice(0, 10)
      );
      setReverseTarget(null);
      setReverseReason('');
      onRefresh();
      onSuccess(`تم تسجيل قيد عكسي مؤرخ على نفس الحساب (${reverseAccountTarget}) دون تعديل القيد الأصلي.`);
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">اليومية غير القابلة للتعديل وسجل الامتثال</h2>
          <p className="text-xs text-slate-600 mt-1">
            سجل القيود المحاسبية للعرض فقط (Append-Only): التصحيح يتم بقيد عكسي مؤرخ على نفس الحساب. كل مخالفة مرفوضة تُدوّن تلقائياً.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-1 text-xs max-w-full">
          {(['ALL', 'SDC', 'OPN'] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setFilterAccount(code)}
              className={`px-3 py-1.5 rounded-md font-medium ${
                filterAccount === code ? 'bg-slate-900 text-white' : 'text-slate-700'
              }`}
            >
              {code === 'ALL' ? 'الكل (SDC + OPN)' : code}
            </button>
          ))}
        </div>
      </div>

      {/* Compliance Violation Log */}
      <section className="bg-white border border-red-200 rounded-xl overflow-hidden text-xs">
        <div className="px-4 sm:px-5 py-3.5 bg-red-50/70 border-b border-red-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-red-950">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
            <span>سجل محاولات المخالفة والامتثال (compliance_attempts — {attempts.length})</span>
          </div>
          <span className="text-red-900">القانون 06-02 م. 42 · لا يقبل الحذف أو التعديل</span>
        </div>
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto" data-testid="compliance-log-list">
          {attempts.length === 0 ? (
            <div className="p-4 text-slate-500">لا توجد أحداث مسجلة بعد.</div>
          ) : (
            attempts.map((a) => {
              let parsedDetails: Record<string, unknown> | null = null;
              try {
                parsedDetails = JSON.parse(a.detailsJson) as Record<string, unknown>;
              } catch {
                parsedDetails = null;
              }
              const action = typeof parsedDetails?.action === 'string' ? parsedDetails.action : null;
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

              return (
                <div key={a.id} className="p-3.5 flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-900">
                      <span className={a.eventType === 'RULE_VIOLATION_BLOCKED' ? 'text-red-700' : 'text-indigo-900'}>
                        {a.eventType}
                      </span>{' '}
                      · <span className="font-mono-num">{a.ruleCode}</span>
                      {a.accountCode ? ` · ${a.accountCode}` : ''}
                      {action ? ` · ${action}` : ''}
                    </div>
                    <div className="text-slate-700 text-xs">{formattedMessage || a.ruleCode}</div>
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
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 font-bold text-sm text-slate-900">
          <BookOpen className="w-4 h-4 text-slate-700" />
          <span>القيود المحاسبية الدائمة ({entries.length})</span>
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
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="p-3 font-mono-num text-slate-500 whitespace-nowrap">{e.id}</td>
                  <td className="p-3 font-mono-num font-bold whitespace-nowrap">{e.accountCode}</td>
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
                        onClick={() => {
                          setReverseTarget({ id: e.id, accountCode: e.accountCode, ref: e.documentRef });
                          setReverseAccountTarget(e.accountCode);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-100"
                      >
                        <RotateCcw className="w-3 h-3" /> عكس
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Instrument Audit Events */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="px-5 py-3 border-b border-slate-200 font-bold text-sm text-slate-900">
          سجل تتبع الصكوك ({events.length})
        </div>
        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
          {events.map((ev) => (
            <div key={ev.id} className="p-3 flex flex-wrap justify-between gap-2">
              <div className="min-w-0 break-words">
                <span className="font-mono-num font-semibold">{ev.accountCode}</span> ·{' '}
                <span className="font-mono-num">{ev.internalRef}</span> · {ev.fromStatus ?? 'جديد'} →{' '}
                <strong>{ev.toStatus}</strong> {ev.actionNote ? `(${ev.actionNote})` : ''}
              </div>
              <div className="text-slate-500 shrink-0">{ev.operatorName}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Reversal Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleReverse} className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              إنشاء قيد عكسي للقيد #{reverseTarget.id} ({reverseTarget.ref})
            </h3>
            <label className="block space-y-1">
              <span className="text-slate-600">حساب القيد العكسي (يجب أن يطابق {reverseTarget.accountCode})</span>
              <select
                value={reverseAccountTarget}
                onChange={(e) => setReverseAccountTarget(e.target.value as AccountCode)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="SDC">SDC</option>
                <option value="OPN">OPN</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">سبب العكس الإلزامي</span>
              <input
                type="text"
                required
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="مثال: تصحيح خطأ إدخال رقم الملف"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTarget(null)} className="px-3 py-1.5 border rounded-lg">
                إلغاء
              </button>
              <button type="submit" className="px-3 py-1.5 bg-slate-900 text-white rounded-lg font-medium">
                ترحيل القيد العكسي
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
