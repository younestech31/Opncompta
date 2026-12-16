import React, { useState } from 'react';
import { ArrowLeftRight, FileSpreadsheet, Upload } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { SdcDepositKind } from '../../domain/sdcSettlement';
import { parseStatementFile } from '../utils/statementParser';

interface StatementsPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const StatementsPage: React.FC<StatementsPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const [accountCode, setAccountCode] = useState<AccountCode>('SDC');
  const [periodMonth, setPeriodMonth] = useState('');
  const [openingDzd, setOpeningDzd] = useState('');
  const [closingDzd, setClosingDzd] = useState('');

  // Matching selector
  const [selectedLineId, setSelectedLineId] = useState<number | null>(null);
  const [selectedInstrumentId, setSelectedInstrumentId] = useState<number | null>(null);

  // Unallocated attribution state
  const [attrUnallocId, setAttrUnallocId] = useState<number | null>(null);
  const [attrDossierId, setAttrDossierId] = useState<string>('');
  const [attrPartyId, setAttrPartyId] = useState<string>(service.getParties()[0]?.id ? String(service.getParties()[0].id) : '');
  const [attrKind, setAttrKind] = useState<SdcDepositKind>('contract_deposit');

  const statements = service.getStatements(accountCode);
  const lines = service.getStatementLines(accountCode);
  const openLines = lines.filter((l) => l.matchedJournalEntryId === null);
  const candidateInstruments = service
    .getInstruments(accountCode)
    .filter((i) => i.status !== 'cleared' && i.status !== 'cancelled');
  const reconciliation = service.computeCurrentReconciliation(accountCode);
  const unallocated = service.getTodayDashboard(new Date().toISOString().slice(0, 10)).unallocatedSdcItems;
  const parties = service.getParties();
  const dossiers = service.getDossiers();

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (!periodMonth || !openingDzd.trim() || !closingDzd.trim()) {
        throw new Error('أدخل فترة الكشف ورصيديه الافتتاحي والختامي من الكشف قبل الاستيراد.');
      }
      const { rows, fileHash } = await parseStatementFile(file);
      const res = service.importTreasuryStatement({
        accountCode,
        periodMonth,
        openingBalanceCentimes: dzdToCentimes(openingDzd),
        closingBalanceCentimes: dzdToCentimes(closingDzd),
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
    if (!selectedLineId || !selectedInstrumentId) return;
    try {
      service.matchStatementLineToInstrument({
        statementLineId: selectedLineId,
        instrumentId: selectedInstrumentId,
        operatorName,
      });
      setSelectedLineId(null);
      setSelectedInstrumentId(null);
      onRefresh();
      onSuccess(`تمت مطابقة سطر كشف ${accountCode} وتحويل الصك إلى محصّل فعلياً.`);
    } catch (err) {
      onError(err);
    }
  };

  const handleAttributeUnallocated = (e: React.FormEvent) => {
    e.preventDefault();
    if (!attrUnallocId) return;
    try {
      service.attributeUnallocatedSdcItem({
        unallocatedId: attrUnallocId,
        dossierId: attrDossierId ? Number(attrDossierId) : null,
        partyId: Number(attrPartyId),
        depositKind: attrKind,
        operatorName,
      });
      setAttrUnallocId(null);
      onRefresh();
      onSuccess('تمت نسبة البند غير المخصص في كشف SDC إلى وديعة الزبون والملف بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">كشوف الخزينة والمطابقة (Relevés & Rapprochement)</h2>
          <p className="text-xs text-slate-600 mt-1">
            استيراد CSV، منع الأسطر المكررة بين الكشوف المتداخلة، ومطابقة 1-إلى-1 بنفس الحساب ونفس المبلغ بالسنتيم. استيراد Excel متوقف مؤقتاً لأسباب أمنية.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-1 text-xs max-w-full">
          <button
            type="button"
            onClick={() => {
              setAccountCode('SDC');
              setSelectedLineId(null);
              setSelectedInstrumentId(null);
            }}
            className={`px-3 py-1.5 rounded-md font-medium ${accountCode === 'SDC' ? 'bg-teal-800 text-white' : 'text-slate-700'}`}
          >
            كشف حساب SDC
          </button>
          <button
            type="button"
            onClick={() => {
              setAccountCode('OPN');
              setSelectedLineId(null);
              setSelectedInstrumentId(null);
            }}
            className={`px-3 py-1.5 rounded-md font-medium ${accountCode === 'OPN' ? 'bg-indigo-900 text-white' : 'text-slate-700'}`}
          >
            كشف حساب OPN
          </button>
        </div>
      </div>

      {/* Reconciliation bar + CSV Import */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="font-bold text-sm text-slate-900">معادلة المطابقة ({accountCode})</div>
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

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <FileSpreadsheet className="w-4 h-4 text-slate-700" />
            <span>استيراد كشف خزينة ({accountCode}) — CSV فقط</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الشهر (YYYY-MM)</span>
              <input
                type="text"
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">رصيد الافتتاح (دج)</span>
              <input
                type="number"
                value={openingDzd}
                onChange={(e) => setOpeningDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">رصيد الإغلاق (دج)</span>
              <input
                type="number"
                value={closingDzd}
                onChange={(e) => setClosingDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-500">الأعمدة المدعومة: lineDate, debit, credit, bankReference, label</span>
            <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>رفع ملف CSV</span>
              <input type="file" accept=".csv" onChange={(e) => void handleFileUpload(e)} className="hidden" />
            </label>
          </div>
        </div>
      </div>

      {/* 1-to-1 Matching Workspace */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <ArrowLeftRight className="w-4 h-4 text-slate-700 shrink-0" />
            <span>مطابقة 1-إلى-1 بين أسطر كشف {accountCode} والصكوك المودعة/الصادرة</span>
          </div>
          <button
            type="button"
            disabled={!selectedLineId || !selectedInstrumentId}
            onClick={handleMatchLine}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium disabled:opacity-40"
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
                    onClick={() => setSelectedLineId(l.id)}
                    className={`w-full p-3 text-right flex justify-between items-center gap-2 hover:bg-slate-50 ${
                      selectedLineId === l.id ? 'bg-teal-50/70' : ''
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
                    onClick={() => setSelectedInstrumentId(i.id)}
                    className={`w-full p-3 text-right flex justify-between items-center gap-2 hover:bg-slate-50 ${
                      selectedInstrumentId === i.id ? 'bg-teal-50/70' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">
                        {i.direction === 'in' ? 'وارد' : 'صادر'} · <span className="font-mono-num">{i.instrumentNumber}</span>
                      </div>
                      <div className="text-slate-500 truncate">{i.drawerName} → {i.payeeName}</div>
                    </div>
                    <span className="font-mono-num font-bold shrink-0">{formatDzd(i.amountCentimes)}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Unallocated SDC Credits Attribution */}
      {accountCode === 'SDC' && unallocated.length > 0 && (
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
                    المرجع: <span className="font-mono-num">{u.bankReference}</span> · التاريخ: <span className="font-mono-num">{u.lineDate}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-num font-bold text-amber-900">{formatDzd(u.amountCentimes)}</span>
                  <button
                    type="button"
                    onClick={() => setAttrUnallocId(u.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium"
                  >
                    نسبة لملف وزبون
                  </button>
                </div>
              </div>
            ))}
          </div>

          {attrUnallocId !== null && (
            <form onSubmit={handleAttributeUnallocated} className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <label className="space-y-1">
                <span className="text-slate-600 block">الطرف المودع</span>
                <select
                  value={attrPartyId}
                  onChange={(e) => setAttrPartyId(e.target.value)}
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
                <span className="text-slate-600 block">الملف</span>
                <select
                  value={attrDossierId}
                  onChange={(e) => setAttrDossierId(e.target.value)}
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
                  value={attrKind}
                  onChange={(e) => setAttrKind(e.target.value as SdcDepositKind)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="contract_deposit">وديعة عقد</option>
                  <option value="arrhes">عربون</option>
                  <option value="loan_deposit">وديعة قرض</option>
                </select>
              </label>
              <div className="flex gap-2">
                <button type="submit" className="px-3 py-2 rounded-lg bg-teal-800 text-white font-medium">
                  تثبيت النسبة
                </button>
                <button type="button" onClick={() => setAttrUnallocId(null)} className="px-3 py-2 border rounded-lg">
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
