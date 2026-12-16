import React, { useState } from 'react';
import { FileCheck, Landmark, Receipt, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { OpnOutgoingRole } from '../../domain/instruments';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { INSTRUMENT_STATUS_LABELS } from '../types';

interface InstrumentsPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const InstrumentsPage: React.FC<InstrumentsPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const [tabAccount, setTabAccount] = useState<AccountCode>('SDC');
  const instruments = service.getInstruments(tabAccount);
  const deposits = service.getSdcDeposits();
  const dossiers = service.getDossiers();
  const sdcBooks = service.getChequeBooks('SDC').filter((b) => b.status === 'active');
  const opnBooks = service.getChequeBooks('OPN').filter((b) => b.status === 'active');

  // Tax clearance doc form per deposit
  const [selectedDepositId, setSelectedDepositId] = useState<number | null>(
    deposits.find((d) => d.status === 'suspended' && !d.taxDoc)?.id ?? deposits[0]?.id ?? null
  );
  const [taxOfficeName, setTaxOfficeName] = useState('');
  const [taxDocRef, setTaxDocRef] = useState('');
  const [taxIssuedDate, setTaxIssuedDate] = useState('');
  const [hasDebt, setHasDebt] = useState(true);
  const [debtDzd, setDebtDzd] = useState('');
  const [settleBookId, setSettleBookId] = useState<string>(sdcBooks[0]?.id ? String(sdcBooks[0].id) : '');

  // OPN Outgoing cheque issuer
  const [opnBookId, setOpnBookId] = useState<string>(opnBooks[0]?.id ? String(opnBooks[0].id) : '');
  const [opnRole, setOpnRole] = useState<OpnOutgoingRole>('REGISTRATION_TAX');
  const [opnDossierId, setOpnDossierId] = useState<string>(dossiers[0]?.id ? String(dossiers[0].id) : '');
  const [opnPayee, setOpnPayee] = useState('');
  const [opnAmountDzd, setOpnAmountDzd] = useState('');
  const [opnDocRef, setOpnDocRef] = useState('');

  // Lifecycle rejection/cancellation reason
  const [actionInstrumentId, setActionInstrumentId] = useState<number | null>(null);
  const [actionTarget, setActionTarget] = useState<'rejected' | 'cancelled' | 'opposed'>('rejected');
  const [actionReason, setActionReason] = useState('');

  const selectedDeposit = deposits.find((d) => d.id === selectedDepositId) ?? null;

  const previewSettlement = (() => {
    if (!selectedDeposit) return null;
    const dep = selectedDeposit.amountCentimes;
    let debt = 0;
    try {
      debt = hasDebt ? dzdToCentimes(debtDzd) : 0;
      if (hasDebt && debt <= 0) return null;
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
          taxOfficeName,
          documentRef: taxDocRef,
          issuedDate: taxIssuedDate,
          hasDebt,
          verifiedDebtCentimes: hasDebt ? dzdToCentimes(debtDzd || '0') : 0,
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
        sdcChequeBookId: Number(settleBookId),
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

  const handleIssueOpnCheque = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.issueOpnOutgoingCheque({
        opnChequeBookId: Number(opnBookId),
        opnRole,
        dossierId: opnDossierId ? Number(opnDossierId) : null,
        payeeName: opnPayee,
        amountCentimes: dzdToCentimes(opnAmountDzd),
        issueDate: new Date().toISOString().slice(0, 10),
        supportingDocRef: opnDocRef,
        operatorName,
      });
      onRefresh();
      onSuccess(`تم إصدار صك OPN (${opnRole}) بنجاح.`);
    } catch (err) {
      onError(err);
    }
  };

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">الصكوك والتسوية الجبائية (Chèques & Règlement SDC)</h2>
          <p className="text-xs text-slate-600 mt-1">
            دفتران وسجلان منفصلان: تسوية SDC بصك القباضة + صك الرد فقط بعد وثيقة الضرائب، وصرف الرسوم والأتعاب من OPN.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-1 text-xs max-w-full">
          <button
            type="button"
            onClick={() => setTabAccount('SDC')}
            className={`px-3 py-1.5 rounded-md font-medium ${tabAccount === 'SDC' ? 'bg-teal-800 text-white' : 'text-slate-700'}`}
          >
            سجل SDC (ودائع الزبائن)
          </button>
          <button
            type="button"
            onClick={() => setTabAccount('OPN')}
            className={`px-3 py-1.5 rounded-md font-medium ${tabAccount === 'OPN' ? 'bg-indigo-900 text-white' : 'text-slate-700'}`}
          >
            سجل OPN (المكتب والرسوم)
          </button>
        </div>
      </div>

      {/* SDC 2-Cheque Settlement Workspace OR OPN Outgoing Cheque Issuer */}
      {tabAccount === 'SDC' ? (
        <div className="bg-white border border-teal-200 rounded-xl p-5 space-y-5 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
            <FileCheck className="w-4 h-4 text-teal-800" />
            <span>تسوية وديعة SDC: وثيقة الوضعية الجبائية + قاعدة الصكين فقط (القسم 3.2)</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Deposit selector */}
            <div className="space-y-2">
              <div className="font-semibold text-slate-700">1. اختر الوديعة</div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {deposits.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDepositId(d.id)}
                    className={`w-full p-3 text-right hover:bg-slate-50 ${
                      selectedDepositId === d.id ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="flex justify-between font-medium text-slate-900">
                      <span>{d.partyName}</span>
                      <span className="font-mono-num">{formatDzd(d.amountCentimes)}</span>
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      ملف: <span className="font-mono-num">{d.dossierNumber ?? '—'}</span> · الحالة:{' '}
                      <strong>{d.status === 'settled' ? (d.settlement?.paymentConfirmed ? 'صُرفت الشيكات المثبتة' : 'شيكات صادرة — بانتظار إثبات الخصم') : d.status}</strong> · شرط الإفراج:{' '}
                      {d.releaseConditionMet ? 'مستوفى' : 'غير مستوفى'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Tax Clearance Doc form */}
            <form onSubmit={handleRecordTaxDoc} className="space-y-3 border border-slate-200 rounded-lg p-4">
              <div className="font-semibold text-slate-900">2. تسجيل وثيقة الوضعية الجبائية</div>
              <label className="block space-y-1">
                <span className="text-slate-600">قباضة الضرائب المسماة</span>
                <input
                  type="text"
                  required
                  value={taxOfficeName}
                  onChange={(e) => setTaxOfficeName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-600 block">مرجع الوثيقة</span>
                  <input
                    type="text"
                    required
                    value={taxDocRef}
                    onChange={(e) => setTaxDocRef(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">التاريخ</span>
                  <input
                    type="date"
                    required
                    value={taxIssuedDate}
                    onChange={(e) => setTaxIssuedDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={hasDebt} onChange={(e) => setHasDebt(e.target.checked)} />
                <span>يوجد دين جبائي مثبت</span>
              </label>
              {hasDebt && (
                <label className="block space-y-1">
                  <span className="text-slate-600">مبلغ الدين الجبائي المثبت (دج)</span>
                  <input
                    type="number"
                    required
                    value={debtDzd}
                    onChange={(e) => setDebtDzd(e.target.value)}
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

            {/* 4-Case Settlement Execution */}
            <div className="space-y-3 border border-slate-200 rounded-lg p-4 bg-slate-50/50">
              <div className="font-semibold text-slate-900">3. تنفيذ التسوية (الحالات الأربع — القسم 3.2)</div>
              {selectedDeposit ? (
                <>
                  {selectedDeposit.taxDoc ? (
                    <div className="p-2.5 bg-white border border-teal-200 rounded text-teal-900 space-y-0.5">
                      <div>الوثيقة: <span className="font-mono-num">{selectedDeposit.taxDoc.documentRef}</span></div>
                      <div>الدين المثبت: <strong className="font-mono-num">{formatDzd(selectedDeposit.taxDoc.verifiedDebtCentimes)}</strong></div>
                    </div>
                  ) : previewSettlement ? (
                    <div className="p-2.5 bg-white border border-slate-200 rounded space-y-1">
                      <div>الوديعة: <span className="font-mono-num">{formatDzd(previewSettlement.dep)}</span></div>
                      <div>صك القباضة المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.taxPaid)}</span></div>
                      <div>صك رد الزبون المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.refund)}</span></div>
                      {previewSettlement.unpaid > 0 && (
                        <div className="text-red-700">دين متبقٍ على عاتق الزبون: <span className="font-mono-num">{formatDzd(previewSettlement.unpaid)}</span></div>
                      )}
                    </div>
                  ) : null}

                  <label className="block space-y-1">
                    <span className="text-slate-600">دفتر صكوك SDC</span>
                    <select
                      value={settleBookId}
                      onChange={(e) => setSettleBookId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {sdcBooks.map((b) => (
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
                    className="w-full py-2 rounded-lg bg-slate-900 text-white font-medium disabled:opacity-40"
                  >
                    {selectedDeposit.status === 'settled' ? (selectedDeposit.settlement?.paymentConfirmed ? 'صُرفت الشيكات المثبتة' : 'الشيكات صادرة — بانتظار إثبات الخصم') : 'إصدار صكوك التسوية من SDC'}
                  </button>
                </>
              ) : (
                <div className="text-slate-500">اختر وديعة للمتابعة.</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={handleIssueOpnCheque} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
            <Landmark className="w-4 h-4 text-indigo-800" />
            <span>إصدار صك صادر من حساب المكتب (OPN) — تسجيل / إشهار / مصاريف</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <label className="space-y-1">
              <span className="text-slate-600 block">دفتر OPN</span>
              <select
                value={opnBookId}
                onChange={(e) => setOpnBookId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {opnBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bookLabel} ({b.nextExpectedNumber})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الغرض</span>
              <select
                value={opnRole}
                onChange={(e) => setOpnRole(e.target.value as OpnOutgoingRole)}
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
                value={opnDossierId}
                onChange={(e) => setOpnDossierId(e.target.value)}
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
                value={opnPayee}
                onChange={(e) => setOpnPayee(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">المبلغ (دج)</span>
              <input
                type="number"
                required
                value={opnAmountDzd}
                onChange={(e) => setOpnAmountDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-800">
              إصدار صك OPN
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">المرجع / السند التبريري</span>
              <input
                type="text"
                required
                value={opnDocRef}
                onChange={(e) => setOpnDocRef(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>
        </form>
      )}

      {/* Instruments Register Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-slate-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">سجل صكوك حساب {tabAccount} ({instruments.length})</h3>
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

      {actionInstrumentId !== null && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldAlert className="w-4 h-4 text-red-700" />
              <span>توثيق {actionTarget === 'rejected' ? 'رفض الصك' : 'إلغاء الصك'} بدون حذف</span>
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
