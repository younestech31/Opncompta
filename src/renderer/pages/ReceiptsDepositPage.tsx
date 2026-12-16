import React, { useState } from 'react';
import { AlertTriangle, Eye, FilePlus2, Printer, RotateCcw, ShieldBan } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import {
  evaluateIncomingCashWarnings,
  InstrumentKind,
  isDirectStatementKind,
} from '../../domain/instruments';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { ReceiptStatus } from '../../domain/receipt';
import { TaxProfile } from '../../domain/tariffs';
import { ReceiptPrintTemplate } from '../components/ReceiptPrintTemplate';
import {
  AMOUNT_LAYER_STYLES,
  INSTRUMENT_KIND_LABELS,
  INSTRUMENT_STATUS_LABELS,
  SDC_DEPOSIT_KIND_LABELS,
} from '../types';
import {
  OpnReceiptDraft,
  SdcIncomingKind,
  SdcReceiptDraft,
} from '../workspace/ledgerWorkspace';

interface ReceiptsDepositPageProps {
  service: NotaryService;
  accountCode: AccountCode;
  operatorName: string;
  sdcDraft: SdcReceiptDraft;
  onUpdateSdcDraft: (patch: Partial<SdcReceiptDraft>) => void;
  opnDraft: OpnReceiptDraft;
  onUpdateOpnDraft: (patch: Partial<OpnReceiptDraft>) => void;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

function safeDzdToCentimes(val: string): number {
  try {
    return val.trim() ? dzdToCentimes(val) : 0;
  } catch {
    return 0;
  }
}

export const ReceiptsDepositPage: React.FC<ReceiptsDepositPageProps> = ({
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
  const office = service.getOfficeConfig();
  const accounts = service.getTreasuryAccounts();
  const parties = service.getParties();
  const dossiers = service.getDossiers();
  const tariff = service.getTariffVersion();
  const instruments = service.getInstruments(accountCode);

  const defaultDossierId = dossiers[0]?.id ? String(dossiers[0].id) : '';
  const defaultPartyId = parties[0]?.id ? String(parties[0].id) : '';
  const defaultPartyName = parties[0]?.fullName ?? '';

  const [previewReceiptId, setPreviewReceiptId] = useState<number | null>(null);

  const handlePrintReceipt = () => {
    onError(
      new Error('طباعة الوصولات متوقفة مؤقتاً: يجب أولاً توفير محرك وثائق مستقل وأرشفة ثابتة مختبرة. المعاينة ليست وثيقة رسمية.')
    );
  };

  // =========================================================================
  // SDC WORKSPACE (Strictly SDC Intake + SDC Deposit Slip — zero OPN forms)
  // =========================================================================
  if (accountCode === 'SDC') {
    const effectiveDossierId = sdcDraft.dossierId || defaultDossierId;
    const selectedDossier = dossiers.find((d) => d.id === Number(effectiveDossierId));
    const effectivePartyId = sdcDraft.partyId || defaultPartyId;
    const promoterSummaries = service.getPromoterSummaries();
    const promoterProjects = service.getPromoterProjects();
    const promoterEligible =
      selectedDossier?.dossierType !== 'vente_ancien' &&
      sdcDraft.sdcDepositKind !== 'price_fifth' &&
      sdcDraft.sdcDepositKind !== 'arrhes';
    const selectedPromoterProjects = sdcDraft.promoterPartyId
      ? promoterProjects.filter((pr) => pr.promoterPartyId === Number(sdcDraft.promoterPartyId))
      : [];

    const autoBeneficiaryPartyId = (() => {
      if (sdcDraft.beneficiaryPartyId) return sdcDraft.beneficiaryPartyId;
      const roleNeeded =
        sdcDraft.sdcDepositKind === 'company_capital'
          ? 'manager'
          : sdcDraft.sdcDepositKind === 'vefa_installment'
          ? 'promoter'
          : sdcDraft.sdcDepositKind === 'price_fifth' || sdcDraft.sdcDepositKind === 'contract_deposit'
          ? 'seller'
          : null;
      const matched = roleNeeded
        ? selectedDossier?.parties.find((dp) => dp.role === roleNeeded)
        : undefined;
      return matched ? String(matched.partyId) : effectivePartyId;
    })();

    const sdcDirectStatement = isDirectStatementKind(sdcDraft.kind);
    const sdcCashBanned =
      sdcDraft.kind === 'cash' &&
      (selectedDossier?.dossierType === 'vente_ancien' ||
        selectedDossier?.dossierType === 'vente_vehicule' ||
        selectedDossier?.dossierType === 'vefa' ||
        sdcDraft.sdcDepositKind === 'price_fifth');
    const sdcCashWarnings = evaluateIncomingCashWarnings({
      accountCode: 'SDC',
      kind: sdcDraft.kind,
      dossierType: selectedDossier?.dossierType ?? null,
      sdcDepositKind: sdcDraft.sdcDepositKind,
      amountCentimes: safeDzdToCentimes(sdcDraft.amountDzd),
      cashCeilingCentimes: tariff.cashCeilingCentimes,
    });

    // Direct transfers and electronic payments skip deposit slips and clear directly against statements
    const depositableSdc = instruments.filter(
      (i) =>
        i.direction === 'in' &&
        !isDirectStatementKind(i.kind) &&
        (i.status === 'recorded' || i.status === 'in_hand' || i.status === 'rejected')
    );

    const handleRecordSdcIncoming = (e: React.FormEvent) => {
      e.preventDefault();
      const party = parties.find((p) => p.id === Number(effectivePartyId));
      try {
        const res = service.recordIncomingInstrument({
          accountCode: 'SDC',
          kind: sdcDraft.kind,
          dossierId: effectiveDossierId ? Number(effectiveDossierId) : null,
          partyId: Number(effectivePartyId),
          beneficiaryPartyId: autoBeneficiaryPartyId ? Number(autoBeneficiaryPartyId) : null,
          promoterPartyId: promoterEligible && sdcDraft.promoterPartyId ? Number(sdcDraft.promoterPartyId) : null,
          promoterProjectId: promoterEligible && sdcDraft.promoterProjectId ? Number(sdcDraft.promoterProjectId) : null,
          sdcDepositKind: sdcDraft.sdcDepositKind,
          instrumentNumber: sdcDraft.instrumentNumber,
          externalRef: sdcDirectStatement ? sdcDraft.externalRef || sdcDraft.instrumentNumber : null,
          drawerBank: '',
          drawerName: party?.fullName ?? 'الزبون',
          payeeName: office?.notaryName ?? 'الموثق',
          originZone: 'DZ',
          amountCentimes: dzdToCentimes(sdcDraft.amountDzd),
          issueDate: sdcDraft.issueDate,
          isMixedDepositAndFee: sdcDraft.isMixed,
          overrideReason: sdcDraft.overrideReason.trim() || null,
          contractSignedAt: sdcDraft.contractSignedAt || null,
          taxRequestFiledAt: sdcDraft.taxRequestFiledAt || null,
          taxRequestReceiptRef: sdcDraft.taxRequestReceiptRef || null,
          subscribedAt: sdcDraft.subscribedAt || null,
          markInHandImmediately: !sdcDirectStatement,
          operatorName,
        });
        onUpdateSdcDraft({
          instrumentNumber: '',
          externalRef: '',
          amountDzd: '',
          isMixed: false,
          overrideReason: '',
          taxRequestFiledAt: '',
          taxRequestReceiptRef: '',
          subscribedAt: '',
          promoterPartyId: '',
          promoterProjectId: '',
        });
        onRefresh();
        onSuccess(
          sdcDirectStatement
            ? 'تم تبليغ التحويل / الدفع الإلكتروني الوارد على SDC (ينتظر سطر الكشف للرصد المباشر دون قسيمة إيداع).'
            : res.warnings.length > 0
            ? 'تم تسجيل وسيلة الدفع على SDC مع توثيق سبب التحذير الكتابي في سجل الامتثال.'
            : 'تم تسجيل وسيلة الدفع الواردة على حساب SDC (ليست مرصودة بعد حتى مطابقة كشف الخزينة).'
        );
      } catch (err) {
        onError(err);
      }
    };

    const handleCreateSdcSlip = (e: React.FormEvent) => {
      e.preventDefault();
      try {
        service.createDepositSlipAndDeposit({
          accountCode: 'SDC',
          slipNumber: sdcDraft.slipNumber,
          depositedAt: new Date().toISOString().slice(0, 10),
          instrumentIds: sdcDraft.selectedForSlip,
          operatorName,
        });
        onUpdateSdcDraft({
          selectedForSlip: [],
          slipNumber: `SLIP-SDC-${Date.now().toString().slice(-4)}`,
        });
        onRefresh();
        onSuccess('تم إنشاء قسيمة إيداع SDC وترحيل قيد الإيداع على جدول الإرسال.');
      } catch (err) {
        onError(err);
      }
    };

    return (
      <div className="space-y-6" data-testid="workspace-receipts-SDC">
        <div>
          <h2 className="text-xl font-bold text-teal-950">قبض الودائع وقسيمة الإيداع — مساحة SDC</h2>
          <p className="text-xs text-slate-600 mt-1">
            حساب ودائع الزبائن (SDC): يستقبل الشيكات المسطّرة، التحويلات، الدفع الإلكتروني، والنقد خارج منع المادة 207 فقط. يُمنع دمج الأتعاب تماماً.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* SDC Incoming Payment Form */}
          <form onSubmit={handleRecordSdcIncoming} className="bg-white border border-teal-200 rounded-xl p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-teal-950">1. تسجيل أداة دفع واردة إلى SDC</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">نوع وسيلة الدفع</span>
                <select
                  value={sdcDraft.kind}
                  data-testid="incoming-kind-select"
                  onChange={(e) => onUpdateSdcDraft({ kind: e.target.value as SdcIncomingKind })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {Object.entries(INSTRUMENT_KIND_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 block">طبيعة وديعة SDC</span>
                <select
                  value={sdcDraft.sdcDepositKind}
                  data-testid="sdc-deposit-kind-select"
                  onChange={(e) => onUpdateSdcDraft({ sdcDepositKind: e.target.value, beneficiaryPartyId: '' })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {Object.entries(SDC_DEPOSIT_KIND_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">الملف</span>
                <select
                  value={effectiveDossierId}
                  onChange={(e) => onUpdateSdcDraft({ dossierId: e.target.value, beneficiaryPartyId: '' })}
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
                <span className="text-slate-600 block">المودِع / الدافع (Payer)</span>
                <select
                  value={effectivePartyId}
                  onChange={(e) => onUpdateSdcDraft({ partyId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">المستفيد الشرعي (بائع / مسيّر / مرقي)</span>
                <select
                  value={autoBeneficiaryPartyId}
                  data-testid="sdc-beneficiary-select"
                  onChange={(e) => onUpdateSdcDraft({ beneficiaryPartyId: e.target.value })}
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

            {promoterEligible && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-teal-50/50 border border-teal-200 rounded-lg">
                <label className="space-y-1">
                  <span className="text-slate-700 block font-medium">المرقي العقاري المستحق (اختياري — قسم المرقين)</span>
                  <select
                    value={sdcDraft.promoterPartyId}
                    data-testid="sdc-promoter-select"
                    onChange={(e) =>
                      onUpdateSdcDraft({ promoterPartyId: e.target.value, promoterProjectId: '' })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">غير محدد / وديعة عادية</option>
                    {promoterSummaries.map((pr) => (
                      <option key={pr.partyId} value={pr.partyId}>
                        {pr.fullName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-700 block font-medium">مشروع الترقية (اختياري)</span>
                  <select
                    value={sdcDraft.promoterProjectId}
                    data-testid="sdc-promoter-project-select"
                    disabled={!sdcDraft.promoterPartyId}
                    onChange={(e) => onUpdateSdcDraft({ promoterProjectId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="">اختر المشروع عند التوفر</option>
                    {selectedPromoterProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.projectName} ({proj.projectRef})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">رقم الصك / السند / المرجع</span>
                <input
                  type="text"
                  required
                  data-testid="sdc-instrument-number-input"
                  value={sdcDraft.instrumentNumber}
                  onChange={(e) => onUpdateSdcDraft({ instrumentNumber: e.target.value })}
                  placeholder={sdcDirectStatement ? 'VIR-2026-01' : 'BNA-102930'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">المبلغ (دج)</span>
                <input
                  type="number"
                  required
                  data-testid="sdc-amount-input"
                  value={sdcDraft.amountDzd}
                  onChange={(e) => onUpdateSdcDraft({ amountDzd: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">تاريخ الإصدار / التبليغ</span>
                <input
                  type="date"
                  required
                  value={sdcDraft.issueDate}
                  onChange={(e) => onUpdateSdcDraft({ issueDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
            </div>

            {sdcDirectStatement && (
              <div className="p-3 bg-teal-50/70 border border-teal-200 rounded-lg space-y-2">
                <div className="text-teal-900 font-medium">
                  ملاحظة المسار المباشر: التحويل والدفع الإلكتروني لا يمرّان على قسيمة إيداع؛ يُرصدان مباشرة بمطابقة سطر الكشف.
                </div>
                <label className="block space-y-1">
                  <span className="text-slate-600">المرجع البنكي / الإلكتروني الخارجي (اختياري)</span>
                  <input
                    type="text"
                    value={sdcDraft.externalRef}
                    onChange={(e) => onUpdateSdcDraft({ externalRef: e.target.value })}
                    placeholder="CIB-998811 أو مرجع أمر التحويل"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                  />
                </label>
              </div>
            )}

            {(sdcDraft.sdcDepositKind === 'price_fifth' || sdcDraft.sdcDepositKind === 'vefa_installment') && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <label className="space-y-1">
                  <span className="text-slate-600 block">تاريخ إبرام العقد (م. 256)</span>
                  <input
                    type="date"
                    value={sdcDraft.contractSignedAt}
                    onChange={(e) => onUpdateSdcDraft({ contractSignedAt: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">تاريخ إيداع طلب قباضة م.256</span>
                  <input
                    type="date"
                    value={sdcDraft.taxRequestFiledAt}
                    onChange={(e) => onUpdateSdcDraft({ taxRequestFiledAt: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">وصل طلب الوضعية الجبائية</span>
                  <input
                    type="text"
                    value={sdcDraft.taxRequestReceiptRef}
                    onChange={(e) => onUpdateSdcDraft({ taxRequestReceiptRef: e.target.value })}
                    placeholder="REQ-2026-014"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                  />
                </label>
              </div>
            )}

            {sdcDraft.sdcDepositKind === 'company_capital' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <label className="block space-y-1">
                  <span className="text-slate-600">تاريخ الاكتتاب (م. 567 ق.ت — مهلة 6 أشهر)</span>
                  <input
                    type="date"
                    value={sdcDraft.subscribedAt}
                    onChange={(e) => onUpdateSdcDraft({ subscribedAt: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                  />
                </label>
              </div>
            )}

            {sdcCashBanned && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-red-900 flex items-start gap-2">
                <ShieldBan className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                <div>
                  <strong>منع قانوني قطعي (المادة 207 ق.م 2025):</strong> الدفع نقداً ممنوع في بيع العقارات والمركبات والبيع على التصاميم وخُمس الثمن.
                </div>
              </div>
            )}

            {!sdcCashBanned && sdcCashWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <ul className="list-disc pr-4 space-y-0.5">
                    {sdcCashWarnings.map((w) => (
                      <li key={w.ruleCode}>{w.messageAr}</li>
                    ))}
                  </ul>
                </div>
                <label className="block space-y-1">
                  <span className="text-amber-950 font-semibold block">سبب كتابي إلزامي لتجاوز التحذير (يُدوَّن في سجل الامتثال)</span>
                  <input
                    type="text"
                    data-testid="sdc-cash-override-reason"
                    value={sdcDraft.overrideReason}
                    onChange={(e) => onUpdateSdcDraft({ overrideReason: e.target.value })}
                    placeholder="اكتب التبرير المهني المكتوب هنا..."
                    className="w-full px-3 py-1.5 border border-amber-400 rounded-lg bg-white"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={sdcDraft.isMixed}
                  onChange={(e) => onUpdateSdcDraft({ isMixed: e.target.checked })}
                />
                <span>محاولة صك مدمج (وديعة + أتعاب معاً — يُرفض تلقائياً)</span>
              </label>
              <button
                type="submit"
                data-testid="submit-incoming-instrument"
                className="px-4 py-2 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
              >
                تسجيل وسيلة الدفع (SDC)
              </button>
            </div>
          </form>

          {/* SDC Deposit Slip Form */}
          <form onSubmit={handleCreateSdcSlip} className="bg-white border border-teal-200 rounded-xl p-5 space-y-4 text-xs">
            <div>
              <h3 className="text-sm font-bold text-teal-950">2. إعداد قسيمة / وصل إيداع للخزينة (Bordereau SDC)</h3>
              <p className="text-slate-500 mt-0.5">يخص الشيكات والنقد فقط؛ التحويلات والدفع الإلكتروني يظهران مباشرة في كشف SDC.</p>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600 block">رقم قسيمة إيداع SDC</span>
              <input
                type="text"
                required
                value={sdcDraft.slipNumber}
                onChange={(e) => onUpdateSdcDraft({ slipNumber: e.target.value })}
                placeholder="SLIP-SDC-001"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>

            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {depositableSdc.length === 0 ? (
                <div className="p-3 text-slate-500">لا توجد شيكات أو مبالغ نقدية في المكتب جاهزة للإيداع في حساب SDC.</div>
              ) : (
                depositableSdc.map((i) => (
                  <label key={i.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={sdcDraft.selectedForSlip.includes(i.id)}
                        onChange={(e) =>
                          onUpdateSdcDraft({
                            selectedForSlip: e.target.checked
                              ? [...sdcDraft.selectedForSlip, i.id]
                              : sdcDraft.selectedForSlip.filter((x) => x !== i.id),
                          })
                        }
                      />
                      <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-900 font-mono-num text-[10px] font-bold">
                        SDC
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                          AMOUNT_LAYER_STYLES[i.amountLayer.layer] ?? ''
                        }`}
                      >
                        {i.amountLayer.labelAr}
                      </span>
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
                className="px-4 py-2 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
              >
                ترحيل قسيمة إيداع SDC ({sdcDraft.selectedForSlip.length})
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // =========================================================================
  // OPN WORKSPACE (OPN Intake + OPN Slip + 3-Section Receipt + Provision Refund)
  // =========================================================================
  const books = service.getChequeBooks('OPN').filter((b) => b.status === 'active');
  const receipts = service.getOpnReceipts();

  const effectiveDossierId = opnDraft.dossierId || defaultDossierId;
  const selectedOpnDossier = dossiers.find((d) => d.id === Number(effectiveDossierId));
  const effectivePartyId = opnDraft.partyId || defaultPartyId;
  const effectiveRecDossierId = opnDraft.recDossierId || defaultDossierId;
  const effectiveRecPartyId = opnDraft.recPartyId || defaultPartyId;
  const effectiveRefundDossierId = opnDraft.refundDossierId || defaultDossierId;
  const effectiveRefundBookId = opnDraft.refundBookId || (books[0]?.id ? String(books[0].id) : '');
  const effectiveRefundPayee = opnDraft.refundPayee || defaultPartyName;

  const opnDirectStatement = isDirectStatementKind(opnDraft.kind);
  const opnCashBanned =
    opnDraft.kind === 'cash' &&
    (selectedOpnDossier?.dossierType === 'vente_ancien' ||
      selectedOpnDossier?.dossierType === 'vente_vehicule' ||
      selectedOpnDossier?.dossierType === 'vefa');
  const opnCashWarnings = evaluateIncomingCashWarnings({
    accountCode: 'OPN',
    kind: opnDraft.kind,
    dossierType: selectedOpnDossier?.dossierType ?? null,
    amountCentimes: safeDzdToCentimes(opnDraft.amountDzd),
    cashCeilingCentimes: tariff.cashCeilingCentimes,
  });

  const depositableOpn = instruments.filter(
    (i) =>
      i.direction === 'in' &&
      !isDirectStatementKind(i.kind) &&
      (i.status === 'recorded' || i.status === 'in_hand' || i.status === 'rejected')
  );
  const refundBalance = effectiveRefundDossierId
    ? service.getOpnProvisionBalanceForDossier(Number(effectiveRefundDossierId))
    : null;
  const activePreviewReceipt = receipts.find((r) => r.id === previewReceiptId) ?? null;

  const handleRecordOpnIncoming = (e: React.FormEvent) => {
    e.preventDefault();
    const party = parties.find((p) => p.id === Number(effectivePartyId));
    try {
      const res = service.recordIncomingInstrument({
        accountCode: 'OPN',
        kind: opnDraft.kind,
        dossierId: effectiveDossierId ? Number(effectiveDossierId) : null,
        partyId: Number(effectivePartyId),
        opnIntakeTarget: opnDraft.opnTarget,
        instrumentNumber: opnDraft.instrumentNumber,
        externalRef: opnDirectStatement ? opnDraft.externalRef || opnDraft.instrumentNumber : null,
        drawerBank: '',
        drawerName: party?.fullName ?? 'الزبون',
        payeeName: office?.notaryName ?? 'الموثق',
        originZone: 'DZ',
        amountCentimes: dzdToCentimes(opnDraft.amountDzd),
        issueDate: opnDraft.issueDate,
        isMixedDepositAndFee: opnDraft.isMixed,
        overrideReason: opnDraft.overrideReason.trim() || null,
        markInHandImmediately: !opnDirectStatement,
        operatorName,
      });
      onUpdateOpnDraft({ instrumentNumber: '', externalRef: '', amountDzd: '', isMixed: false, overrideReason: '' });
      onRefresh();
      onSuccess(
        opnDirectStatement
          ? 'تم تبليغ التحويل / الدفع الإلكتروني على OPN (يُرصد مباشرة بمطابقة سطر الكشف دون قسيمة إيداع).'
          : res.warnings.length > 0
          ? 'تم تسجيل قبض OPN مع توثيق سبب تجاوز سقف النقد في سجل الامتثال.'
          : 'تم تسجيل وسيلة الدفع الواردة على حساب OPN بنجاح.'
      );
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateOpnSlip = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.createDepositSlipAndDeposit({
        accountCode: 'OPN',
        slipNumber: opnDraft.slipNumber,
        depositedAt: new Date().toISOString().slice(0, 10),
        instrumentIds: opnDraft.selectedForSlip,
        opnIntakeTarget: opnDraft.opnTarget,
        operatorName,
      });
      onUpdateOpnDraft({
        selectedForSlip: [],
        slipNumber: `SLIP-OPN-${Date.now().toString().slice(-4)}`,
      });
      onRefresh();
      onSuccess('تم إنشاء قسيمة إيداع OPN وترحيل قيد الإيداع على جدول الإرسال.');
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = service.createOpnReceipt({
        receiptNumber: opnDraft.recNumber,
        requestedStatus: opnDraft.recStatus,
        dossierId: effectiveRecDossierId ? Number(effectiveRecDossierId) : null,
        payerPartyId: Number(effectiveRecPartyId),
        actType: opnDraft.recActType,
        taxProfile: opnDraft.recTaxProfile,
        prixDeclareCentimes: dzdToCentimes(opnDraft.recPrixDzd),
        clientDisbursementsCentimes: dzdToCentimes(opnDraft.recDisbDzd || '0'),
        paidByCash: opnDraft.recPaidCash,
        isArt6Advance: opnDraft.recIsArt6,
        operatorName,
      });
      onUpdateOpnDraft({
        recNumber: `REC-OPN-${Date.now().toString().slice(-6)}`,
      });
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
        paymentMethod: opnDraft.refundPaymentMethod,
        opnChequeBookId: opnDraft.refundPaymentMethod === 'cheque' ? Number(effectiveRefundBookId) : null,
        externalRef: opnDraft.refundPaymentMethod === 'transfer' ? opnDraft.refundExternalRef : null,
        opnRole: 'OPN_PROVISION_REFUND',
        dossierId: effectiveRefundDossierId ? Number(effectiveRefundDossierId) : null,
        payeeName: effectiveRefundPayee,
        amountCentimes: dzdToCentimes(opnDraft.refundAmountDzd),
        issueDate: new Date().toISOString().slice(0, 10),
        supportingDocRef: opnDraft.refundDocRef,
        operatorName,
      });
      onUpdateOpnDraft({ refundAmountDzd: '', refundDocRef: '', refundExternalRef: '' });
      onRefresh();
      onSuccess('تم إصدار أداة استرداد فائض مؤونة OPN (OPN_PROVISION_REFUND) بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6" data-testid="workspace-receipts-OPN">
      <div>
        <h2 className="text-xl font-bold text-indigo-950">قبض الرسوم والأتعاب والوصولات والمؤونة — مساحة OPN</h2>
        <p className="text-xs text-slate-600 mt-1">
          حساب المكتب (OPN): قبض حقوق التسجيل والإشهار والأتعاب وتسبيقات المادة 6، إصدار الوصولات ذات الأقسام الثلاثة، واسترداد فوائض المؤونات المرصودة بالكشف فقط.
        </p>
      </div>

      {/* OPN Intake + OPN Deposit Slip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleRecordOpnIncoming} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-indigo-950">1. تسجيل قبض وارد إلى حساب المكتب (OPN)</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">نوع الوسيلة</span>
              <select
                value={opnDraft.kind}
                data-testid="incoming-kind-select"
                onChange={(e) => onUpdateOpnDraft({ kind: e.target.value as InstrumentKind })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(INSTRUMENT_KIND_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-600 block">وجهة OPN</span>
              <select
                value={opnDraft.opnTarget}
                onChange={(e) => onUpdateOpnDraft({ opnTarget: e.target.value as OpnReceiptDraft['opnTarget'] })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="OPN_TAX_PROVISIONS">مؤونة حقوق التسجيل والإشهار</option>
                <option value="OPN_ART6_ADVANCES">تسبيق مصاريف وأتعاب (المادة 6)</option>
                <option value="OPN_FEES_EARNED">أتعاب مستحقة (Honoraires + TVA)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف</span>
              <select
                value={effectiveDossierId}
                onChange={(e) => onUpdateOpnDraft({ dossierId: e.target.value })}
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
              <span className="text-slate-600 block">الدافع</span>
              <select
                value={effectivePartyId}
                onChange={(e) => onUpdateOpnDraft({ partyId: e.target.value })}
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم الصك / السند / المرجع</span>
              <input
                type="text"
                required
                data-testid="opn-instrument-number-input"
                value={opnDraft.instrumentNumber}
                onChange={(e) => onUpdateOpnDraft({ instrumentNumber: e.target.value })}
                placeholder="BNA-OPN-201"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">المبلغ (دج)</span>
              <input
                type="number"
                required
                data-testid="opn-amount-input"
                value={opnDraft.amountDzd}
                onChange={(e) => onUpdateOpnDraft({ amountDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">تاريخ الإصدار</span>
              <input
                type="date"
                required
                value={opnDraft.issueDate}
                onChange={(e) => onUpdateOpnDraft({ issueDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>

          {opnDirectStatement && (
            <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2">
              <div className="text-indigo-950 font-medium">
                التحويل / الدفع الإلكتروني (TPE / CIB / بريدي) يمر مباشرة من كشف OPN دون قسيمة إيداع.
              </div>
              <label className="block space-y-1">
                <span className="text-slate-600">المرجع البنكي / الإلكتروني الخارجي (اختياري)</span>
                <input
                  type="text"
                  value={opnDraft.externalRef}
                  onChange={(e) => onUpdateOpnDraft({ externalRef: e.target.value })}
                  placeholder="TPE-2026-441"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono-num"
                />
              </label>
            </div>
          )}

          {opnCashBanned && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-red-900 flex items-start gap-2">
              <ShieldBan className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <div>
                <strong>منع قانوني قطعي (المادة 207 ق.م 2025):</strong> الدفع نقداً ممنوع في بيع العقارات والمركبات والبيع على التصاميم.
              </div>
            </div>
          )}

          {!opnCashBanned && opnCashWarnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <ul className="list-disc pr-4 space-y-0.5">
                  {opnCashWarnings.map((w) => (
                    <li key={w.ruleCode}>{w.messageAr}</li>
                  ))}
                </ul>
              </div>
              <label className="block space-y-1">
                <span className="text-amber-950 font-semibold block">سبب كتابي لتجاوز تحذير النقد (يُحفظ في سجل الامتثال)</span>
                <input
                  type="text"
                  data-testid="opn-cash-override-reason"
                  value={opnDraft.overrideReason}
                  onChange={(e) => onUpdateOpnDraft({ overrideReason: e.target.value })}
                  placeholder="اكتب السبب المهني هنا..."
                  className="w-full px-3 py-1.5 border border-amber-400 rounded-lg bg-white"
                />
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={opnDraft.isMixed}
                onChange={(e) => onUpdateOpnDraft({ isMixed: e.target.checked })}
              />
              <span>محاولة صك مدمج (وديعة + أتعاب معاً — يُرفض تلقائياً)</span>
            </label>
            <button
              type="submit"
              data-testid="submit-incoming-instrument"
              className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950"
            >
              تسجيل وسيلة الدفع (OPN)
            </button>
          </div>
        </form>

        {/* OPN Deposit Slip Form */}
        <form onSubmit={handleCreateOpnSlip} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4 text-xs">
          <div>
            <h3 className="text-sm font-bold text-indigo-950">2. إعداد قسيمة / وصل إيداع للخزينة (Bordereau OPN)</h3>
            <p className="text-slate-500 mt-0.5">يخص الشيكات والنقد فقط؛ التحويلات والدفع الإلكتروني يظهران مباشرة في كشف OPN.</p>
          </div>
          <label className="block space-y-1">
            <span className="text-slate-600 block">رقم قسيمة إيداع OPN</span>
            <input
              type="text"
              required
              value={opnDraft.slipNumber}
              onChange={(e) => onUpdateOpnDraft({ slipNumber: e.target.value })}
              placeholder="SLIP-OPN-001"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>

          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-44 overflow-y-auto">
            {depositableOpn.length === 0 ? (
              <div className="p-3 text-slate-500">لا توجد شيكات أو مبالغ نقدية في المكتب جاهزة للإيداع في حساب OPN.</div>
            ) : (
              depositableOpn.map((i) => (
                <label key={i.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={opnDraft.selectedForSlip.includes(i.id)}
                      onChange={(e) =>
                        onUpdateOpnDraft({
                          selectedForSlip: e.target.checked
                            ? [...opnDraft.selectedForSlip, i.id]
                            : opnDraft.selectedForSlip.filter((x) => x !== i.id),
                        })
                      }
                    />
                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 font-mono-num text-[10px] font-bold">
                      OPN
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                        AMOUNT_LAYER_STYLES[i.amountLayer.layer] ?? ''
                      }`}
                    >
                      {i.amountLayer.labelAr}
                    </span>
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
              className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950"
            >
              ترحيل قسيمة إيداع OPN ({opnDraft.selectedForSlip.length})
            </button>
          </div>
        </form>
      </div>

      {/* OPN 3-Section Itemized Receipt + OPN_PROVISION_REFUND */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleCreateReceipt} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
            <FilePlus2 className="w-4 h-4 text-indigo-800" />
            <span>3. إصدار وصل قبض OPN بثلاثة أقسام (المرسوم 08-243 م. 7)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم الوصل</span>
              <input
                type="text"
                required
                value={opnDraft.recNumber}
                onChange={(e) => onUpdateOpnDraft({ recNumber: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الوضعية المطلوبة</span>
              <select
                value={opnDraft.recStatus}
                data-testid="receipt-status-select"
                onChange={(e) => onUpdateOpnDraft({ recStatus: e.target.value as ReceiptStatus })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="draft">مسودة (Brouillon)</option>
                <option value="final">نهائي (Final — يُمنع مع CONFIG_TODO)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الدافع</span>
              <select
                value={effectiveRecPartyId}
                onChange={(e) => onUpdateOpnDraft({ recPartyId: e.target.value })}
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف</span>
              <select
                value={effectiveRecDossierId}
                onChange={(e) => onUpdateOpnDraft({ recDossierId: e.target.value })}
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
                value={opnDraft.recActType}
                onChange={(e) => onUpdateOpnDraft({ recActType: e.target.value })}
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
                value={opnDraft.recTaxProfile}
                onChange={(e) => onUpdateOpnDraft({ recTaxProfile: e.target.value as TaxProfile })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="ancien">عادي (5% + 1%)</option>
                <option value="vefa">VEFA</option>
                <option value="promesse">وعد بالبيع (2.5%)</option>
                <option value="social">سكن اجتماعي</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الوعاء / الثمن (دج)</span>
              <input
                type="number"
                required
                value={opnDraft.recPrixDzd}
                onChange={(e) => onUpdateOpnDraft({ recPrixDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مصاريف ملحقة بسند (دج)</span>
              <input
                type="number"
                required
                value={opnDraft.recDisbDzd}
                onChange={(e) => onUpdateOpnDraft({ recDisbDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={opnDraft.recIsArt6}
                  onChange={(e) => onUpdateOpnDraft({ recIsArt6: e.target.checked })}
                />
                <span>تسبيق المادة 6</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={opnDraft.recPaidCash}
                  onChange={(e) => onUpdateOpnDraft({ recPaidCash: e.target.checked })}
                />
                <span>دفع نقدي (تحذير فوق السقف فقط)</span>
              </label>
            </div>
            <button
              type="submit"
              data-testid="submit-create-receipt"
              className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950"
            >
              إنشاء الوصل
            </button>
          </div>
        </form>

        {/* OPN_PROVISION_REFUND Card */}
        <form onSubmit={handleIssueOpnRefund} className="bg-white border border-indigo-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
            <RotateCcw className="w-4 h-4 text-indigo-800" />
            <span>4. استرداد فائض مؤونة أو تسبيق م. 6 من OPN (OPN_PROVISION_REFUND)</span>
          </div>
          <p className="text-slate-600 leading-relaxed">
            مستقل تماماً عن ودائع الزبائن ولا يمسها أبداً. السقف مقيد بمجموع المؤونات وتسبيقات م. 6 <strong>المرصودة فعلياً بالكشف</strong> على OPN لنفس الملف.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الملف المعني</span>
              <select
                value={effectiveRefundDossierId}
                onChange={(e) => onUpdateOpnDraft({ refundDossierId: e.target.value })}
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
              <span className="text-slate-600 block">أداة الصرف</span>
              <select
                value={opnDraft.refundPaymentMethod}
                onChange={(e) => onUpdateOpnDraft({ refundPaymentMethod: e.target.value as 'cheque' | 'transfer' })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="cheque">صك من دفتر OPN</option>
                <option value="transfer">تحويل بنكي / خزينة صادر</option>
              </select>
            </label>
            {opnDraft.refundPaymentMethod === 'cheque' ? (
              <label className="space-y-1">
                <span className="text-slate-600 block">دفتر صكوك OPN</span>
                <select
                  value={effectiveRefundBookId}
                  onChange={(e) => onUpdateOpnDraft({ refundBookId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bookLabel} (التالي: {b.nextExpectedNumber})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="space-y-1">
                <span className="text-slate-600 block">مرجع أمر التحويل الصادر</span>
                <input
                  type="text"
                  required
                  value={opnDraft.refundExternalRef}
                  onChange={(e) => onUpdateOpnDraft({ refundExternalRef: e.target.value })}
                  placeholder="OV-OPN-2026-01"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
            )}
          </div>

          {refundBalance && (
            <div className="p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-lg flex flex-wrap justify-between gap-2">
              <span>
                المرصود على OPN للملف: <strong className="font-mono-num">{formatDzd(refundBalance.collectedClearedCentimes)}</strong>
              </span>
              <span>
                المتاح للاسترداد:{' '}
                <strong className="font-mono-num text-indigo-900">{formatDzd(refundBalance.remainingRefundableCentimes)}</strong>
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">المستفيد</span>
              <input
                type="text"
                required
                value={effectiveRefundPayee}
                onChange={(e) => onUpdateOpnDraft({ refundPayee: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مبلغ الاسترداد (دج)</span>
              <input
                type="number"
                required
                value={opnDraft.refundAmountDzd}
                onChange={(e) => onUpdateOpnDraft({ refundAmountDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">مرجع السند</span>
              <input
                type="text"
                required
                value={opnDraft.refundDocRef}
                onChange={(e) => onUpdateOpnDraft({ refundDocRef: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-900 text-white font-medium hover:bg-indigo-950">
              {opnDraft.refundPaymentMethod === 'transfer'
                ? 'إصدار تحويل استرداد مؤونة OPN'
                : 'إصدار صك استرداد مؤونة OPN'}
            </button>
          </div>
        </form>
      </div>

      {/* Issued OPN Receipts Table */}
      <section className="bg-white border border-indigo-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-indigo-950">سجل وصولات OPN الصادرة ({receipts.length})</h3>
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
                        onClick={handlePrintReceipt}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800"
                      >
                        <Printer className="w-3 h-3" /> الطباعة متوقفة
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
          onPrint={handlePrintReceipt}
          onClose={() => setPreviewReceiptId(null)}
        />
      )}
    </div>
  );
};

