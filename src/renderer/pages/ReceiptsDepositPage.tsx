import React, { useState } from 'react';
import { Eye, FilePlus2, Printer, RotateCcw } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { InstrumentKind } from '../../domain/instruments';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { ReceiptStatus } from '../../domain/receipt';
import { TaxProfile } from '../../domain/tariffs';
import { buildPrintableReceiptHtml, ReceiptPrintTemplate } from '../components/ReceiptPrintTemplate';
import { INSTRUMENT_STATUS_LABELS } from '../types';

interface ReceiptsDepositPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const ReceiptsDepositPage: React.FC<ReceiptsDepositPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const office = service.getOfficeConfig();
  const accounts = service.getTreasuryAccounts();
  const parties = service.getParties();
  const dossiers = service.getDossiers();
  const books = service.getChequeBooks('OPN').filter((b) => b.status === 'active');
  const instruments = service.getInstruments();
  const receipts = service.getOpnReceipts();

  // Intake form state
  const [accountCode, setAccountCode] = useState<AccountCode>('SDC');
  const [kind, setKind] = useState<InstrumentKind>('bank_cheque');
  const [sdcDepositKind, setSdcDepositKind] = useState<string>('contract_deposit');
  const [opnTarget, setOpnTarget] = useState<'OPN_TAX_PROVISIONS' | 'OPN_ART6_ADVANCES' | 'OPN_FEES_EARNED'>('OPN_TAX_PROVISIONS');
  const [dossierId, setDossierId] = useState<string>(dossiers[0]?.id ? String(dossiers[0].id) : '');
  const [partyId, setPartyId] = useState<string>(parties[0]?.id ? String(parties[0].id) : '');
  const [instrumentNumber, setInstrumentNumber] = useState('');
  const [drawerBank, setDrawerBank] = useState('البنك الوطني الجزائري BNA');
  const [amountDzd, setAmountDzd] = useState('250000');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [isMixed, setIsMixed] = useState(false);

  // Deposit slip state
  const [slipAccount, setSlipAccount] = useState<AccountCode>('SDC');
  const [slipNumber, setSlipNumber] = useState(`SLIP-${new Date().toISOString().slice(0, 10)}-${Math.floor(Math.random() * 900 + 100)}`);
  const [selectedForSlip, setSelectedForSlip] = useState<number[]>([]);

  // OPN Receipt creation state
  const [recNumber, setRecNumber] = useState(`REC-OPN-${Date.now().toString().slice(-6)}`);
  const [recStatus, setRecStatus] = useState<ReceiptStatus>('draft');
  const [recDossierId, setRecDossierId] = useState<string>(dossiers[0]?.id ? String(dossiers[0].id) : '');
  const [recPartyId, setRecPartyId] = useState<string>(parties[0]?.id ? String(parties[0].id) : '');
  const [recActType, setRecActType] = useState('vente_ancien');
  const [recTaxProfile, setRecTaxProfile] = useState<TaxProfile>('ancien');
  const [recPrixDzd, setRecPrixDzd] = useState('2000000');
  const [recDisbDzd, setRecDisbDzd] = useState('0');
  const [recPaidCash, setRecPaidCash] = useState(false);
  const [recIsArt6, setRecIsArt6] = useState(false);
  const [previewReceiptId, setPreviewReceiptId] = useState<number | null>(null);

  // OPN_PROVISION_REFUND state
  const [refundDossierId, setRefundDossierId] = useState<string>(dossiers[0]?.id ? String(dossiers[0].id) : '');
  const [refundBookId, setRefundBookId] = useState<string>(books[0]?.id ? String(books[0].id) : '');
  const [refundPayee, setRefundPayee] = useState(parties[0]?.fullName ?? '');
  const [refundAmountDzd, setRefundAmountDzd] = useState('10000');
  const [refundDocRef, setRefundDocRef] = useState('ANNUL-ART6-2026');

  const depositable = instruments.filter(
    (i) => i.accountCode === slipAccount && i.direction === 'in' && (i.status === 'recorded' || i.status === 'in_hand' || i.status === 'rejected')
  );

  const refundBalance = refundDossierId ? service.getOpnProvisionBalanceForDossier(Number(refundDossierId)) : null;

  const handleRecordIncoming = (e: React.FormEvent) => {
    e.preventDefault();
    const party = parties.find((p) => p.id === Number(partyId));
    try {
      service.recordIncomingInstrument({
        accountCode,
        kind,
        dossierId: dossierId ? Number(dossierId) : null,
        partyId: Number(partyId),
        sdcDepositKind: accountCode === 'SDC' ? sdcDepositKind : undefined,
        opnIntakeTarget: accountCode === 'OPN' ? opnTarget : undefined,
        instrumentNumber: instrumentNumber || `${kind.toUpperCase()}-${Date.now().toString().slice(-4)}`,
        drawerBank,
        drawerName: party?.fullName ?? 'الزبون',
        payeeName: office?.notaryName ?? 'الموثق',
        originZone: 'DZ',
        amountCentimes: dzdToCentimes(amountDzd),
        issueDate,
        isMixedDepositAndFee: isMixed,
        markInHandImmediately: true,
        operatorName,
      });
      setInstrumentNumber('');
      onRefresh();
      onSuccess(`تم تسجيل الصك الوارد على حساب ${accountCode} (تذكير: لم يُعدّ محصّلاً بعد).`);
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateSlip = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.createDepositSlipAndDeposit({
        accountCode: slipAccount,
        slipNumber,
        depositedAt: new Date().toISOString().slice(0, 10),
        instrumentIds: selectedForSlip,
        opnIntakeTarget: slipAccount === 'OPN' ? opnTarget : undefined,
        operatorName,
      });
      setSelectedForSlip([]);
      setSlipNumber(`SLIP-${slipAccount}-${Date.now().toString().slice(-4)}`);
      onRefresh();
      onSuccess(`تم إنشاء قسيمة إيداع ${slipAccount} وترحيل قيد الإيداع قيد التحصيل.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = service.createOpnReceipt({
        receiptNumber: recNumber,
        requestedStatus: recStatus,
        dossierId: recDossierId ? Number(recDossierId) : null,
        payerPartyId: Number(recPartyId),
        actType: recActType,
        taxProfile: recTaxProfile,
        prixDeclareCentimes: dzdToCentimes(recPrixDzd),
        clientDisbursementsCentimes: dzdToCentimes(recDisbDzd || '0'),
        paidByCash: recPaidCash,
        isArt6Advance: recIsArt6,
        operatorName,
      });
      setRecNumber(`REC-OPN-${Date.now().toString().slice(-6)}`);
      setPreviewReceiptId(res.receiptId);
      onRefresh();
      onSuccess(`تم إصدار وصل OPN (${res.receipt.receiptStatus === 'draft' ? 'مسودة' : 'نهائي'}) بثلاثة أقسام إلزامية.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleIssueOpnRefund = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.issueOpnOutgoingCheque({
        opnChequeBookId: Number(refundBookId),
        opnRole: 'OPN_PROVISION_REFUND',
        dossierId: refundDossierId ? Number(refundDossierId) : null,
        payeeName: refundPayee,
        amountCentimes: dzdToCentimes(refundAmountDzd),
        issueDate: new Date().toISOString().slice(0, 10),
        supportingDocRef: refundDocRef,
        operatorName,
      });
      onRefresh();
      onSuccess('تم إصدار صك استرداد فائض مؤونة OPN (OPN_PROVISION_REFUND) بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handlePrintReceipt = async (r: (typeof receipts)[number]) => {
    const newCount = service.incrementReceiptPrintCount(r.id);
    onRefresh();
    const opnAccNo = accounts.find((a) => a.code === 'OPN')?.accountNumber ?? '';
    if (window.notaryElectron?.isElectron) {
      const html = buildPrintableReceiptHtml({
        receiptNumber: r.receiptNumber,
        notaryName: office?.notaryName ?? '',
        officeAddress: office?.officeAddress ?? '',
        wilayaTreasury: office?.wilayaTreasury ?? '',
        opnAccountNumber: opnAccNo,
        payerName: r.payerName,
        dossierNumber: r.dossierNumber,
        issuedAt: r.issuedAt,
        operatorName,
        printCount: newCount - 1,
        model: r.model,
      });
      await window.notaryElectron.printHtmlToPdf(html, `${r.receiptNumber}.pdf`);
      return;
    }
    window.print();
  };

  const activePreviewReceipt = receipts.find((r) => r.id === previewReceiptId) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">القبض والودائع والوصولات (Encaissements & Reçus OPN)</h2>
        <p className="text-xs text-slate-600 mt-1">
          اختر الحساب أولاً: إما وديعة زبون على SDC (صك/تحويل فقط) أو رسوم/أتعاب على OPN. كل محاولة مخالفة تُرفض وتُدوّن في السجل.
        </p>
      </div>

      {/* Account-First Incoming Instrument Form + Deposit Slip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleRecordIncoming} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-slate-900">1. تسجيل وسيلة دفع واردة (اختيار الحساب إلزامي أولاً)</h3>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="select-account-SDC"
              onClick={() => setAccountCode('SDC')}
              className={`p-3 rounded-lg border text-right ${
                accountCode === 'SDC'
                  ? 'border-teal-600 bg-teal-50 text-teal-950 font-bold'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <div>حساب ودائع الزبائن (SDC)</div>
              <div className="text-[11px] font-normal mt-0.5">وديعة عقد / عربون — يمنع النقد والرسوم</div>
            </button>
            <button
              type="button"
              data-testid="select-account-OPN"
              onClick={() => setAccountCode('OPN')}
              className={`p-3 rounded-lg border text-right ${
                accountCode === 'OPN'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-bold'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <div>حساب المكتب (OPN)</div>
              <div className="text-[11px] font-normal mt-0.5">حقوق التسجيل، الإشهار، الأتعاب، التسبيق</div>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">نوع الوسيلة</span>
              <select
                value={kind}
                data-testid="incoming-kind-select"
                onChange={(e) => setKind(e.target.value as InstrumentKind)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="bank_cheque">شيك بنكي مسطّر (Chèque de banque)</option>
                <option value="personal_cheque">شيك عادي مسطّر (Chèque barré)</option>
                <option value="transfer">تحويل بنكي / بريدي (Virement)</option>
                <option value="cash">نقداً (Espèces)</option>
              </select>
            </label>

            {accountCode === 'SDC' ? (
              <label className="space-y-1">
                <span className="text-slate-600 block">طبيعة وديعة SDC</span>
                <select
                  value={sdcDepositKind}
                  onChange={(e) => setSdcDepositKind(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="contract_deposit">وديعة ثمن / عقد (Dépôt contrat)</option>
                  <option value="arrhes">عربون / تسبيق (Arrhes)</option>
                  <option value="loan_deposit">وديعة قرض (Dépôt prêt)</option>
                  <option value="sequestre">حراسة قضائية (4.7 — محظورة v1)</option>
                </select>
              </label>
            ) : (
              <label className="space-y-1">
                <span className="text-slate-600 block">وجهة OPN</span>
                <select
                  value={opnTarget}
                  onChange={(e) => setOpnTarget(e.target.value as typeof opnTarget)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="OPN_TAX_PROVISIONS">مؤونة حقوق التسجيل والإشهار</option>
                  <option value="OPN_ART6_ADVANCES">تسبيق مصاريف وأتعاب (المادة 6)</option>
                  <option value="OPN_FEES_EARNED">أتعاب مستحقة (Honoraires + TVA)</option>
                </select>
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف</span>
              <select
                value={dossierId}
                onChange={(e) => setDossierId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">بدون ملف حالياً</option>
                {dossiers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dossierNumber}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الدافع / المودع</span>
              <select
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم الصك / المرجع</span>
              <input
                type="text"
                value={instrumentNumber}
                onChange={(e) => setInstrumentNumber(e.target.value)}
                placeholder="BNA-102930"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">المبلغ (دج)</span>
              <input
                type="number"
                required
                value={amountDzd}
                onChange={(e) => setAmountDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">تاريخ الإصدار</span>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-slate-700">
              <input type="checkbox" checked={isMixed} onChange={(e) => setIsMixed(e.target.checked)} />
              <span>محاولة صك مدمج (وديعة + أتعاب معاً — يُرفض تلقائياً)</span>
            </label>
            <button
              type="submit"
              data-testid="submit-incoming-instrument"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
            >
              تسجيل وسيلة الدفع ({accountCode})
            </button>
          </div>
        </form>

        {/* Deposit Slip Form */}
        <form onSubmit={handleCreateSlip} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-slate-900">2. إعداد قسيمة إيداع للخزينة (Bordereau de remise)</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">حساب القسيمة</span>
              <select
                value={slipAccount}
                onChange={(e) => {
                  setSlipAccount(e.target.value as AccountCode);
                  setSelectedForSlip([]);
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="SDC">قسيمة إيداع SDC</option>
                <option value="OPN">قسيمة إيداع OPN</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم القسيمة</span>
              <input
                type="text"
                required
                value={slipNumber}
                onChange={(e) => setSlipNumber(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>

          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-44 overflow-y-auto">
            {depositable.length === 0 ? (
              <div className="p-3 text-slate-500">لا توجد صكوك في اليد جاهزة للإيداع في حساب {slipAccount}.</div>
            ) : (
              depositable.map((i) => (
                <label key={i.id} className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedForSlip.includes(i.id)}
                      onChange={(e) =>
                        setSelectedForSlip((prev) =>
                          e.target.checked ? [...prev, i.id] : prev.filter((x) => x !== i.id)
                        )
                      }
                    />
                    <span className="font-mono-num font-semibold">{i.instrumentNumber}</span>
                    <span className="text-slate-600">{i.drawerName}</span>
                    <span className="text-slate-400">({INSTRUMENT_STATUS_LABELS[i.status] ?? i.status})</span>
                  </div>
                  <span className="font-mono-num font-medium">{formatDzd(i.amountCentimes)}</span>
                </label>
              ))
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
            >
              ترحيل قسيمة الإيداع ({selectedForSlip.length})
            </button>
          </div>
        </form>
      </div>

      {/* OPN 3-Section Itemized Receipt + OPN_PROVISION_REFUND */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleCreateReceipt} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FilePlus2 className="w-4 h-4 text-indigo-800" />
            <span>3. إصدار وصل قبض OPN بثلاثة أقسام (المرسوم 08-243 م. 7)</span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم الوصل</span>
              <input
                type="text"
                required
                value={recNumber}
                onChange={(e) => setRecNumber(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الوضعية المطلوبة</span>
              <select
                value={recStatus}
                data-testid="receipt-status-select"
                onChange={(e) => setRecStatus(e.target.value as ReceiptStatus)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="draft">مسودة (Brouillon)</option>
                <option value="final">نهائي (Final — يُمنع مع CONFIG_TODO)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الدافع</span>
              <select
                value={recPartyId}
                onChange={(e) => setRecPartyId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف</span>
              <select
                value={recDossierId}
                onChange={(e) => setRecDossierId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">بدون ملف</option>
                {dossiers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dossierNumber}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">نوع العقد (شطور الأتعاب)</span>
              <select
                value={recActType}
                onChange={(e) => setRecActType(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="vente_ancien">بيع عقار قديم</option>
                <option value="vefa">VEFA</option>
                <option value="donation">هبة</option>
                <option value="hypotheque">رهن رسمي</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">النظام الجبائي</span>
              <select
                value={recTaxProfile}
                onChange={(e) => setRecTaxProfile(e.target.value as TaxProfile)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="ancien">عادي (5% + 1%)</option>
                <option value="vefa">VEFA</option>
                <option value="promesse">وعد بالبيع (2.5%)</option>
                <option value="social">سكن اجتماعي</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الوعاء / الثمن (دج)</span>
              <input
                type="number"
                required
                value={recPrixDzd}
                onChange={(e) => setRecPrixDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مصاريف ملحقة بسند (دج)</span>
              <input
                type="number"
                required
                value={recDisbDzd}
                onChange={(e) => setRecDisbDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={recIsArt6} onChange={(e) => setRecIsArt6(e.target.checked)} />
                <span>تسبيق المادة 6</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={recPaidCash} onChange={(e) => setRecPaidCash(e.target.checked)} />
                <span>دفع نقدي</span>
              </label>
            </div>
            <button
              type="submit"
              data-testid="submit-create-receipt"
              className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-800"
            >
              إنشاء الوصل
            </button>
          </div>
        </form>

        {/* OPN_PROVISION_REFUND Card */}
        <form onSubmit={handleIssueOpnRefund} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <RotateCcw className="w-4 h-4 text-indigo-800" />
            <span>4. استرداد فائض مؤونة أو تسبيق م. 6 من OPN (OPN_PROVISION_REFUND)</span>
          </div>
          <p className="text-slate-600 leading-relaxed">
            مستقل تماماً عن رد ودائع SDC ولا يمسها أبداً. السقف المتاح للاسترداد مقيد بمجموع المؤونات المحصّلة على OPN لنفس الملف.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف المعني</span>
              <select
                value={refundDossierId}
                onChange={(e) => setRefundDossierId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {dossiers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dossierNumber}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">دفتر صكوك OPN</span>
              <select
                value={refundBookId}
                onChange={(e) => setRefundBookId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bookLabel} (التالي: {b.nextExpectedNumber})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {refundBalance && (
            <div className="p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-lg flex flex-wrap justify-between gap-2">
              <span>المحصّل على OPN للملف: <strong className="font-mono-num">{formatDzd(refundBalance.collectedClearedCentimes)}</strong></span>
              <span>المتاح للاسترداد: <strong className="font-mono-num text-indigo-900">{formatDzd(refundBalance.remainingRefundableCentimes)}</strong></span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">المستفيد</span>
              <input
                type="text"
                required
                value={refundPayee}
                onChange={(e) => setRefundPayee(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مبلغ الاسترداد (دج)</span>
              <input
                type="number"
                required
                value={refundAmountDzd}
                onChange={(e) => setRefundAmountDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مرجع السند</span>
              <input
                type="text"
                required
                value={refundDocRef}
                onChange={(e) => setRefundDocRef(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800">
              إصدار صك استرداد مؤونة OPN
            </button>
          </div>
        </form>
      </div>

      {/* Issued OPN Receipts Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">سجل وصولات OPN الصادرة ({receipts.length})</h3>
          <span className="text-xs text-slate-500">الأصل + نسخ مطبوعة مدموغة بـ COPIE</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3 text-right">رقم الوصل</th>
                <th className="p-3 text-right">الدافع</th>
                <th className="p-3 text-right">الملف</th>
                <th className="p-3 text-right">الحالة</th>
                <th className="p-3 text-left">المجموع</th>
                <th className="p-3 text-right">معاينة وطباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {receipts.map((r) => (
                <tr key={r.id}>
                  <td className="p-3 font-mono-num font-semibold text-slate-900">{r.receiptNumber}</td>
                  <td className="p-3">{r.payerName}</td>
                  <td className="p-3 font-mono-num">{r.dossierNumber ?? '—'}</td>
                  <td className="p-3">
                    <span className={r.receiptStatus === 'draft' ? 'text-amber-800 font-medium' : 'text-teal-800 font-medium'}>
                      {r.receiptStatus === 'draft' ? 'مسودة (CONFIG_TODO)' : 'نهائي'}
                    </span>
                  </td>
                  <td className="p-3 text-left font-mono-num font-semibold">{formatDzd(r.totalCentimes)}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewReceiptId(r.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100"
                      >
                        <Eye className="w-3 h-3" /> عرض
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePrintReceipt(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800"
                      >
                        <Printer className="w-3 h-3" /> طباعة ({r.printCount})
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {activePreviewReceipt && (
        <ReceiptPrintTemplate
          receiptNumber={activePreviewReceipt.receiptNumber}
          notaryName={office?.notaryName ?? ''}
          officeAddress={office?.officeAddress ?? ''}
          wilayaTreasury={office?.wilayaTreasury ?? ''}
          opnAccountNumber={accounts.find((a) => a.code === 'OPN')?.accountNumber ?? ''}
          payerName={activePreviewReceipt.payerName}
          dossierNumber={activePreviewReceipt.dossierNumber}
          issuedAt={activePreviewReceipt.issuedAt}
          operatorName={activePreviewReceipt.operatorName}
          printCount={activePreviewReceipt.printCount}
          model={activePreviewReceipt.model}
          onPrint={() => void handlePrintReceipt(activePreviewReceipt)}
          onClose={() => setPreviewReceiptId(null)}
        />
      )}
    </div>
  );
};
