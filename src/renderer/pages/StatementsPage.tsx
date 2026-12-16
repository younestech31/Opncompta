import React from 'react';
import { ArrowLeftRight, FileSpreadsheet, Upload } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { SdcDepositKind } from '../../domain/sdcSettlement';
import { AMOUNT_LAYER_STYLES, SDC_DEPOSIT_KIND_LABELS } from '../types';
import { parseStatementFile } from '../utils/statementParser';
import { AccountStatementDraft, SdcStatementDraft } from '../workspace/ledgerWorkspace';

interface StatementsPageProps {
  service: NotaryService;
  accountCode: AccountCode;
  operatorName: string;
  draft: AccountStatementDraft | SdcStatementDraft;
  onUpdateDraft: (patch: Partial<SdcStatementDraft>) => void;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const StatementsPage: React.FC<StatementsPageProps> = ({
  service,
  accountCode,
  operatorName,
  draft,
  onUpdateDraft,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const isSdc = accountCode === 'SDC';
  const sdcDraft = draft as SdcStatementDraft;
  const parties = service.getParties();
  const dossiers = service.getDossiers();
  const defaultPartyId = parties[0]?.id ? String(parties[0].id) : '';

  const statements = service.getStatements(accountCode);
  const lines = service.getStatementLines(accountCode);
  const openLines = lines.filter((l) => l.matchedJournalEntryId === null);
  const candidateInstruments = service
    .getInstruments(accountCode)
    .filter((i) => i.status !== 'cleared' && i.status !== 'cancelled');
  const reconciliation = service.computeCurrentReconciliation(accountCode);
  const unallocated = isSdc
    ? service.getTodayDashboard(new Date().toISOString().slice(0, 10)).unallocatedSdcItems
    : [];
  const promoterSummaries = isSdc ? service.getPromoterSummaries() : [];
  const promoterProjects = isSdc ? service.getPromoterProjects() : [];
  const attrPromoterEligible =
    isSdc && sdcDraft.attrKind !== 'price_fifth' && sdcDraft.attrKind !== 'arrhes';
  const filteredAttrProjects = sdcDraft.attrPromoterPartyId
    ? promoterProjects.filter((p) => p.promoterPartyId === Number(sdcDraft.attrPromoterPartyId))
    : [];

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (!draft.periodMonth || !draft.openingDzd.trim() || !draft.closingDzd.trim()) {
        throw new Error('أدخل فترة الكشف ورصيديه الافتتاحي والختامي من الكشف قبل الاستيراد.');
      }
      const { rows, fileHash } = await parseStatementFile(file);
      const res = service.importTreasuryStatement({
        accountCode,
        periodMonth: draft.periodMonth,
        openingBalanceCentimes: dzdToCentimes(draft.openingDzd),
        closingBalanceCentimes: dzdToCentimes(draft.closingDzd),
        sourceFilename: file.name,
        fileHash,
        rows,
        operatorName,
      });
      onRefresh();
      onSuccess(`تم استيراد ${res.importedCount} سطراً لكشف ${accountCode} وحساب معادلة المطابقة.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleMatchLine = () => {
    if (!draft.selectedLineId || !draft.selectedInstrumentId) return;
    try {
      service.matchStatementLineToInstrument({
        statementLineId: draft.selectedLineId,
        instrumentId: draft.selectedInstrumentId,
        operatorName,
      });
      onUpdateDraft({ selectedLineId: null, selectedInstrumentId: null });
      onRefresh();
      onSuccess(`تمت مطابقة سطر كشف ${accountCode} وتحويل الصك إلى محصّل فعلياً.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleAttributeUnallocated = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSdc || !sdcDraft.attrUnallocId) return;
    try {
      service.attributeUnallocatedSdcItem({
        unallocatedId: sdcDraft.attrUnallocId,
        dossierId: sdcDraft.attrDossierId ? Number(sdcDraft.attrDossierId) : null,
        partyId: Number(sdcDraft.attrPartyId || defaultPartyId),
        beneficiaryPartyId: sdcDraft.attrBeneficiaryPartyId ? Number(sdcDraft.attrBeneficiaryPartyId) : null,
        promoterPartyId:
          attrPromoterEligible && sdcDraft.attrPromoterPartyId ? Number(sdcDraft.attrPromoterPartyId) : null,
        promoterProjectId:
          attrPromoterEligible && sdcDraft.attrPromoterProjectId ? Number(sdcDraft.attrPromoterProjectId) : null,
        depositKind: sdcDraft.attrKind,
        operatorName,
      });
      onUpdateDraft({ attrUnallocId: null, attrPromoterPartyId: '', attrPromoterProjectId: '' });
      onRefresh();
      onSuccess('تمت نسبة البند غير المخصص في كشف SDC كتحويل مباشر إلى وديعة الزبون والملف بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const accentBorder = isSdc ? 'border-teal-200' : 'border-indigo-200';
  const headingColor = isSdc ? 'text-teal-950' : 'text-indigo-950';
  const primaryBtnCls = isSdc
    ? 'bg-teal-800 hover:bg-teal-900 text-white'
    : 'bg-indigo-900 hover:bg-indigo-950 text-white';
  const activeRowCls = isSdc ? 'bg-teal-50/70' : 'bg-indigo-50/70';

  return (
    <div className="space-y-6" data-testid={`workspace-statements-${accountCode}`}>
      <div>
        <h2 className={`text-xl font-bold ${headingColor}`}>
          كشف الخزينة والمطابقة — مساحة {accountCode}
        </h2>
        <p className="text-xs text-slate-600 mt-1">
          استيراد CSV، منع الأسطر المكررة بين الكشوف المتداخلة، ومطابقة 1-إلى-1 لنفس الحساب ({accountCode}) ونفس المبلغ بالسنتيم. استيراد Excel متوقف مؤقتاً لأسباب أمنية.
        </p>
      </div>

      {/* Reconciliation bar + CSV Import */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 text-xs">
        <div className={`bg-white border ${accentBorder} rounded-xl p-5 space-y-2`}>
          <div className={`font-bold text-sm ${headingColor}`}>معادلة المطابقة ({accountCode})</div>
          <div className="flex justify-between">
            <span className="text-slate-600">رصيد الكشف:</span>
            <span className="font-mono-num font-semibold">{formatDzd(reconciliation.statementBalanceCentimes)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">الرصيد النظري:</span>
            <span className="font-mono-num font-semibold">{formatDzd(reconciliation.expectedBalanceCentimes)}</span>
          </div>
          <div className="flex justify-between text-slate-500">
            <span>وارد قيد التحصيل:</span>
            <span className="font-mono-num">{formatDzd(reconciliation.depositedNotClearedIncomingCentimes)}</span>
          </div>
          <div className="flex justify-between text-slate-500">
            <span>صادر غير مصروف بالكشف:</span>
            <span className="font-mono-num">{formatDzd(reconciliation.uncashedOutgoingChequesCentimes)}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100">
            <span className="text-slate-700 font-medium">الفرق:</span>
            <span
              data-testid={`reconciliation-discrepancy-${accountCode}`}
              className={`font-mono-num font-bold ${reconciliation.isBalanced ? 'text-teal-800' : 'text-red-700'}`}
            >
              {formatDzd(reconciliation.discrepancyCentimes)}
            </span>
          </div>
        </div>

        <div className={`lg:col-span-2 bg-white border ${accentBorder} rounded-xl p-5 space-y-3`}>
          <div className={`flex items-center gap-2 font-bold text-sm ${headingColor}`}>
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>استيراد كشف خزينة ({accountCode}) — CSV فقط</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الشهر (YYYY-MM)</span>
              <input
                type="text"
                value={draft.periodMonth}
                onChange={(e) => onUpdateDraft({ periodMonth: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">رصيد الافتتاح (دج)</span>
              <input
                type="number"
                value={draft.openingDzd}
                onChange={(e) => onUpdateDraft({ openingDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">رصيد الإغلاق (دج)</span>
              <input
                type="number"
                value={draft.closingDzd}
                onChange={(e) => onUpdateDraft({ closingDzd: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-500">الأعمدة المدعومة: lineDate, debit, credit, bankReference, label</span>
            <label className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-medium cursor-pointer ${primaryBtnCls}`}>
              <Upload className="w-3.5 h-3.5" />
              <span>رفع ملف CSV ({accountCode})</span>
              <input type="file" accept=".csv" onChange={(e) => void handleFileUpload(e)} className="hidden" />
            </label>
          </div>
        </div>
      </div>

      {/* 1-to-1 Matching Workspace */}
      <div className={`bg-white border ${accentBorder} rounded-xl p-5 space-y-4 text-xs`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={`flex items-center gap-2 font-bold text-sm ${headingColor}`}>
            <ArrowLeftRight className="w-4 h-4 shrink-0" />
            <span>مطابقة 1-إلى-1 بين أسطر كشف {accountCode} والصكوك المودعة/الصادرة</span>
          </div>
          <button
            type="button"
            disabled={!draft.selectedLineId || !draft.selectedInstrumentId}
            onClick={handleMatchLine}
            className={`px-4 py-2 rounded-lg font-medium disabled:opacity-40 ${primaryBtnCls}`}
          >
            تثبيت المطابقة والتحصيل
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 font-semibold border-b border-slate-200">
              أسطر كشف {accountCode} غير المطابقة ({openLines.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {openLines.length === 0 ? (
                <div className="p-3 text-slate-500">لا توجد أسطر مفتوحة للمطابقة.</div>
              ) : (
                openLines.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => onUpdateDraft({ selectedLineId: l.id })}
                    className={`w-full p-3 text-right flex justify-between items-center gap-2 hover:bg-slate-50 ${
                      draft.selectedLineId === l.id ? activeRowCls : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{l.label}</div>
                      <div className="text-slate-500">
                        <span className="font-mono-num">{l.bankReference}</span> · {l.lineDate} ·{' '}
                        {l.direction === 'credit' ? 'دائن (+)' : 'مدين (-)'}
                      </div>
                    </div>
                    <span className="font-mono-num font-bold shrink-0">{formatDzd(l.amountCentimes)}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 font-semibold border-b border-slate-200">
              صكوك {accountCode} قيد التحصيل / الصرف ({candidateInstruments.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {candidateInstruments.length === 0 ? (
                <div className="p-3 text-slate-500">لا توجد صكوك بانتظار المطابقة.</div>
              ) : (
                candidateInstruments.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => onUpdateDraft({ selectedInstrumentId: i.id })}
                    className={`w-full p-3 text-right flex justify-between items-center gap-2 hover:bg-slate-50 ${
                      draft.selectedInstrumentId === i.id ? activeRowCls : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono-num text-[10px] font-bold ${
                            i.accountCode === 'SDC' ? 'bg-teal-100 text-teal-900' : 'bg-indigo-100 text-indigo-900'
                          }`}
                        >
                          {i.accountCode}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                            AMOUNT_LAYER_STYLES[i.amountLayer.layer] ?? ''
                          }`}
                        >
                          {i.amountLayer.labelAr}
                        </span>
                        <span>
                          {i.direction === 'in' ? 'وارد' : 'صادر'} · <span className="font-mono-num">{i.instrumentNumber}</span>
                        </span>
                      </div>
                      <div className="text-slate-500 truncate">
                        {i.drawerName} → {i.payeeName}
                      </div>
                    </div>
                    <span className="font-mono-num font-bold shrink-0">{formatDzd(i.amountCentimes)}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Unallocated SDC Credits Attribution (SDC Workspace Only) */}
      {isSdc && unallocated.length > 0 && (
        <section className="bg-white border border-amber-300 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-amber-950">
            تحويلات / دائنات SDC غير المنسوبة ({unallocated.length}) — القسم 3.8
          </h3>
          <div className="divide-y divide-slate-100">
            {unallocated.map((u) => (
              <div key={u.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">{u.label}</div>
                  <div className="text-slate-500">
                    المرجع: <span className="font-mono-num">{u.bankReference}</span> · التاريخ:{' '}
                    <span className="font-mono-num">{u.lineDate}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-num font-bold text-amber-900">{formatDzd(u.amountCentimes)}</span>
                  <button
                    type="button"
                    onClick={() => onUpdateDraft({ attrUnallocId: u.id })}
                    className="px-3 py-1.5 rounded-lg bg-teal-800 text-white font-medium hover:bg-teal-900"
                  >
                    نسبة لملف وزبون
                  </button>
                </div>
              </div>
            ))}
          </div>

          {sdcDraft.attrUnallocId !== null && (
            <form onSubmit={handleAttributeUnallocated} className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <label className="space-y-1">
                <span className="text-slate-600 block">الطرف المودِع</span>
                <select
                  value={sdcDraft.attrPartyId || defaultPartyId}
                  onChange={(e) => onUpdateDraft({ attrPartyId: e.target.value })}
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
                <span className="text-slate-600 block">المستفيد الشرعي (اختياري)</span>
                <select
                  value={sdcDraft.attrBeneficiaryPartyId}
                  onChange={(e) => onUpdateDraft({ attrBeneficiaryPartyId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">تلقائي من الملف / المودع</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">الملف</span>
                <select
                  value={sdcDraft.attrDossierId}
                  onChange={(e) => onUpdateDraft({ attrDossierId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">بدون ملف (معلّق)</option>
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.dossierNumber}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">نوع الوديعة</span>
                <select
                  value={sdcDraft.attrKind}
                  onChange={(e) => onUpdateDraft({ attrKind: e.target.value as SdcDepositKind })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {Object.entries(SDC_DEPOSIT_KIND_LABELS)
                    .filter(([k]) => k !== 'sequestre')
                    .map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                </select>
              </label>
              {attrPromoterEligible && (
                <>
                  <label className="space-y-1 md:col-span-2">
                    <span className="text-slate-600 block">المرقي العقاري (اختياري)</span>
                    <select
                      value={sdcDraft.attrPromoterPartyId}
                      data-testid="unalloc-promoter-select"
                      onChange={(e) =>
                        onUpdateDraft({ attrPromoterPartyId: e.target.value, attrPromoterProjectId: '' })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">غير منسوب لمرقٍ</option>
                      {promoterSummaries.map((pr) => (
                        <option key={pr.partyId} value={pr.partyId}>
                          {pr.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 md:col-span-2">
                    <span className="text-slate-600 block">مشروع الترقية (اختياري)</span>
                    <select
                      value={sdcDraft.attrPromoterProjectId}
                      data-testid="unalloc-promoter-project-select"
                      disabled={!sdcDraft.attrPromoterPartyId}
                      onChange={(e) => onUpdateDraft({ attrPromoterProjectId: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                    >
                      <option value="">اختر المشروع</option>
                      {filteredAttrProjects.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.projectName}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <div className="flex gap-2">
                <button type="submit" className="px-3 py-2 rounded-lg bg-teal-800 text-white font-medium">
                  تثبيت النسبة
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateDraft({ attrUnallocId: null })}
                  className="px-3 py-2 border rounded-lg"
                >
                  إلغاء
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Imported Statements History */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="px-5 py-3 border-b border-slate-200 font-bold text-sm text-slate-900">
          الكشوف المستوردة لحساب {accountCode} ({statements.length})
        </div>
        <div className="divide-y divide-slate-100">
          {statements.map((s) => (
            <div key={s.id} className="p-3.5 flex flex-wrap justify-between gap-2">
              <div>
                <span className="font-mono-num font-semibold text-slate-900">{s.periodMonth}</span> · {s.sourceFilename}
              </div>
              <div className="font-mono-num">
                إغلاق: <strong>{formatDzd(s.closingBalanceCentimes)}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
