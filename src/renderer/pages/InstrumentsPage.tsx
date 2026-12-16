import React, { useState } from 'react';
import { BookMarked, FileCheck, Landmark, Receipt, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { OpnOutgoingRole } from '../../domain/instruments';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { INSTRUMENT_STATUS_LABELS } from '../types';
import { OpnInstrumentsDraft, SdcInstrumentsDraft } from '../workspace/ledgerWorkspace';

interface InstrumentsPageProps {
  service: NotaryService;
  accountCode: AccountCode;
  operatorName: string;
  sdcDraft: SdcInstrumentsDraft;
  onUpdateSdcDraft: (patch: Partial<SdcInstrumentsDraft>) => void;
  opnDraft: OpnInstrumentsDraft;
  onUpdateOpnDraft: (patch: Partial<OpnInstrumentsDraft>) => void;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const InstrumentsPage: React.FC<InstrumentsPageProps> = ({
  service,
  accountCode,
  operatorName,
  sdcDraft,
  onUpdateSdcDraft,
  opnDraft,
  onUpdateOpnDraft,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const instruments = service.getInstruments(accountCode);
  const allBooks = service.getChequeBooks(accountCode);
  const activeBooks = allBooks.filter((b) => b.status === 'active');

  // Lifecycle rejection/cancellation reason modal
  const [actionInstrumentId, setActionInstrumentId] = useState<number | null>(null);
  const [actionTarget, setActionTarget] = useState<'rejected' | 'cancelled' | 'opposed'>('rejected');
  const [actionReason, setActionReason] = useState('');

  const handleLifecycleChange = () => {
    if (!actionInstrumentId) return;
    try {
      service.updateInstrumentLifecycle({
        instrumentId: actionInstrumentId,
        toStatus: actionTarget,
        reason: actionReason,
        operatorName,
      });
      setActionInstrumentId(null);
      setActionReason('');
      onRefresh();
      onSuccess('تم تحديث حالة الصك في السجل الدائم بدون حذف.');
    } catch (err) {
      onError(err);
    }
  };

  const renderChequeBooksSummary = () => (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
          <BookMarked className="w-4 h-4 text-slate-700 shrink-0" />
          <span>دفاتر صكوك حساب {accountCode} ({allBooks.length})</span>
        </div>
        <span className="text-slate-500">إضافة دفتر جديد أو المعارضة تتم من «إعداد المكتب»</span>
      </div>
      <div className="divide-y divide-slate-100">
        {allBooks.length === 0 ? (
          <div className="p-4 text-slate-500">لا يوجد دفتر صكوك مهيأ لحساب {accountCode} بعد.</div>
        ) : (
          allBooks.map((b) => (
            <div key={b.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">{b.bookLabel}</span> · السلسلة:{' '}
                <span className="font-mono-num">
                  {b.seriesFrom}–{b.seriesTo}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-slate-600">
                <span>
                  الصك التالي: <strong className="font-mono-num text-slate-900">{b.nextExpectedNumber}</strong>
                </span>
                <span className="font-mono-num">{b.status === 'active' ? 'نشط' : b.status}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );

  const renderInstrumentsTable = () => (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-slate-700 shrink-0" />
          <h3 className="text-sm font-bold text-slate-900">
            سجل صكوك حساب {accountCode} ({instruments.length})
          </h3>
        </div>
        <span className="text-xs text-slate-500">لا يُحذف أي صك؛ الإلغاء أو الرفض يوثق السبب فقط</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="p-3 text-right">المرجع الداخلي</th>
              <th className="p-3 text-right">الاتجاه والدور</th>
              <th className="p-3 text-right">رقم الصك</th>
              <th className="p-3 text-right">الساحب / المستفيد</th>
              <th className="p-3 text-right">الحالة</th>
              <th className="p-3 text-left">المبلغ</th>
              <th className="p-3 text-right">تعديل الحالة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {instruments.map((inst) => (
              <tr key={inst.id}>
                <td className="p-3 font-mono-num text-slate-900 whitespace-nowrap">{inst.internalRef}</td>
                <td className="p-3 whitespace-nowrap">
                  {inst.direction === 'in' ? 'وارد (Entrée)' : `صادر — ${inst.sdcRole ?? inst.opnRole ?? ''}`}
                </td>
                <td className="p-3 font-mono-num font-semibold whitespace-nowrap">{inst.instrumentNumber}</td>
                <td className="p-3">
                  {inst.drawerName} → {inst.payeeName}
                </td>
                <td className="p-3 whitespace-nowrap">
                  <span
                    className={
                      inst.status === 'cleared'
                        ? 'text-teal-800 font-semibold'
                        : inst.status === 'rejected' || inst.status === 'opposed'
                        ? 'text-red-700 font-semibold'
                        : 'text-slate-800'
                    }
                  >
                    {INSTRUMENT_STATUS_LABELS[inst.status] ?? inst.status}
                  </span>
                </td>
                <td className="p-3 text-left font-mono-num font-semibold whitespace-nowrap">{formatDzd(inst.amountCentimes)}</td>
                <td className="p-3">
                  {inst.status !== 'cleared' && inst.status !== 'cancelled' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActionInstrumentId(inst.id);
                          setActionTarget('rejected');
                        }}
                        className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        رفض
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionInstrumentId(inst.id);
                          setActionTarget('cancelled');
                        }}
                        className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-100"
                      >
                        إلغاء
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  // =========================================================================
  // SDC WORKSPACE (Strictly Tax Clearance + 2-Cheque SDC Settlement)
  // =========================================================================
  if (accountCode === 'SDC') {
    const deposits = service.getSdcDeposits();
    const defaultDepositId = deposits.find((d) => d.status === 'suspended' && !d.taxDoc)?.id ?? deposits[0]?.id ?? null;
    const effectiveDepositId = sdcDraft.selectedDepositId ?? defaultDepositId;
    const selectedDeposit = deposits.find((d) => d.id === effectiveDepositId) ?? null;
    const effectiveBookId = sdcDraft.settleBookId || (activeBooks[0]?.id ? String(activeBooks[0].id) : '');

    const previewSettlement = (() => {
      if (!selectedDeposit) return null;
      const dep = selectedDeposit.amountCentimes;
      let debt = 0;
      try {
        debt = sdcDraft.hasDebt ? dzdToCentimes(sdcDraft.debtDzd) : 0;
        if (sdcDraft.hasDebt && debt <= 0) return null;
      } catch {
        return null;
      }
      const taxPaid = Math.min(debt, dep);
      const refund = dep - taxPaid;
      const unpaid = Math.max(debt - dep, 0);
      return { dep, debt, taxPaid, refund, unpaid };
    })();

    const handleRecordTaxDoc = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedDeposit) return;
      try {
        service.recordTaxClearanceDoc(
          selectedDeposit.id,
          {
            taxOfficeName: sdcDraft.taxOfficeName,
            documentRef: sdcDraft.taxDocRef,
            issuedDate: sdcDraft.taxIssuedDate,
            hasDebt: sdcDraft.hasDebt,
            verifiedDebtCentimes: sdcDraft.hasDebt ? dzdToCentimes(sdcDraft.debtDzd || '0') : 0,
          },
          operatorName
        );
        onRefresh();
        onSuccess('تم تسجيل وثيقة الوضعية الجبائية للوديعة. يمكنك الآن تنفيذ التسوية بصكين على الأكثر.');
      } catch (err) {
        onError(err);
      }
    };

    const handleExecuteSettlement = () => {
      if (!selectedDeposit) return;
      try {
        const res = service.executeSdcSettlement({
          depositId: selectedDeposit.id,
          sdcChequeBookId: Number(effectiveBookId),
          issueDate: new Date().toISOString().slice(0, 10),
          operatorName,
        });
        onRefresh();
        onSuccess(
          `أُصدرت شيكات التسوية (${res.computation.caseCode}) ولم يثبت الخصم بعد: قباضة ${formatDzd(
            res.computation.taxDebtPaidCentimes
          )} · رد للزبون ${formatDzd(res.computation.clientRefundCentimes)}.`
        );
      } catch (err) {
        onError(err);
      }
    };

    return (
      <div className="space-y-6" data-testid="workspace-instruments-SDC">
        <div>
          <h2 className="text-xl font-bold text-teal-950">الصكوك والتسوية الجبائية — مساحة SDC</h2>
          <p className="text-xs text-slate-600 mt-1">
            تسوية ودائع الزبائن حصرياً: تسجيل وثيقة الوضعية الجبائية ثم إصدار صك القباضة وصك الرد للزبون فقط (القسم 3.2).
          </p>
        </div>

        <div className="bg-white border border-teal-200 rounded-xl p-5 space-y-5 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
            <FileCheck className="w-4 h-4 text-teal-800" />
            <span>تسوية وديعة SDC: وثيقة الوضعية الجبائية + قاعدة الصكين فقط (القسم 3.2)</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="space-y-2">
              <div className="font-semibold text-slate-700">1. اختر الوديعة</div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {deposits.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onUpdateSdcDraft({ selectedDepositId: d.id })}
                    className={`w-full p-3 text-right hover:bg-slate-50 ${
                      effectiveDepositId === d.id ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="flex justify-between font-medium text-slate-900">
                      <span>{d.partyName}</span>
                      <span className="font-mono-num">{formatDzd(d.amountCentimes)}</span>
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      ملف: <span className="font-mono-num">{d.dossierNumber ?? '—'}</span> · الحالة:{' '}
                      <strong>
                        {d.status === 'settled'
                          ? d.settlement?.paymentConfirmed
                            ? 'صُرفت الشيكات المثبتة'
                            : 'شيكات صادرة — بانتظار إثبات الخصم'
                          : d.status}
                      </strong>{' '}
                      · شرط الإفراج: {d.releaseConditionMet ? 'مستوفى' : 'غير مستوفى'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleRecordTaxDoc} className="space-y-3 border border-slate-200 rounded-lg p-4">
              <div className="font-semibold text-slate-900">2. تسجيل وثيقة الوضعية الجبائية</div>
              <label className="block space-y-1">
                <span className="text-slate-600">قباضة الضرائب المسماة</span>
                <input
                  type="text"
                  required
                  value={sdcDraft.taxOfficeName}
                  onChange={(e) => onUpdateSdcDraft({ taxOfficeName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-600 block">مرجع الوثيقة</span>
                  <input
                    type="text"
                    required
                    value={sdcDraft.taxDocRef}
                    onChange={(e) => onUpdateSdcDraft({ taxDocRef: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">التاريخ</span>
                  <input
                    type="date"
                    required
                    value={sdcDraft.taxIssuedDate}
                    onChange={(e) => onUpdateSdcDraft({ taxIssuedDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={sdcDraft.hasDebt}
                  onChange={(e) => onUpdateSdcDraft({ hasDebt: e.target.checked })}
                />
                <span>يوجد دين جبائي مثبت</span>
              </label>
              {sdcDraft.hasDebt && (
                <label className="block space-y-1">
                  <span className="text-slate-600">مبلغ الدين الجبائي المثبت (دج)</span>
                  <input
                    type="number"
                    required
                    value={sdcDraft.debtDzd}
                    onChange={(e) => onUpdateSdcDraft({ debtDzd: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
              )}
              <button
                type="submit"
                disabled={!selectedDeposit || Boolean(selectedDeposit.taxDoc)}
                className="w-full py-2 rounded-lg bg-teal-800 text-white font-medium disabled:opacity-40"
              >
                {selectedDeposit?.taxDoc ? 'تم تسجيل وثيقة الضرائب مسبقاً' : 'حفظ وثيقة الوضعية الجبائية'}
              </button>
            </form>

            <div className="space-y-3 border border-slate-200 rounded-lg p-4 bg-slate-50/50">
              <div className="font-semibold text-slate-900">3. تنفيذ التسوية (الحالات الأربع — القسم 3.2)</div>
              {selectedDeposit ? (
                <>
                  {selectedDeposit.taxDoc ? (
                    <div className="p-2.5 bg-white border border-teal-200 rounded text-teal-900 space-y-0.5">
                      <div>
                        الوثيقة: <span className="font-mono-num">{selectedDeposit.taxDoc.documentRef}</span>
                      </div>
                      <div>
                        الدين المثبت: <strong className="font-mono-num">{formatDzd(selectedDeposit.taxDoc.verifiedDebtCentimes)}</strong>
                      </div>
                    </div>
                  ) : previewSettlement ? (
                    <div className="p-2.5 bg-white border border-slate-200 rounded space-y-1">
                      <div>
                        الوديعة: <span className="font-mono-num">{formatDzd(previewSettlement.dep)}</span>
                      </div>
                      <div>
                        صك القباضة المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.taxPaid)}</span>
                      </div>
                      <div>
                        صك رد الزبون المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.refund)}</span>
                      </div>
                      {previewSettlement.unpaid > 0 && (
                        <div className="text-red-700">
                          دين متبقٍ على عاتق الزبون: <span className="font-mono-num">{formatDzd(previewSettlement.unpaid)}</span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  <label className="block space-y-1">
                    <span className="text-slate-600">دفتر صكوك SDC</span>
                    <select
                      value={effectiveBookId}
                      onChange={(e) => onUpdateSdcDraft({ settleBookId: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {activeBooks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.bookLabel} (التالي: {b.nextExpectedNumber})
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    data-testid="execute-sdc-settlement-btn"
                    onClick={handleExecuteSettlement}
                    disabled={selectedDeposit.status === 'settled'}
                    className="w-full py-2 rounded-lg bg-teal-900 text-white font-medium disabled:opacity-40"
                  >
                    {selectedDeposit.status === 'settled'
                      ? selectedDeposit.settlement?.paymentConfirmed
                        ? 'صُرفت الشيكات المثبتة'
                        : 'الشيكات صادرة — بانتظار إثبات الخصم'
                      : 'إصدار صكوك التسوية من SDC'}
                  </button>
                </>
              ) : (
                <div className="text-slate-500">اختر وديعة للمتابعة.</div>
              )}
            </div>
          </div>
        </div>

        {renderChequeBooksSummary()}
        {renderInstrumentsTable()}

        {actionInstrumentId !== null && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldAlert className="w-4 h-4 text-red-700" />
                <span>توثيق {actionTarget === 'rejected' ? 'رفض الصك' : 'إلغاء الصك'} (SDC) بدون حذف</span>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-700">السبب الإلزامي</span>
                <input
                  type="text"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="مثال: بدون رصيد / خطأ مادي في التحرير"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setActionInstrumentId(null)} className="px-3 py-1.5 border rounded-lg">
                  تراجع
                </button>
                <button
                  type="button"
                  onClick={handleLifecycleChange}
                  className="px-3 py-1.5 bg-red-700 text-white rounded-lg font-medium"
                >
                  حفظ الحالة
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // OPN WORKSPACE (Strictly OPN Outgoing Cheques + OPN Books + OPN Register)
  // =========================================================================
  const dossiers = service.getDossiers();
  const effectiveOpnBookId = opnDraft.opnBookId || (activeBooks[0]?.id ? String(activeBooks[0].id) : '');
  const effectiveOpnDossierId = opnDraft.opnDossierId || (dossiers[0]?.id ? String(dossiers[0].id) : '');

  const handleIssueOpnCheque = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.issueOpnOutgoingCheque({
        opnChequeBookId: Number(effectiveOpnBookId),
        opnRole: opnDraft.opnRole,
        dossierId: effectiveOpnDossierId ? Number(effectiveOpnDossierId) : null,
        payeeName: opnDraft.opnPayee,
        amountCentimes: dzdToCentimes(opnDraft.opnAmountDzd),
        issueDate: new Date().toISOString().slice(0, 10),
        supportingDocRef: opnDraft.opnDocRef,
        operatorName,
      });
      onUpdateOpnDraft({ opnPayee: '', opnAmountDzd: '', opnDocRef: '' });
      onRefresh();
      onSuccess(`تم إصدار صك OPN (${opnDraft.opnRole}) بنجاح.`);
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6" data-testid="workspace-instruments-OPN">
      <div>
        <h2 className="text-xl font-bold text-indigo-950">صكوك الصرف وسجل OPN — مساحة المكتب</h2>
        <p className="text-xs text-slate-600 mt-1">
          إصدار صكوك التسجيل والإشهار العقاري ومصاريف تسيير المكتب من دفتر OPN المستقل فقط.
        </p>
      </div>

      <form onSubmit={handleIssueOpnCheque} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
          <Landmark className="w-4 h-4 text-indigo-800" />
          <span>إصدار صك صادر من حساب المكتب (OPN) — تسجيل / إشهار / مصاريف</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <label className="space-y-1">
            <span className="text-slate-600 block">دفتر OPN</span>
            <select
              value={effectiveOpnBookId}
              onChange={(e) => onUpdateOpnDraft({ opnBookId: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {activeBooks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bookLabel} ({b.nextExpectedNumber})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">الغرض</span>
            <select
              value={opnDraft.opnRole}
              onChange={(e) => onUpdateOpnDraft({ opnRole: e.target.value as OpnOutgoingRole })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="REGISTRATION_TAX">حقوق التسجيل</option>
              <option value="PUBLICITY_FEE">رسم الإشهار العقاري</option>
              <option value="OFFICE_EXPENSE">مصاريف تسيير المكتب</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">الملف</span>
            <select
              value={effectiveOpnDossierId}
              onChange={(e) => onUpdateOpnDraft({ opnDossierId: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">بدون ملف (مصاريف مكتب)</option>
              {dossiers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dossierNumber}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">المستفيد</span>
            <input
              type="text"
              required
              value={opnDraft.opnPayee}
              onChange={(e) => onUpdateOpnDraft({ opnPayee: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">المبلغ (دج)</span>
            <input
              type="number"
              required
              value={opnDraft.opnAmountDzd}
              onChange={(e) => onUpdateOpnDraft({ opnAmountDzd: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950">
            إصدار صك OPN
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="text-slate-600 block">المرجع / السند التبريري</span>
            <input
              type="text"
              required
              value={opnDraft.opnDocRef}
              onChange={(e) => onUpdateOpnDraft({ opnDocRef: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
        </div>
      </form>

      {renderChequeBooksSummary()}
      {renderInstrumentsTable()}

      {actionInstrumentId !== null && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldAlert className="w-4 h-4 text-red-700" />
              <span>توثيق {actionTarget === 'rejected' ? 'رفض الصك' : 'إلغاء الصك'} (OPN) بدون حذف</span>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-700">السبب الإلزامي</span>
              <input
                type="text"
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="مثال: بدون رصيد / خطأ مادي في التحرير"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActionInstrumentId(null)} className="px-3 py-1.5 border rounded-lg">
                تراجع
              </button>
              <button
                type="button"
                onClick={handleLifecycleChange}
                className="px-3 py-1.5 bg-red-700 text-white rounded-lg font-medium"
              >
                حفظ الحالة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
