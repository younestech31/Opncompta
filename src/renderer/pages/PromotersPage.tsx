import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileCheck2,
  FolderPlus,
  Layers,
  Lock,
  Printer,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { formatDzd } from '../../domain/money';
import { PROMOTER_LAYER_META, PromoterDepositLayer } from '../../domain/promoters';
import { INSTRUMENT_KIND_LABELS, SDC_DEPOSIT_KIND_LABELS } from '../types';
import { SdcPromotersDraft } from '../workspace/ledgerWorkspace';

interface PromotersPageProps {
  service: NotaryService;
  operatorName: string;
  draft: SdcPromotersDraft;
  onUpdateDraft: (patch: Partial<SdcPromotersDraft>) => void;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

const LAYER_BADGE_CLASSES: Record<PromoterDepositLayer, string> = {
  cleared_green: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  in_transit: 'bg-amber-50 text-amber-950 border-amber-300',
  in_office: 'bg-slate-100 text-slate-700 border-slate-300',
  reserved_blue: 'bg-sky-50 text-sky-900 border-sky-300',
  paid: 'bg-teal-50 text-teal-950 border-teal-300',
};

const BATCH_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة محجوزة (Brouillon réservé)',
  issued: 'شيك/تحويل صادر — بانتظار خصم الكشف',
  paid: 'مُسدَّد ومخصوم بالكشف',
  cancelled: 'ملغاة — أعيد فتح الودائع',
};

export const PromotersPage: React.FC<PromotersPageProps> = ({
  service,
  operatorName,
  draft,
  onUpdateDraft,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const parties = service.getParties();
  const legalParties = parties.filter((p) => p.partyType === 'legal');
  const sdcBooks = service.getChequeBooks('SDC').filter((b) => b.status === 'active');
  const sdcRecon = service.computeCurrentReconciliation('SDC');

  const summaries = service.getPromoterSummaries(todayIso);
  const projects = service.getPromoterProjects(
    draft.selectedPromoterPartyId ? Number(draft.selectedPromoterPartyId) : undefined,
    todayIso
  );
  const allProjects = service.getPromoterProjects(undefined, todayIso);
  const batches = service.getPromoterBatches(
    draft.selectedPromoterPartyId ? Number(draft.selectedPromoterPartyId) : undefined
  );
  const unattributedCleared = service.getUnattributedPromoterCandidateDeposits();

  const ledgerRows = service
    .getPromoterLedgerRows({
      promoterPartyId: draft.selectedPromoterPartyId ? Number(draft.selectedPromoterPartyId) : undefined,
      projectId: draft.selectedProjectId ? Number(draft.selectedProjectId) : undefined,
      periodMonth: draft.filterPeriodMonth.trim() || undefined,
    })
    .filter((row) => draft.filterLayer === 'all' || row.layer === draft.filterLayer);

  const availablePeriods = Array.from(
    new Set(
      service
        .getPromoterLedgerRows()
        .map((r) => r.incomingPeriodMonth)
        .filter((p): p is string => Boolean(p))
    )
  ).sort();

  // Local transient creation forms
  const [newPromoterForm, setNewPromoterForm] = useState({
    fullName: '',
    address: '',
    rcNumber: '',
    nif: '',
    promoterRegNumber: '',
    beneficialOwnerName: '',
    beneficialOwnerDeclaredAt: todayIso,
  });
  const [assignRegPartyId, setAssignRegPartyId] = useState(legalParties[0]?.id ? String(legalParties[0].id) : '');
  const [assignRegValue, setAssignRegValue] = useState('');

  const [newProjectForm, setNewProjectForm] = useState({
    promoterPartyId: summaries[0]?.partyId ? String(summaries[0].partyId) : legalParties[0]?.id ? String(legalParties[0].id) : '',
    projectName: '',
    projectRef: '',
    fgcmpiCertRef: '',
    fgcmpiExpiresAt: '',
  });

  // Post-clearance attribution state for unattributed VEFA/loan cleared credits
  const [attrPromoterByDeposit, setAttrPromoterByDeposit] = useState<Record<number, string>>({});
  const [attrProjectByDeposit, setAttrProjectByDeposit] = useState<Record<number, string>>({});

  // Totals for current filter scope (kept strictly separate by layer!)
  const reviewRows = service.getPromoterLedgerRows({
    promoterPartyId: draft.selectedPromoterPartyId ? Number(draft.selectedPromoterPartyId) : undefined,
    projectId: draft.selectedProjectId ? Number(draft.selectedProjectId) : undefined,
    periodMonth: draft.filterPeriodMonth.trim() || undefined,
  });
  const sumClearedGreen = reviewRows
    .filter((r) => r.layer === 'cleared_green')
    .reduce((acc, r) => acc + r.amountCentimes, 0);
  const sumInTransit = reviewRows
    .filter((r) => r.layer === 'in_transit')
    .reduce((acc, r) => acc + r.amountCentimes, 0);
  const sumInOffice = reviewRows
    .filter((r) => r.layer === 'in_office')
    .reduce((acc, r) => acc + r.amountCentimes, 0);
  const sumReservedBlue = reviewRows
    .filter((r) => r.layer === 'reserved_blue')
    .reduce((acc, r) => acc + r.amountCentimes, 0);
  const sumPaid = reviewRows
    .filter((r) => r.layer === 'paid')
    .reduce((acc, r) => acc + r.amountCentimes, 0);

  const selectedGreenRows = reviewRows.filter(
    (r) => r.layer === 'cleared_green' && draft.selectedDepositIds.includes(r.depositId)
  );
  const selectedDepositTotal = selectedGreenRows.reduce((acc, r) => acc + r.amountCentimes, 0);
  const distinctSelectedPromoters = Array.from(new Set(selectedGreenRows.map((r) => r.promoterPartyId)));

  const activeDraftBatch = draft.activeBatchId
    ? batches.find((b) => b.id === draft.activeBatchId) ??
      service.getPromoterBatches().find((b) => b.id === draft.activeBatchId) ??
      null
    : null;

  const effectivePayoutPromoterId =
    activeDraftBatch?.promoterPartyId ??
    (distinctSelectedPromoters.length === 1 ? distinctSelectedPromoters[0] : null);
  const effectivePayoutPromoter = effectivePayoutPromoterId
    ? parties.find((p) => p.id === effectivePayoutPromoterId) ?? null
    : null;
  const effectiveBookId = draft.sdcBookId || (sdcBooks[0]?.id ? String(sdcBooks[0].id) : '');

  const handleCreatePromoterParty = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const partyId = service.createParty({
        partyType: 'legal',
        isResident: true,
        fullName: newPromoterForm.fullName,
        address: newPromoterForm.address,
        rcNumber: newPromoterForm.rcNumber,
        nif: newPromoterForm.nif,
        promoterRegNumber: newPromoterForm.promoterRegNumber,
        beneficialOwnerName: newPromoterForm.beneficialOwnerName || null,
        beneficialOwnerDeclaredAt: newPromoterForm.beneficialOwnerName
          ? newPromoterForm.beneficialOwnerDeclaredAt || todayIso
          : null,
        operatorName,
      });
      setNewPromoterForm({
        fullName: '',
        address: '',
        rcNumber: '',
        nif: '',
        promoterRegNumber: '',
        beneficialOwnerName: '',
        beneficialOwnerDeclaredAt: todayIso,
      });
      setNewProjectForm((prev) => ({ ...prev, promoterPartyId: String(partyId) }));
      onUpdateDraft({ selectedPromoterPartyId: String(partyId) });
      onRefresh();
      onSuccess('تم تسجيل شركة المرقي العقاري بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handleAssignRegNumber = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignRegPartyId) return;
    try {
      service.updatePromoterRegNumber({
        partyId: Number(assignRegPartyId),
        promoterRegNumber: assignRegValue,
        operatorName,
      });
      setAssignRegValue('');
      onRefresh();
      onSuccess('تم تحديث رقم اعتماد المرقي العقاري للشركة المختارة.');
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const targetPromoter = Number(
      newProjectForm.promoterPartyId || draft.selectedPromoterPartyId || summaries[0]?.partyId || legalParties[0]?.id || 0
    );
    try {
      service.createPromoterProject({
        promoterPartyId: targetPromoter,
        projectName: newProjectForm.projectName,
        projectRef: newProjectForm.projectRef,
        fgcmpiCertRef: newProjectForm.fgcmpiCertRef || null,
        fgcmpiExpiresAt: newProjectForm.fgcmpiExpiresAt || null,
        operatorName,
      });
      setNewProjectForm((prev) => ({
        ...prev,
        projectName: '',
        projectRef: '',
        fgcmpiCertRef: '',
        fgcmpiExpiresAt: '',
      }));
      onRefresh();
      onSuccess('تمت إضافة مشروع الترقية العقارية وشهادة FGCMPI بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handleSaveBatchDraft = () => {
    if (distinctSelectedPromoters.length !== 1 || selectedGreenRows.length === 0) {
      onError(new Error('اختر وديعة مرصودة واحدة على الأقل تخص مرقياً عقارياً واحداً.'));
      return;
    }
    try {
      const res = service.createPromoterBatchDraft({
        promoterPartyId: distinctSelectedPromoters[0],
        depositIds: selectedGreenRows.map((r) => r.depositId),
        notes: draft.notes || null,
        operatorName,
      });
      onUpdateDraft({
        activeBatchId: res.batchId,
        selectedDepositIds: [],
        selectedPromoterPartyId: String(distinctSelectedPromoters[0]),
      });
      onRefresh();
      onSuccess(`تم حفظ المسودة المجمّعة ${res.batchRef} (${res.annexRows.length} ودائع) وحجزها دون ترحيل أي قيد.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleCancelDraftBatch = (batchId: number) => {
    try {
      service.cancelPromoterBatchDraft({ batchId, operatorName });
      if (draft.activeBatchId === batchId) {
        onUpdateDraft({ activeBatchId: null });
      }
      onRefresh();
      onSuccess('تم إلغاء المسودة وإرجاع الودائع إلى الرصيد المرصود المتاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handleIssuePayout = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (activeDraftBatch && activeDraftBatch.status === 'draft') {
        const res = service.issuePromoterBatchPayout({
          batchId: activeDraftBatch.id,
          paymentMethod: draft.paymentMethod,
          sdcChequeBookId: draft.paymentMethod === 'cheque' ? Number(effectiveBookId) : null,
          externalRef: draft.paymentMethod === 'transfer' ? draft.externalRef : null,
          issueDate: draft.issueDate,
          notes: draft.notes || null,
          operatorName,
        });
        onUpdateDraft({ activeBatchId: res.batchId, externalRef: '', notes: '' });
        onRefresh();
        onSuccess(
          `تم تحرير أداة الصرف الموحدة للمرقي بمبلغ ${formatDzd(res.totalAmountCentimes)} وترحيل قيد SDC_PROMOTER_PAYOUT.`
        );
        return;
      }

      if (distinctSelectedPromoters.length !== 1 || selectedGreenRows.length === 0) {
        throw new Error('يجب اختيار ودائع مرصودة تخص مرقياً عقارياً واحداً فقط أو فتح مسودة جاهزة.');
      }

      const res = service.issuePromoterBatchPayout({
        promoterPartyId: distinctSelectedPromoters[0],
        depositIds: selectedGreenRows.map((r) => r.depositId),
        paymentMethod: draft.paymentMethod,
        sdcChequeBookId: draft.paymentMethod === 'cheque' ? Number(effectiveBookId) : null,
        externalRef: draft.paymentMethod === 'transfer' ? draft.externalRef : null,
        issueDate: draft.issueDate,
        notes: draft.notes || null,
        operatorName,
      });
      onUpdateDraft({
        activeBatchId: res.batchId,
        selectedDepositIds: [],
        externalRef: '',
        notes: '',
      });
      onRefresh();
      onSuccess(
        `تم تحرير الشيك/التحويل الموحد للمرقي بمبلغ ${formatDzd(res.totalAmountCentimes)} (${res.annexRows.length} ودائع).`
      );
    } catch (err) {
      onError(err);
    }
  };

  const handleAttributeClearedDeposit = (depositId: number) => {
    const promId = Number(attrPromoterByDeposit[depositId] || summaries[0]?.partyId || 0);
    const projId = attrProjectByDeposit[depositId] ? Number(attrProjectByDeposit[depositId]) : null;
    try {
      service.attributeClearedSdcDepositToPromoter({
        depositId,
        promoterPartyId: promId,
        promoterProjectId: projId,
        operatorName,
      });
      onRefresh();
      onSuccess('تمت نسبة الوديعة المرصودة إلى المرقي العقاري والمشروع بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const fgcmpiAlerts = allProjects.filter(
    (p) => p.fgcmpiAlert.status === 'expired' || p.fgcmpiAlert.status === 'expiring_soon'
  );

  const printableBatch =
    batches.find((b) => b.id === draft.activeBatchId && (b.status === 'issued' || b.status === 'paid')) ??
    service
      .getPromoterBatches()
      .find((b) => b.id === draft.activeBatchId && (b.status === 'issued' || b.status === 'paid')) ??
    batches.find((b) => b.status === 'issued' || b.status === 'paid') ??
    null;

  return (
    <div className="space-y-6" data-testid="workspace-promoters-SDC">
      {/* Page Title & Sub-navigation */}
      <div className="no-print flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-teal-950">
            قسم المُرقين العقاريين والشيك الموحد — مساحة SDC
          </h2>
          <p className="text-xs text-slate-600 mt-1 max-w-3xl">
            يُحرر شيك/تحويل واحد من دفتر SDC لمرقٍ عقاري واحد بعد المراجعة الدورية للأموال <strong>المرصودة فعلاً في كشف الخزينة فقط</strong>،
            دون اقتطاعات المرسوم 13-431 ودون تجزئة الوديعة ودون خلط مرقيين أو مساس بودائع البيع العادي.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs" role="tablist" aria-label="أقسام المرقين العقاريين">
          <button
            type="button"
            role="tab"
            aria-selected={draft.subView === 'directory'}
            data-testid="promoter-tab-directory"
            onClick={() => onUpdateDraft({ subView: 'directory' })}
            className={`px-3.5 py-2 rounded-lg font-semibold border transition-colors ${
              draft.subView === 'directory'
                ? 'bg-teal-800 text-white border-teal-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-teal-50'
            }`}
          >
            1. المُرقون والمشاريع
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={draft.subView === 'review'}
            data-testid="promoter-tab-review"
            onClick={() => onUpdateDraft({ subView: 'review' })}
            className={`px-3.5 py-2 rounded-lg font-semibold border transition-colors ${
              draft.subView === 'review'
                ? 'bg-teal-800 text-white border-teal-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-teal-50'
            }`}
          >
            2. المراجعة الدورية والاختيار
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={draft.subView === 'payout'}
            data-testid="promoter-tab-payout"
            onClick={() => onUpdateDraft({ subView: 'payout' })}
            className={`px-3.5 py-2 rounded-lg font-semibold border transition-colors ${
              draft.subView === 'payout'
                ? 'bg-teal-800 text-white border-teal-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-teal-50'
            }`}
          >
            3. الشيك الواحد والملحق ({selectedGreenRows.length > 0 ? selectedGreenRows.length : activeDraftBatch ? activeDraftBatch.annexRows.length : batches.length})
          </button>
        </div>
      </div>

      {/* SDC Deficit Freeze Banner (Visible across sub-views; freezes issuance only) */}
      {sdcRecon.isDeficit && (
        <div
          role="alert"
          data-testid="promoter-deficit-freeze-banner"
          className="no-print p-4 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs flex items-start gap-2.5"
        >
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <div>
            <strong>حساب SDC في حالة عجز غير مفسَّر ({formatDzd(sdcRecon.discrepancyCentimes)}):</strong> تبقى المراجعة الدورية مفتوحة، لكن تحرير أي شيك أو تحويل صادر للمرقي مجمّد حتى مطابقة الخزينة.
          </div>
        </div>
      )}

      {/* Non-blocking FGCMPI Alerts Banner */}
      {fgcmpiAlerts.length > 0 && (
        <div
          data-testid="promoter-fgcmpi-warning-banner"
          className="no-print p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1"
        >
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>تنبيهات ضمان FGCMPI (للمراجعة فقط — لا تمنع تحرير شيك المرقي من الأموال المرصودة):</span>
          </div>
          <ul className="list-disc pr-5 space-y-0.5">
            {fgcmpiAlerts.map((p) => (
              <li key={p.id}>
                <strong>{p.promoterName}</strong> — {p.projectName}{' '}
                <span dir="ltr" className="font-mono-num whitespace-nowrap">({p.projectRef})</span>: {p.fgcmpiAlert.messageAr}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 1: PROMOTERS & PROJECTS DIRECTORY                         */}
      {/* =================================================================== */}
      {draft.subView === 'directory' && (
        <div className="space-y-6" data-testid="promoter-subview-directory">
          {/* 5-Layer Promoter Summary Table */}
          <section className="bg-white border border-teal-200 rounded-xl overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-teal-200 bg-teal-50/50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-teal-800 shrink-0" />
                <h3 className="text-sm font-bold text-teal-950">ملخص أرصدة المُرقين العقاريين حسب الطبقات ({summaries.length})</h3>
              </div>
              <span className="text-[11px] text-slate-600">كل طبقة في عمود مستقل — يُمنع جمع غير المرصود مع المرصود</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">المرقي العقاري (الشخص المعنوي)</th>
                    <th className="py-2.5 px-3 font-semibold">الاعتماد / المشاريع</th>
                    <th className="py-2.5 px-3 font-semibold text-emerald-800">مرصود متاح (أخضر)</th>
                    <th className="py-2.5 px-3 font-semibold text-amber-800">قيد الإرسال (برتقالي)</th>
                    <th className="py-2.5 px-3 font-semibold text-slate-700">في المكتب (رمادي)</th>
                    <th className="py-2.5 px-3 font-semibold text-sky-800">محجوز بشيك (أزرق)</th>
                    <th className="py-2.5 px-3 font-semibold text-teal-900">مُسدَّد بالكشف</th>
                    <th className="py-2.5 px-3 font-semibold">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summaries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-4 text-center text-slate-500">
                        لا يوجد مرقون عقاريون مسجلون بعد. أضف شركة ترقية أدناه.
                      </td>
                    </tr>
                  ) : (
                    summaries.map((s) => (
                      <tr key={s.partyId} className="hover:bg-teal-50/30">
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">{s.fullName}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            RC: {s.rcNumber ?? '—'} · NIF: {s.nif ?? '—'}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-mono-num font-medium">{s.promoterRegNumber ?? 'غير محدد'}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.projectsCount} مشروع
                            {s.expiredFgcmpiCount > 0 && (
                              <span className="text-red-700 font-semibold mr-1">({s.expiredFgcmpiCount} FGCMPI منتهية)</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono-num font-bold text-emerald-800">
                          {formatDzd(s.clearedGreenCentimes)}
                          <div className="text-[10px] font-normal text-slate-500">{s.clearedGreenCount} وديعة</div>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-amber-800 font-semibold">
                          {formatDzd(s.inTransitCentimes)}
                          <div className="text-[10px] font-normal text-slate-500">{s.inTransitCount} على قسيمة</div>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-slate-700">
                          {formatDzd(s.inOfficeCentimes)}
                          <div className="text-[10px] font-normal text-slate-500">{s.inOfficeCount} في اليد</div>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-sky-800 font-semibold">
                          {formatDzd(s.reservedBlueCentimes)}
                          <div className="text-[10px] font-normal text-slate-500">{s.reservedBlueCount} محجوزة</div>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-teal-900 font-semibold">
                          {formatDzd(s.paidCentimes)}
                          <div className="text-[10px] font-normal text-slate-500">{s.paidCount} مصفّاة</div>
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            data-testid={`review-promoter-${s.partyId}`}
                            onClick={() =>
                              onUpdateDraft({
                                subView: 'review',
                                selectedPromoterPartyId: String(s.partyId),
                                selectedProjectId: '',
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900 whitespace-nowrap"
                          >
                            مراجعة الودائع
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Projects & FGCMPI Certificates Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-800 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">مشاريع الترقية العقارية وشهادات FGCMPI ({projects.length})</h3>
              </div>
              <select
                value={draft.selectedPromoterPartyId}
                onChange={(e) => onUpdateDraft({ selectedPromoterPartyId: e.target.value })}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">كل المرقين</option>
                {summaries.map((s) => (
                  <option key={s.partyId} value={s.partyId}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="divide-y divide-slate-100">
              {projects.length === 0 ? (
                <div className="p-4 text-slate-500">لا توجد مشاريع ترقية مسجلة ضمن هذا الفلتر.</div>
              ) : (
                projects.map((p) => (
                  <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {p.projectName} <span className="font-mono-num text-slate-500 font-normal">({p.projectRef})</span>
                      </div>
                      <div className="text-slate-600">{p.promoterName}</div>
                    </div>
                    <div className="text-left sm:text-right">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium ${
                          p.fgcmpiAlert.status === 'expired'
                            ? 'bg-red-50 text-red-800 border-red-300'
                            : p.fgcmpiAlert.status === 'expiring_soon' || p.fgcmpiAlert.status === 'missing'
                            ? 'bg-amber-50 text-amber-900 border-amber-300'
                            : 'bg-emerald-50 text-emerald-900 border-emerald-300'
                        }`}
                      >
                        {p.fgcmpiAlert.status === 'expired' ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{p.fgcmpiAlert.messageAr}</span>
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Add Promoter + Update Promoter Reg + Add Project Forms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <div className="space-y-5">
              <form
                onSubmit={handleCreatePromoterParty}
                className="bg-white border border-teal-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
                  <UserPlus className="w-4 h-4 text-teal-800" />
                  <span>تسجيل مرقٍ عقاري جديد (شخص معنوي حصراً)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-slate-600 block">التسمية القانونية للشركة (تُطبع كما هي على الشيك)</span>
                    <input
                      type="text"
                      required
                      data-testid="promoter-fullname-input"
                      value={newPromoterForm.fullName}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, fullName: e.target.value }))}
                      placeholder="شركة الهضاب للترقية العقارية ش.ذ.م.م"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-slate-600 block">المقر الاجتماعي</span>
                    <input
                      type="text"
                      required
                      value={newPromoterForm.address}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, address: e.target.value }))}
                      placeholder="حي حيدرة، الجزائر"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 block">السجل التجاري (RC)</span>
                    <input
                      type="text"
                      required
                      value={newPromoterForm.rcNumber}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, rcNumber: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 block">الرقم الجبائي (NIF)</span>
                    <input
                      type="text"
                      required
                      value={newPromoterForm.nif}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, nif: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 block">رقم اعتماد المرقي العقاري</span>
                    <input
                      type="text"
                      required
                      value={newPromoterForm.promoterRegNumber}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, promoterRegNumber: e.target.value }))}
                      placeholder="AG-PROM-2026-0091"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 block">المستفيد الحقيقي (مرسوم 26-163)</span>
                    <input
                      type="text"
                      value={newPromoterForm.beneficialOwnerName}
                      onChange={(e) => setNewPromoterForm((f) => ({ ...f, beneficialOwnerName: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    data-testid="submit-create-promoter"
                    className="px-4 py-2 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
                  >
                    حفظ شركة المرقي
                  </button>
                </div>
              </form>

              {legalParties.length > 0 && (
                <form
                  onSubmit={handleAssignRegNumber}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <h4 className="font-bold text-slate-900">تأهيل شركة قائمة كمرقٍ عقاري (رقم الاعتماد)</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <select
                      value={assignRegPartyId}
                      onChange={(e) => setAssignRegPartyId(e.target.value)}
                      className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {legalParties.map((lp) => (
                        <option key={lp.id} value={lp.id}>
                          {lp.fullName}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={assignRegValue}
                      onChange={(e) => setAssignRegValue(e.target.value)}
                      placeholder="رقم اعتماد المرقي"
                      className="px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" className="px-3.5 py-2 rounded-lg border border-teal-700 text-teal-900 font-medium hover:bg-teal-50">
                      تحديث الاعتماد
                    </button>
                  </div>
                </form>
              )}
            </div>

            <form
              onSubmit={handleCreateProject}
              className="bg-white border border-teal-200 rounded-xl p-5 space-y-3 h-fit"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
                <FolderPlus className="w-4 h-4 text-teal-800" />
                <span>إضافة مشروع ترقية عقارية وشهادة FGCMPI</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-600 block">المرقي العقاري</span>
                  <select
                    value={newProjectForm.promoterPartyId}
                    onChange={(e) => setNewProjectForm((f) => ({ ...f, promoterPartyId: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {legalParties.map((lp) => (
                      <option key={lp.id} value={lp.id}>
                        {lp.fullName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">اسم المشروع / الإقامة</span>
                  <input
                    type="text"
                    required
                    data-testid="project-name-input"
                    value={newProjectForm.projectName}
                    onChange={(e) => setNewProjectForm((f) => ({ ...f, projectName: e.target.value }))}
                    placeholder="إقامة النخيل — الشراقة"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">المرجع الفريد للمشروع</span>
                  <input
                    type="text"
                    required
                    data-testid="project-ref-input"
                    value={newProjectForm.projectRef}
                    onChange={(e) => setNewProjectForm((f) => ({ ...f, projectRef: e.target.value }))}
                    placeholder="PRJ-NAKHIL-2026"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">مرجع شهادة ضمان FGCMPI (للتنبيه فقط)</span>
                  <input
                    type="text"
                    value={newProjectForm.fgcmpiCertRef}
                    onChange={(e) => setNewProjectForm((f) => ({ ...f, fgcmpiCertRef: e.target.value }))}
                    placeholder="FGCMPI-2026-2205"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 block">تاريخ انتهاء الضمان</span>
                  <input
                    type="date"
                    value={newProjectForm.fgcmpiExpiresAt}
                    onChange={(e) => setNewProjectForm((f) => ({ ...f, fgcmpiExpiresAt: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  data-testid="submit-create-project"
                  className="px-4 py-2 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
                >
                  حفظ المشروع
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 2: PERIODIC REVIEW & LAYERED SELECTION                    */}
      {/* =================================================================== */}
      {draft.subView === 'review' && (
        <div className="space-y-5" data-testid="promoter-subview-review">
          {/* Strict Layer Separation Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4">
              <div className="text-emerald-900 font-semibold">الرصيد المستحق (مرصود أخضر فقط)</div>
              <div className="font-mono-num text-lg font-bold text-emerald-950 mt-1" data-testid="layer-sum-green">
                {formatDzd(sumClearedGreen)}
              </div>
              <div className="text-[11px] text-emerald-800 mt-0.5">المبلغ الوحيد القابل للإدراج في الشيك الموحد</div>
            </div>
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-4">
              <div className="text-amber-950 font-semibold">رصيد قيد الوصول (على جدول الإرسال)</div>
              <div className="font-mono-num text-lg font-bold text-amber-950 mt-1" data-testid="layer-sum-transit">
                {formatDzd(sumInTransit)}
              </div>
              <div className="text-[11px] text-amber-800 mt-0.5">مُودع بقسيمة إرسال ولم يظهر في الكشف بعد</div>
            </div>
            <div className="bg-slate-100 border border-slate-300 rounded-xl p-4">
              <div className="text-slate-800 font-semibold">في المكتب (رمادي — غير مودع)</div>
              <div className="font-mono-num text-lg font-bold text-slate-900 mt-1" data-testid="layer-sum-office">
                {formatDzd(sumInOffice)}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">بانتظار قسيمة الإيداع إلى خزينة SDC</div>
            </div>
            <div className="bg-sky-50 border border-sky-300 rounded-xl p-4">
              <div className="text-sky-900 font-semibold">محجوز / مُسدَّد</div>
              <div className="font-mono-num text-sm font-bold text-sky-950 mt-1">
                محجوز: {formatDzd(sumReservedBlue)}
              </div>
              <div className="font-mono-num text-xs font-semibold text-teal-900 mt-0.5">
                مُسدَّد بالكشف: {formatDzd(sumPaid)}
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white border border-teal-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 block">المرقي العقاري</span>
              <select
                value={draft.selectedPromoterPartyId}
                data-testid="review-filter-promoter"
                onChange={(e) =>
                  onUpdateDraft({
                    selectedPromoterPartyId: e.target.value,
                    selectedProjectId: '',
                    selectedDepositIds: [],
                  })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">كل المرقين</option>
                {summaries.map((s) => (
                  <option key={s.partyId} value={s.partyId}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-600 block">المشروع</span>
              <select
                value={draft.selectedProjectId}
                data-testid="review-filter-project"
                onChange={(e) => onUpdateDraft({ selectedProjectId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">كل مشاريع المرقي</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectName} ({p.projectRef})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-600 block">فترة الكشف (YYYY-MM)</span>
              <select
                value={draft.filterPeriodMonth}
                onChange={(e) => onUpdateDraft({ filterPeriodMonth: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-num"
              >
                <option value="">كل الفترات</option>
                {availablePeriods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-600 block">طبقة المبلغ</span>
              <select
                value={draft.filterLayer}
                data-testid="review-filter-layer"
                onChange={(e) => onUpdateDraft({ filterLayer: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">جميع الطبقات (مفصولة)</option>
                <option value="cleared_green">مرصود متاح فقط (أخضر)</option>
                <option value="in_transit">على جدول الإرسال فقط (برتقالي)</option>
                <option value="in_office">في المكتب فقط (رمادي)</option>
                <option value="reserved_blue">محجوز في دفعة/شيك (أزرق)</option>
                <option value="paid">مُسدَّد بالكشف</option>
              </select>
            </label>
          </div>

          {/* Selection Action Bar */}
          <div className="bg-teal-900 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-bold text-sm" data-testid="selected-batch-summary">
                المختار للشيك الموحد: {selectedGreenRows.length} وديعة مرصودة · المجموع: {formatDzd(selectedDepositTotal)}
              </div>
              {distinctSelectedPromoters.length > 1 && (
                <div className="text-amber-200 font-semibold">
                  تنبيه: اخترت ودائع تخص أكثر من مرقٍ واحد؛ يجب حصر الدفعة في مرقٍ واحد فقط.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedGreenRows.length === 0 || distinctSelectedPromoters.length !== 1}
                data-testid="save-promoter-batch-draft-btn"
                onClick={handleSaveBatchDraft}
                className="px-3.5 py-2 rounded-lg bg-white text-teal-950 font-semibold hover:bg-teal-50 disabled:opacity-40"
              >
                حفظ مسودة دفعة (حجز دون قيد)
              </button>
              <button
                type="button"
                disabled={selectedGreenRows.length === 0 || distinctSelectedPromoters.length !== 1}
                data-testid="go-to-promoter-payout-btn"
                onClick={() => onUpdateDraft({ activeBatchId: null, subView: 'payout' })}
                className="px-3.5 py-2 rounded-lg bg-emerald-400 text-teal-950 font-bold hover:bg-emerald-300 disabled:opacity-40"
              >
                تحرير الشيك الواحد الآن
              </button>
            </div>
          </div>

          {/* Layered Deposits Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">اختيار</th>
                    <th className="py-2.5 px-3 font-semibold">الطبقة والحالة</th>
                    <th className="py-2.5 px-3 font-semibold">المرقي والمشروع</th>
                    <th className="py-2.5 px-3 font-semibold">الملف والمودِع</th>
                    <th className="py-2.5 px-3 font-semibold">الأداة / جدول الإرسال / مرجع الكشف</th>
                    <th className="py-2.5 px-3 font-semibold">المبلغ (دج)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledgerRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-slate-500">
                        لا توجد ودائع منسوبة لمرقٍ عقاري ضمن هذا الفلتر.
                      </td>
                    </tr>
                  ) : (
                    ledgerRows.map((row) => {
                      const meta = PROMOTER_LAYER_META[row.layer];
                      const selectable =
                        meta.selectableForBatch && row.depositKind !== 'arrhes' && row.depositKind !== 'loan_deposit';
                      const checked = draft.selectedDepositIds.includes(row.depositId);
                      return (
                        <tr
                          key={row.depositId}
                          data-testid={`promoter-row-${row.depositId}`}
                          data-layer={row.layer}
                          className={selectable ? 'bg-white hover:bg-emerald-50/40' : 'bg-slate-50/60 text-slate-600'}
                        >
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              disabled={!selectable}
                              checked={checked}
                              aria-label={`اختيار وديعة ${row.depositId}`}
                              data-testid={`select-promoter-deposit-${row.depositId}`}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...draft.selectedDepositIds, row.depositId]
                                  : draft.selectedDepositIds.filter((x) => x !== row.depositId);
                                onUpdateDraft({ selectedDepositIds: next });
                              }}
                            />
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border font-semibold text-[11px] ${LAYER_BADGE_CLASSES[row.layer]}`}
                            >
                              {meta.labelAr}
                            </span>
                            {row.activeBatchRef && (
                              <div className="text-[10px] text-sky-900 font-mono-num mt-0.5">
                                دفعة: {row.activeBatchRef}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{row.promoterName}</div>
                            <div className="text-[11px] text-slate-500">
                              {row.projectName ? `${row.projectName} (${row.projectRef})` : 'بدون مشروع محدد'}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-mono-num font-semibold text-slate-900">{row.dossierNumber}</div>
                            <div className="text-[11px] text-slate-600">{row.payerName}</div>
                            <div className="text-[10px] text-slate-400">
                              {SDC_DEPOSIT_KIND_LABELS[row.depositKind] ?? row.depositKind}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div>
                              {INSTRUMENT_KIND_LABELS[row.incomingInstrumentKind] ?? row.incomingInstrumentKind} ·{' '}
                              <span className="font-mono-num font-semibold">{row.incomingInstrumentNumber}</span>
                            </div>
                            {row.layer === 'in_transit' && row.slipNumber && (
                              <div className="text-[11px] text-amber-800 font-mono-num">
                                قسيمة إرسال: {row.slipNumber} ({row.slipDate})
                              </div>
                            )}
                            {row.incomingStatementRef && (
                              <div className="text-[11px] text-emerald-800 font-mono-num">
                                كشف SDC: {row.incomingStatementRef} ({row.incomingStatementDate})
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono-num font-bold text-slate-900 whitespace-nowrap">
                            {formatDzd(row.amountCentimes)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Draft & Issued Batches List */}
          {batches.length > 0 && (
            <section className="bg-white border border-sky-200 rounded-xl overflow-hidden text-xs">
              <div className="px-5 py-3 border-b border-sky-200 bg-sky-50/40 font-bold text-sm text-sky-950">
                المسودات المحجوزة وشيكات المُرقين ({batches.length})
              </div>
              <div className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <div key={b.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        <span className="font-mono-num">{b.batchRef}</span> — {b.promoterName}
                      </div>
                      <div className="text-slate-600">
                        {BATCH_STATUS_LABELS[b.status] ?? b.status} · {b.annexRows.length} وديعة
                        {b.instrumentNumber ? ` · صك/مرجع ${b.instrumentNumber}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num font-bold text-slate-900">{formatDzd(b.totalAmountCentimes)}</span>
                      {b.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            data-testid={`open-draft-batch-${b.id}`}
                            onClick={() => onUpdateDraft({ activeBatchId: b.id, subView: 'payout' })}
                            className="px-3 py-1.5 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
                          >
                            تحرير الشيك للمسودة
                          </button>
                          <button
                            type="button"
                            data-testid={`cancel-draft-batch-${b.id}`}
                            onClick={() => handleCancelDraftBatch(b.id)}
                            className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 font-medium hover:bg-red-100"
                          >
                            إلغاء الحجز
                          </button>
                        </>
                      )}
                      {(b.status === 'issued' || b.status === 'paid') && (
                        <button
                          type="button"
                          onClick={() => onUpdateDraft({ activeBatchId: b.id, subView: 'payout' })}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50"
                        >
                          عرض الملحق
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Post-Clearance Attribution (for cleared VEFA/loan deposits not yet linked to a promoter) */}
          {unattributedCleared.length > 0 && (
            <section className="bg-white border border-teal-200 rounded-xl p-5 space-y-3 text-xs">
              <div className="font-bold text-sm text-teal-950">
                ودائع وقروض مرصودة بالكشف تنتظر النسبة لمرقٍ ومشروع ({unattributedCleared.length})
              </div>
              <p className="text-slate-600">
                يُسمح بنسبة وديعة القرض البنكي للترقية أو وديعة VEFA غير المنسوبة إلى مرقٍ عقاري هنا <strong>فقط بعد رصدها فعلياً بالكشف</strong> (لا يعمل على ملفات البيع العادي أو قبل الرصد).
              </p>
              <div className="divide-y divide-slate-100">
                {unattributedCleared.map((u) => {
                  const chosenPromId = Number(attrPromoterByDeposit[u.depositId] || summaries[0]?.partyId || 0);
                  const promProjects = allProjects.filter((p) => p.promoterPartyId === chosenPromId);
                  return (
                    <div key={u.depositId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900">
                          وديعة #{u.depositId} · <span className="font-mono-num">{u.dossierNumber ?? 'بدون ملف'}</span> · {u.payerName}
                        </div>
                        <div className="text-slate-500">
                          {SDC_DEPOSIT_KIND_LABELS[u.depositKind] ?? u.depositKind} · مرجع الكشف:{' '}
                          <span className="font-mono-num">{u.statementRef ?? '—'}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold text-emerald-800">{formatDzd(u.amountCentimes)}</span>
                        <select
                          value={String(chosenPromId)}
                          onChange={(e) =>
                            setAttrPromoterByDeposit((prev) => ({ ...prev, [u.depositId]: e.target.value }))
                          }
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                        >
                          {summaries.map((s) => (
                            <option key={s.partyId} value={s.partyId}>
                              {s.fullName}
                            </option>
                          ))}
                        </select>
                        <select
                          value={attrProjectByDeposit[u.depositId] ?? ''}
                          onChange={(e) =>
                            setAttrProjectByDeposit((prev) => ({ ...prev, [u.depositId]: e.target.value }))
                          }
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">بدون مشروع محدد</option>
                          {promProjects.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              {pr.projectName}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleAttributeClearedDeposit(u.depositId)}
                          className="px-3 py-1.5 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
                        >
                          نسبة للمرقي بعد الرصد
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 3: SINGLE CHEQUE/TRANSFER ISSUANCE & PRINTABLE ANNEX      */}
      {/* =================================================================== */}
      {draft.subView === 'payout' && (
        <div className="space-y-6" data-testid="promoter-subview-payout">
          {/* Issuance Form */}
          <form
            onSubmit={handleIssuePayout}
            className="no-print bg-white border border-teal-200 rounded-xl p-5 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-teal-950">
                <FileCheck2 className="w-4 h-4 text-teal-800" />
                <span>
                  {activeDraftBatch && activeDraftBatch.status === 'draft'
                    ? `تحرير الشيك الواحد للمسودة ${activeDraftBatch.batchRef}`
                    : 'تحرير الشيك الواحد / التحويل الموحد للمرقي من دفتر SDC'}
                </span>
              </div>
              {activeDraftBatch && (
                <button
                  type="button"
                  onClick={() => onUpdateDraft({ activeBatchId: null })}
                  className="text-xs text-slate-600 underline"
                >
                  العودة لاختيار المراجعة
                </button>
              )}
            </div>

            {!effectivePromoterOrReady(activeDraftBatch, selectedGreenRows.length, distinctSelectedPromoters.length) ? (
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 flex items-center justify-between gap-3">
                <span>اختر ودائع مرصودة تخص مرقياً واحداً من تبويب المراجعة الدورية أولاً، أو افتح مسودة محفوظة.</span>
                <button
                  type="button"
                  onClick={() => onUpdateDraft({ subView: 'review' })}
                  className="px-3 py-1.5 rounded-lg bg-teal-800 text-white font-medium"
                >
                  الذهاب للمراجعة الدورية
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-lg bg-teal-50/70 border border-teal-200">
                  <div>
                    <div className="text-slate-600">الأمر / المستفيد المقفل (Payee — شركة المرقي فقط)</div>
                    <div className="font-bold text-teal-950 text-sm mt-0.5" data-testid="payout-locked-payee">
                      {activeDraftBatch?.promoterName ?? effectivePayoutPromoter?.fullName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-600">المبلغ الموحد الصافي (دون اقتطاعات المرسوم 13-431)</div>
                    <div className="font-mono-num font-bold text-emerald-900 text-base mt-0.5" data-testid="payout-exact-total">
                      {formatDzd(
                        activeDraftBatch && activeDraftBatch.status === 'draft'
                          ? activeDraftBatch.totalAmountCentimes
                          : selectedDepositTotal
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-600">عدد الأقساط المجمعة</div>
                    <div className="font-mono-num font-bold text-slate-900 text-sm mt-0.5">
                      {activeDraftBatch && activeDraftBatch.status === 'draft'
                        ? activeDraftBatch.annexRows.length
                        : selectedGreenRows.length}{' '}
                      وديعة مرصودة بالكشف
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-600 block">أداة الصرف (من SDC حصراً)</span>
                    <select
                      value={draft.paymentMethod}
                      data-testid="promoter-payout-method"
                      onChange={(e) => onUpdateDraft({ paymentMethod: e.target.value as 'cheque' | 'transfer' })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="cheque">صك واحد من دفتر صكوك SDC</option>
                      <option value="transfer">أمر تحويل صادر من SDC (دون جذر صك)</option>
                    </select>
                  </label>

                  {draft.paymentMethod === 'cheque' ? (
                    <label className="space-y-1 md:col-span-2">
                      <span className="text-slate-600 block">دفتر صكوك SDC النشط</span>
                      <select
                        value={effectiveBookId}
                        data-testid="promoter-sdc-book-select"
                        onChange={(e) => onUpdateDraft({ sdcBookId: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono-num"
                      >
                        {sdcBooks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.bookLabel} — الورقة القادمة #{b.nextExpectedNumber}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="space-y-1 md:col-span-2">
                      <span className="text-slate-600 block">مرجع أمر التحويل الصادر من SDC</span>
                      <input
                        type="text"
                        required
                        data-testid="promoter-transfer-ref-input"
                        value={draft.externalRef}
                        onChange={(e) => onUpdateDraft({ externalRef: e.target.value })}
                        placeholder="VIR-SDC-PROM-2026-01"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                      />
                    </label>
                  )}

                  <label className="space-y-1">
                    <span className="text-slate-600 block">تاريخ التحرير</span>
                    <input
                      type="date"
                      required
                      value={draft.issueDate}
                      onChange={(e) => onUpdateDraft({ issueDate: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-slate-600 block">ملاحظات المكتب على الشيك والملحق (اختياري)</span>
                  <input
                    type="text"
                    value={draft.notes}
                    onChange={(e) => onUpdateDraft({ notes: e.target.value })}
                    placeholder="دفعة نهاية الشهر للمشاريع المرصودة بالكشف..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="text-slate-600 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-teal-800 shrink-0" />
                    <span>لن تُغلق الودائع كـ «مُسدَّدة» إلا عند مطابقة خصم مبلغ هذا الشيك كاملاً على كشف SDC.</span>
                  </div>
                  <button
                    type="submit"
                    disabled={sdcRecon.isDeficit}
                    data-testid="issue-promoter-payout-btn"
                    className="px-4 py-2 rounded-lg bg-teal-800 text-white font-bold hover:bg-teal-900 disabled:opacity-40"
                  >
                    إصدار الشيك الموحد وتوليد الملحق
                  </button>
                </div>
              </>
            )}
          </form>

          {/* Printable Consolidated Batch Annex */}
          {printableBatch && (
            <section
              data-testid="printable-promoter-annex"
              className="bg-white border border-slate-300 rounded-xl p-6 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-teal-800">ملحق الشيك / التحويل الموحد للمرقي العقاري (SDC)</div>
                  <h3 className="text-base font-bold text-slate-900">
                    {printableBatch.promoterName} — دفعة <span className="font-mono-num">{printableBatch.batchRef}</span>
                  </h3>
                  <div className="text-slate-600 font-mono-num">
                    RC: {printableBatch.rcNumber ?? '—'} · NIF: {printableBatch.nif ?? '—'} · الاعتماد: {printableBatch.promoterRegNumber ?? '—'}
                  </div>
                </div>
                <div className="text-left sm:text-right space-y-1">
                  <div className="font-bold text-sm text-slate-900">
                    {printableBatch.paymentMethod === 'transfer' ? 'تحويل SDC:' : 'شيك SDC رقم:'}{' '}
                    <span dir="ltr" className="font-mono-num">
                      {printableBatch.instrumentNumber ?? printableBatch.externalRef ?? '—'}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    تاريخ الإصدار: <span className="font-mono-num">{printableBatch.issueDate}</span> ·{' '}
                    {BATCH_STATUS_LABELS[printableBatch.status] ?? printableBatch.status}
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 font-medium hover:bg-slate-100"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة الملحق التفصيلي</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">الملف</th>
                      <th className="py-2 px-3">المكتتب / المودِع</th>
                      <th className="py-2 px-3">البنك</th>
                      <th className="py-2 px-3">المشروع</th>
                      <th className="py-2 px-3">سطر الكشف الوارد (SDC)</th>
                      <th className="py-2 px-3">المبلغ (دج)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {printableBatch.annexRows.map((row, idx) => (
                      <tr key={row.depositId}>
                        <td className="py-2 px-3 font-mono-num">{idx + 1}</td>
                        <td className="py-2 px-3 font-mono-num font-semibold">{row.dossierNumber}</td>
                        <td className="py-2 px-3">{row.payerName}</td>
                        <td className="py-2 px-3">{row.drawerBank ?? '—'}</td>
                        <td className="py-2 px-3">
                          {row.projectName ? `${row.projectName} (${row.projectRef})` : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono-num">
                          {row.incomingStatementRef ?? '—'} {row.incomingStatementDate ? `(${row.incomingStatementDate})` : ''}
                        </td>
                        <td className="py-2 px-3 font-mono-num font-semibold">{formatDzd(row.amountCentimes)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-teal-50/70 border-t-2 border-teal-700 font-bold">
                    <tr>
                      <td colSpan={6} className="py-2.5 px-3 text-teal-950">
                        إجمالي الملحق (مطابق 100% لمبلغ الشيك / التحويل الموحد):
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-teal-950" data-testid="annex-exact-total">
                        {formatDzd(printableBatch.annexRows.reduce((acc, r) => acc + r.amountCentimes, 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

function effectivePromoterOrReady(
  activeBatch: { status: string } | null,
  selectedCount: number,
  distinctPromoterCount: number
): boolean {
  if (activeBatch && activeBatch.status === 'draft') return true;
  return selectedCount > 0 && distinctPromoterCount === 1;
}
