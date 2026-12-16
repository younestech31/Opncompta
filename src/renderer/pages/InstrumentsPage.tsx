import React, { useState } from 'react';
import { BookMarked, CalendarClock, FileCheck, Landmark, Lock, Receipt, ShieldAlert } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { OpnOutgoingRole } from '../../domain/instruments';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { SdcExemptionBasis } from '../../domain/sdcSettlement';
import {
  AMOUNT_LAYER_STYLES,
  INSTRUMENT_STATUS_LABELS,
  SDC_DEPOSIT_KIND_LABELS,
  SDC_DEPOSIT_STATUS_LABELS,
} from '../types';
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
      onSuccess('تم تحديث حالة أداة الدفع في السجل الدائم وترحيل القيد العكسي عند الاقتضاء بدون حذف.');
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
            سجل أدوات الدفع لحساب {accountCode} ({instruments.length})
          </h3>
        </div>
        <span className="text-xs text-slate-500">لا تُحذف أي أداة؛ الرفض أو الإلغاء يرحّل قيداً عكسياً ويوثّق السبب</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="p-3 text-right">المرجع الداخلي</th>
              <th className="p-3 text-right">الحساب والطبقة</th>
              <th className="p-3 text-right">الاتجاه والدور</th>
              <th className="p-3 text-right">رقم الصك / المرجع</th>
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
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono-num text-[10px] font-bold ${
                        inst.accountCode === 'SDC'
                          ? 'bg-teal-100 text-teal-900'
                          : 'bg-indigo-100 text-indigo-900'
                      }`}
                    >
                      {inst.accountCode}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                        AMOUNT_LAYER_STYLES[inst.amountLayer.layer] ?? ''
                      }`}
                    >
                      {inst.amountLayer.labelAr}
                    </span>
                  </div>
                </td>
                <td className="p-3 whitespace-nowrap">
                  {inst.direction === 'in'
                    ? `وارد (${inst.kind === 'transfer' ? 'تحويل' : inst.kind === 'electronic' ? 'إلكتروني' : inst.kind === 'cash' ? 'نقد' : 'صك'})`
                    : `صادر (${inst.kind === 'transfer' ? 'تحويل' : 'صك'}) — ${inst.sdcRole ?? inst.opnRole ?? ''}`}
                </td>
                <td className="p-3 whitespace-nowrap">
                  <div className="font-mono-num font-semibold">{inst.instrumentNumber}</div>
                  {inst.externalRef && inst.externalRef !== inst.instrumentNumber && (
                    <div className="text-[11px] text-slate-500 font-mono-num">مرجع: {inst.externalRef}</div>
                  )}
                </td>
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
  // SDC WORKSPACE (Strictly SDC Tax/Milestone Gates + SDC Settlement)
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
        onSuccess('تم تسجيل وثيقة الوضعية الجبائية للوديعة. يمكنك الآن تنفيذ الصرف القانوني من SDC.');
      } catch (err) {
        onError(err);
      }
    };

    const handleRecordTaxFiling = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedDeposit) return;
      try {
        service.recordSdcTaxRequestFiling({
          depositId: selectedDeposit.id,
          taxRequestFiledAt: sdcDraft.filingDate,
          taxRequestReceiptRef: sdcDraft.filingRef,
          contractSignedAt: sdcDraft.contractSignedAt || null,
          operatorName,
        });
        onRefresh();
        onSuccess('تم تسجيل وصل إيداع طلب الوضعية الجبائية (مهلة 7/10/30 يوماً — المادة 256).');
      } catch (err) {
        onError(err);
      }
    };

    const handleRecordExemption = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedDeposit) return;
      try {
        service.recordSdcExemption({
          depositId: selectedDeposit.id,
          exemptionBasis: sdcDraft.exemptionBasis,
          exemptionDocRef: sdcDraft.exemptionDocRef,
          exemptionDocDate: sdcDraft.exemptionDocDate,
          operatorName,
        });
        onRefresh();
        onSuccess('تم توثيق وثيقة الإعفاء أو المستخرج الضريبي المصفّى (المادة 257).');
      } catch (err) {
        onError(err);
      }
    };

    const handleRecordCompanyCapital = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedDeposit) return;
      try {
        service.recordSdcCompanyCapitalMilestone({
          depositId: selectedDeposit.id,
          companyRcRef: sdcDraft.companyRcRef || null,
          companyRcDate: sdcDraft.companyRcRef ? sdcDraft.companyRcDate : null,
          subscribedAt: sdcDraft.subscribedAt || null,
          operatorName,
        });
        onRefresh();
        onSuccess('تم تحديث معالم السجل التجاري / تاريخ الاكتتاب لوديعة رأس مال الشركة.');
      } catch (err) {
        onError(err);
      }
    };

    const handleExecuteSettlement = () => {
      if (!selectedDeposit) return;
      try {
        const res = service.executeSdcSettlement({
          depositId: selectedDeposit.id,
          paymentMethod: sdcDraft.paymentMethod,
          sdcChequeBookId: sdcDraft.paymentMethod === 'cheque' ? Number(effectiveBookId) : null,
          externalRef: sdcDraft.paymentMethod === 'transfer' ? sdcDraft.transferRef : null,
          issueDate: new Date().toISOString().slice(0, 10),
          operatorName,
        });
        onUpdateSdcDraft({ transferRef: '' });
        onRefresh();
        onSuccess(
          `صدرت أدوات الصرف (${res.computation.settlementBasis} · لم يثبت خصم الكشف بعد): قباضة ${formatDzd(
            res.computation.taxDebtPaidCentimes
          )} · صرف المستحق ${formatDzd(res.computation.clientRefundCentimes)}.`
        );
      } catch (err) {
        onError(err);
      }
    };

    const isSelectedDepositLocked =
      selectedDeposit?.depositKind === 'arrhes' || selectedDeposit?.depositKind === 'loan_deposit';
    const isAlreadySettledOrDisbursed =
      selectedDeposit?.status === 'settled' || selectedDeposit?.status === 'disbursed';

    return (
      <div className="space-y-6" data-testid="workspace-instruments-SDC">
        <div>
          <h2 className="text-xl font-bold text-teal-950">الصكوك والتسوية الجبائية وبوابات الصرف — مساحة SDC</h2>
          <p className="text-xs text-slate-600 mt-1">
            صرف ودائع الزبائن وفق البوابات القانونية (المواد 256 و257، ورأس مال ش.ذ.م.م م.567) بصك أو تحويل صادر، ثم إثبات الخصم في كشف SDC.
          </p>
        </div>

        <div className="bg-white border border-teal-200 rounded-xl p-5 space-y-5 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
            <FileCheck className="w-4 h-4 text-teal-800" />
            <span>مسار الوديعة وصرفها من SDC</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* 1. Deposit Picker */}
            <div className="space-y-2">
              <div className="font-semibold text-slate-700">1. اختر الوديعة</div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {deposits.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onUpdateSdcDraft({ selectedDepositId: d.id })}
                    className={`w-full p-3 text-right hover:bg-slate-50 space-y-1 ${
                      effectiveDepositId === d.id ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="flex justify-between items-center gap-2 font-medium text-slate-900">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-900 font-mono-num text-[10px] font-bold">
                          SDC
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                            AMOUNT_LAYER_STYLES[d.amountLayer.layer] ?? ''
                          }`}
                        >
                          {d.amountLayer.labelAr}
                        </span>
                        <span className="truncate">{d.payerPartyName}</span>
                      </div>
                      <span className="font-mono-num shrink-0">{formatDzd(d.amountCentimes)}</span>
                    </div>
                    <div className="text-slate-600 text-[11px]">
                      {SDC_DEPOSIT_KIND_LABELS[d.depositKind] ?? d.depositKind} · المستفيد:{' '}
                      <strong>{d.beneficiaryPartyName}</strong>
                    </div>
                    <div className="text-slate-500 text-[11px]">
                      ملف: <span className="font-mono-num">{d.dossierNumber ?? '—'}</span> · الحالة:{' '}
                      <strong>{SDC_DEPOSIT_STATUS_LABELS[d.status] ?? d.status}</strong> · شرط الإفراج:{' '}
                      {d.releaseConditionMet ? 'مستوفى' : 'غير مستوفى'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Gate Evidence Forms (Tax Doc / Art. 256 / Art. 257 / Art. 567) */}
            <div className="space-y-4">
              {selectedDeposit?.depositKind === 'company_capital' ? (
                <form onSubmit={handleRecordCompanyCapital} className="space-y-3 border border-slate-200 rounded-lg p-4">
                  <div className="font-semibold text-slate-900">2. بوابة رأس مال شركة (م. 567 ق.ت)</div>
                  <p className="text-slate-600">
                    إما القيد في السجل التجاري لدفع المال للمسيّر ({selectedDeposit.beneficiaryPartyName})، أو مرور 6 أشهر من الاكتتاب دون تأسيس لرده للشريك ({selectedDeposit.payerPartyName}).
                  </p>
                  <label className="block space-y-1">
                    <span className="text-slate-600">رقم السجل التجاري (RC)</span>
                    <input
                      type="text"
                      value={sdcDraft.companyRcRef}
                      onChange={(e) => onUpdateSdcDraft({ companyRcRef: e.target.value })}
                      placeholder="RC-16/00-991122"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-slate-600 block">تاريخ السجل التجاري</span>
                      <input
                        type="date"
                        value={sdcDraft.companyRcDate}
                        onChange={(e) => onUpdateSdcDraft({ companyRcDate: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600 block">تاريخ الاكتتاب</span>
                      <input
                        type="date"
                        value={sdcDraft.subscribedAt}
                        onChange={(e) => onUpdateSdcDraft({ subscribedAt: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                      />
                    </label>
                  </div>
                  <button type="submit" className="w-full py-2 rounded-lg bg-teal-800 text-white font-medium">
                    حفظ معالم السجل / الاكتتاب
                  </button>
                </form>
              ) : (
                <>
                  <form onSubmit={handleRecordTaxDoc} className="space-y-3 border border-slate-200 rounded-lg p-4">
                    <div className="font-semibold text-slate-900">2. أ) وثيقة الوضعية الجبائية (قباضة الضرائب)</div>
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
                      disabled={!selectedDeposit || Boolean(selectedDeposit.taxDoc) || isSelectedDepositLocked}
                      className="w-full py-2 rounded-lg bg-teal-800 text-white font-medium disabled:opacity-40"
                    >
                      {selectedDeposit?.taxDoc ? 'تم تسجيل وثيقة الضرائب مسبقاً' : 'حفظ وثيقة الوضعية الجبائية'}
                    </button>
                  </form>

                  {/* Art. 256 filing & Art. 257 exemption */}
                  <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                    <form onSubmit={handleRecordTaxFiling} className="space-y-2">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                        <CalendarClock className="w-3.5 h-3.5 text-teal-800" />
                        <span>ب) إيداع طلب م. 256 (مهلة 30 يوماً)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="date"
                          required
                          value={sdcDraft.filingDate}
                          onChange={(e) => onUpdateSdcDraft({ filingDate: e.target.value })}
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-num"
                        />
                        <input
                          type="text"
                          required
                          value={sdcDraft.filingRef}
                          onChange={(e) => onUpdateSdcDraft({ filingRef: e.target.value })}
                          placeholder="رقم وصل الطلب"
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-num"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!selectedDeposit || isSelectedDepositLocked}
                        className="w-full py-1.5 rounded-lg border border-teal-700 text-teal-900 font-medium hover:bg-teal-50 disabled:opacity-40"
                      >
                        توثيق طلب م. 256
                      </button>
                    </form>

                    <form onSubmit={handleRecordExemption} className="pt-3 border-t border-slate-200 space-y-2">
                      <div className="font-semibold text-slate-900">ج) إعفاء م. 257 / مستخرج VEFA مصفّى ≤ 3 أشهر</div>
                      <select
                        value={sdcDraft.exemptionBasis}
                        onChange={(e) => onUpdateSdcDraft({ exemptionBasis: e.target.value as SdcExemptionBasis })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="VEFA_CLEAN_TAX_EXTRACT_3M">مستخرج ضريبي مصفّى للمرقي ≤ 3 أشهر (VEFA)</option>
                        <option value="SUBSIDIZED_HOUSING">سكن مدعّم / ترقوي مدعّم (LPA / LSP / AADL)</option>
                        <option value="BANK_MURABAHA">تمويل مرابحة بنكية</option>
                        <option value="OTHER_STATUTORY">إعفاء تشريعي آخر (م. 257)</option>
                      </select>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          value={sdcDraft.exemptionDocRef}
                          onChange={(e) => onUpdateSdcDraft({ exemptionDocRef: e.target.value })}
                          placeholder="مرجع الوثيقة / المستخرج"
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-num"
                        />
                        <input
                          type="date"
                          required
                          value={sdcDraft.exemptionDocDate}
                          onChange={(e) => onUpdateSdcDraft({ exemptionDocDate: e.target.value })}
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono-num"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!selectedDeposit || isSelectedDepositLocked}
                        className="w-full py-1.5 rounded-lg border border-teal-700 text-teal-900 font-medium hover:bg-teal-50 disabled:opacity-40"
                      >
                        توثيق إعفاء / مستخرج المادة 257
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>

            {/* 3. Execution Panel */}
            <div className="space-y-3 border border-slate-200 rounded-lg p-4 bg-slate-50/50">
              <div className="font-semibold text-slate-900">3. تنفيذ الصرف من SDC (صك أو تحويل صادر)</div>
              {selectedDeposit ? (
                <>
                  <div className="p-2.5 bg-white border border-slate-200 rounded space-y-1">
                    <div>
                      المودِع (Payer): <strong>{selectedDeposit.payerPartyName}</strong>
                    </div>
                    <div>
                      المستفيد (Bénéficiaire): <strong>{selectedDeposit.beneficiaryPartyName}</strong>
                    </div>
                    {selectedDeposit.taxRequestFiledAt && (
                      <div>
                        طلب م.256: <span className="font-mono-num">{selectedDeposit.taxRequestFiledAt}</span> (
                        {selectedDeposit.taxRequestReceiptRef ?? '—'})
                      </div>
                    )}
                    {selectedDeposit.exemptionBasis && (
                      <div className="text-teal-900">
                        إعفاء م.257: {selectedDeposit.exemptionBasis} — {selectedDeposit.exemptionDocRef} (
                        <span className="font-mono-num">{selectedDeposit.exemptionDocDate}</span>)
                      </div>
                    )}
                  </div>

                  {isSelectedDepositLocked ? (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2">
                      <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-800" />
                      <div>
                        {selectedDeposit.depositKind === 'arrhes'
                          ? 'صرف وديعة العربون / تسبيق الوعد (arrhes) موقوف في هذا الإصدار بانتظار تأكيد شروطه.'
                          : 'مال القرض (loan_deposit) محبوس على SDC؛ صرف البائع أو المرتهن مغلق بقرار المكتب.'}
                      </div>
                    </div>
                  ) : selectedDeposit.taxDoc ? (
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
                        صرف القباضة المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.taxPaid)}</span>
                      </div>
                      <div>
                        صرف للمستفيد المتوقع: <span className="font-mono-num">{formatDzd(previewSettlement.refund)}</span>
                      </div>
                      {previewSettlement.unpaid > 0 && (
                        <div className="text-red-700">
                          دين متبقٍ على عاتق الزبون: <span className="font-mono-num">{formatDzd(previewSettlement.unpaid)}</span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  <label className="block space-y-1">
                    <span className="text-slate-600">أداة الصرف الصادر من SDC</span>
                    <select
                      value={sdcDraft.paymentMethod}
                      onChange={(e) => onUpdateSdcDraft({ paymentMethod: e.target.value as 'cheque' | 'transfer' })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="cheque">شيك مسطّر من دفتر SDC</option>
                      <option value="transfer">تحويل خزينة صادر (لا يستهلك رقم شيك)</option>
                    </select>
                  </label>

                  {sdcDraft.paymentMethod === 'cheque' ? (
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
                  ) : (
                    <label className="block space-y-1">
                      <span className="text-slate-600">مرجع أمر التحويل الصادر من SDC</span>
                      <input
                        type="text"
                        data-testid="sdc-transfer-ref-input"
                        value={sdcDraft.transferRef}
                        onChange={(e) => onUpdateSdcDraft({ transferRef: e.target.value })}
                        placeholder="OV-SDC-2026-01"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-num"
                      />
                    </label>
                  )}

                  <button
                    type="button"
                    data-testid="execute-sdc-settlement-btn"
                    onClick={handleExecuteSettlement}
                    disabled={isAlreadySettledOrDisbursed || isSelectedDepositLocked}
                    className="w-full py-2 rounded-lg bg-teal-900 text-white font-medium disabled:opacity-40"
                  >
                    {selectedDeposit.status === 'settled'
                      ? 'صُرفت وثبت خصمها في كشف SDC'
                      : selectedDeposit.status === 'disbursed'
                      ? 'أُصدرت أدوات الصرف — بانتظار خصم كشف SDC'
                      : sdcDraft.paymentMethod === 'transfer'
                      ? 'إصدار تحويل التسوية من SDC'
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
                <span>توثيق {actionTarget === 'rejected' ? 'رفض الأداة' : 'إلغاء الأداة'} (SDC) بدون حذف</span>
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
  // OPN WORKSPACE (Strictly OPN Outgoing Cheques/Transfers + OPN Books + OPN Register)
  // =========================================================================
  const dossiers = service.getDossiers();
  const effectiveOpnBookId = opnDraft.opnBookId || (activeBooks[0]?.id ? String(activeBooks[0].id) : '');
  const effectiveOpnDossierId = opnDraft.opnDossierId || (dossiers[0]?.id ? String(dossiers[0].id) : '');

  const handleIssueOpnCheque = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.issueOpnOutgoingCheque({
        paymentMethod: opnDraft.opnPaymentMethod,
        opnChequeBookId: opnDraft.opnPaymentMethod === 'cheque' ? Number(effectiveOpnBookId) : null,
        externalRef: opnDraft.opnPaymentMethod === 'transfer' ? opnDraft.opnExternalRef : null,
        opnRole: opnDraft.opnRole,
        dossierId: effectiveOpnDossierId ? Number(effectiveOpnDossierId) : null,
        payeeName: opnDraft.opnPayee,
        amountCentimes: dzdToCentimes(opnDraft.opnAmountDzd),
        issueDate: new Date().toISOString().slice(0, 10),
        supportingDocRef: opnDraft.opnDocRef,
        operatorName,
      });
      onUpdateOpnDraft({ opnPayee: '', opnAmountDzd: '', opnDocRef: '', opnExternalRef: '' });
      onRefresh();
      onSuccess(
        opnDraft.opnPaymentMethod === 'transfer'
          ? `تم إصدار تحويل OPN (${opnDraft.opnRole}) دون استهلاك رقم شيك.`
          : `تم إصدار صك OPN (${opnDraft.opnRole}) بنجاح.`
      );
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6" data-testid="workspace-instruments-OPN">
      <div>
        <h2 className="text-xl font-bold text-indigo-950">صكوك وتحويلات الصرف وسجل OPN — مساحة المكتب</h2>
        <p className="text-xs text-slate-600 mt-1">
          إصدار صكوك أو تحويلات التسجيل والإشهار العقاري ومصاريف تسيير المكتب من حساب OPN المستقل فقط.
        </p>
      </div>

      <form onSubmit={handleIssueOpnCheque} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
          <Landmark className="w-4 h-4 text-indigo-800" />
          <span>إصدار أداة صرف من حساب المكتب (OPN) — تسجيل / إشهار / مصاريف</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <label className="space-y-1">
            <span className="text-slate-600 block">أداة الصرف</span>
            <select
              value={opnDraft.opnPaymentMethod}
              onChange={(e) => onUpdateOpnDraft({ opnPaymentMethod: e.target.value as 'cheque' | 'transfer' })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="cheque">صك من دفتر OPN</option>
              <option value="transfer">تحويل صادر (بدون شيك)</option>
            </select>
          </label>
          {opnDraft.opnPaymentMethod === 'cheque' ? (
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
          ) : (
            <label className="space-y-1">
              <span className="text-slate-600 block">مرجع التحويل الصادر</span>
              <input
                type="text"
                required
                value={opnDraft.opnExternalRef}
                onChange={(e) => onUpdateOpnDraft({ opnExternalRef: e.target.value })}
                placeholder="OV-OPN-2026-09"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          )}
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
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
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
          <div className="md:col-span-2 flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950">
              {opnDraft.opnPaymentMethod === 'transfer' ? 'إصدار تحويل OPN' : 'إصدار صك OPN'}
            </button>
          </div>
        </div>
      </form>

      {renderChequeBooksSummary()}
      {renderInstrumentsTable()}

      {actionInstrumentId !== null && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldAlert className="w-4 h-4 text-red-700" />
              <span>توثيق {actionTarget === 'rejected' ? 'رفض الأداة' : 'إلغاء الأداة'} (OPN) بدون حذف</span>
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

