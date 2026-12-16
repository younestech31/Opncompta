import React, { useState } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, FileCheck2 } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { calculateDossierQuote, TaxProfile } from '../../domain/tariffs';

interface TariffsPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const TariffsPage: React.FC<TariffsPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const tariff = service.getTariffVersion();
  const office = service.getOfficeConfig();
  const verifications = service.getTariffVerifications();

  // Interactive Calculator State
  const [actType, setActType] = useState('vente_ancien');
  const [taxProfile, setTaxProfile] = useState<TaxProfile>('ancien');
  const [prixDzd, setPrixDzd] = useState('2000000');
  const [retainedDzd, setRetainedDzd] = useState('');
  const [disbDzd, setDisbDzd] = useState('0');
  const [paidCash, setPaidCash] = useState(false);

  // Gazette verification modal state
  const [verifyTarget, setVerifyTarget] = useState<{
    targetTable: 'tariff_versions' | 'tariff_fee_brackets' | 'tariff_fixed_acts' | 'tariff_tax_rules';
    targetRowId: number;
    fieldOrCode: string;
    label: string;
    currentNumeric: number;
  } | null>(null);
  const [gazetteRef, setGazetteRef] = useState('');
  const [newNumericValue, setNewNumericValue] = useState('');

  const quote = (() => {
    try {
      return calculateDossierQuote({
        tariff,
        officeAssujettiTva: office?.assujettiTva ?? true,
        actType,
        taxProfile,
        prixDeclareCentimes: dzdToCentimes(prixDzd || '0'),
        valeurRetenueCentimes: retainedDzd.trim() ? dzdToCentimes(retainedDzd) : null,
        clientDisbursementsCentimes: dzdToCentimes(disbDzd || '0'),
        paidByCash: paidCash,
      });
    } catch {
      return null;
    }
  })();

  const handleConfirmVerify = (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    try {
      service.verifyTariffConfigTodo({
        tariffVersionId: tariff.id,
        targetTable: verifyTarget.targetTable,
        targetRowId: verifyTarget.targetRowId,
        fieldOrCode: verifyTarget.fieldOrCode,
        newNumericValue: newNumericValue.trim() ? Number(newNumericValue) : undefined,
        gazetteRef,
        operatorName,
      });
      setVerifyTarget(null);
      setGazetteRef('');
      setNewNumericValue('');
      onRefresh();
      onSuccess('تم تثبيت البند بمرجع الجريدة الرسمية وتوثيق TARIFF_CONFIG_VERIFIED.');
    } catch (err) {
      onError(err);
    }
  };

  const versionFlags = [
    {
      field: 'tva_is_config_todo',
      label: 'نسبة TVA التوثيقية (نقطة أساس = 1900 لـ 19%)',
      value: tariff.tvaRateBps,
      todo: tariff.tvaIsConfigTodo,
      impact: 'يمنع الوصل النهائي عند استعمال TVA',
    },
    {
      field: 'cash_ceiling_is_config_todo',
      label: 'سقف التنبيه النقدي الاستئناسي (بالسنتيم)',
      value: tariff.cashCeilingCentimes,
      todo: tariff.cashCeilingIsConfigTodo,
      impact: 'تحذير استئناسي عند تجاوز 100,000 دج — لا يمنع الوصل النهائي',
    },
    {
      field: 'registration_deadline_is_config_todo',
      label: 'مهلة التسجيل الجبائي (أيام)',
      value: tariff.registrationDeadlineDays,
      todo: tariff.registrationDeadlineIsConfigTodo,
      impact: 'تحذير فقط — لا يمنع الوصل النهائي',
    },
    {
      field: 'publicity_alert_is_config_todo',
      label: 'تنبيه الإشهار العقاري (أيام)',
      value: tariff.publicityAlertDays,
      todo: tariff.publicityAlertIsConfigTodo,
      impact: 'تحذير فقط — لا يمنع الوصل النهائي',
    },
    {
      field: 'dormant_deposit_is_config_todo',
      label: 'تنبيه الوديعة النائمة في SDC (أيام)',
      value: tariff.dormantDepositDays,
      todo: tariff.dormantDepositIsConfigTodo,
      impact: 'تحذير فقط — لا يمنع الوصل النهائي',
    },
    {
      field: 'fgcmpi_alert_is_config_todo',
      label: 'تنبيه انتهاء ضمان صندوق FGCMPI (أيام)',
      value: tariff.fgcmpiExpiryAlertDays,
      todo: tariff.fgcmpiAlertIsConfigTodo,
      impact: 'تحذير فقط — لا يمنع الوصل النهائي',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">التعريفة المؤرخة والحاسبة التوثيقية (Tarif & Calculateur)</h2>
        <p className="text-xs text-slate-600 mt-1">
          الإصدار الفعال: <span className="font-mono-num font-semibold">{tariff.versionCode}</span> · {tariff.financeLawRef}. لا
          توجد نسب مبرمجة صلباً؛ كل تعديل يمر عبر جدول التعريفة وتوثيق الجريدة الرسمية.
        </p>
      </div>

      {/* Interactive Calculator (supports 2M -> 35k, 10M -> 115k verification) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Calculator className="w-4 h-4 text-indigo-800" />
          <span>حاسبة الأتعاب التنازلية (المرسوم 08-243) ورسوم OPN</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="space-y-1">
            <span className="text-slate-600 block">نوع العقد</span>
            <select
              value={actType}
              onChange={(e) => setActType(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="vente_ancien">بيع عقار قديم (3% / 2% / 1%)</option>
              <option value="vefa">VEFA</option>
              <option value="donation">هبة</option>
              <option value="promesse">وعد بالبيع</option>
              <option value="hypotheque">رهن رسمي</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">النظام الجبائي OPN</span>
            <select
              value={taxProfile}
              onChange={(e) => setTaxProfile(e.target.value as TaxProfile)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="ancien">عادي (5% تسجيل + 1% إشهار)</option>
              <option value="vefa">VEFA</option>
              <option value="promesse">وعد بالبيع</option>
              <option value="social">سكن اجتماعي</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">الثمن المصرح (دج)</span>
            <input
              type="number"
              data-testid="calc-prix-input"
              value={prixDzd}
              onChange={(e) => setPrixDzd(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">القيمة المعتمدة (اختياري، دج)</span>
            <input
              type="number"
              value={retainedDzd}
              onChange={(e) => setRetainedDzd(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">مصاريف ملحقة (دج)</span>
            <input
              type="number"
              value={disbDzd}
              onChange={(e) => setDisbDzd(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
        </div>

        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={paidCash} onChange={(e) => setPaidCash(e.target.checked)} />
          <span>احتساب بفرض الدفع نقداً (يفعّل فحص سقف النقد)</span>
        </label>

        {quote && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-slate-200">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500">وعاء الحساب Base</div>
              <div className="font-mono-num text-base font-bold text-slate-900 mt-1" data-testid="calc-fee-base">
                {formatDzd(quote.feeBaseCentimes)}
              </div>
            </div>
            <div className="p-3 bg-indigo-50/70 rounded-lg border border-indigo-200">
              <div className="text-indigo-900">الأتعاب التوثيقية HT</div>
              <div className="font-mono-num text-base font-bold text-indigo-950 mt-1" data-testid="calc-fees-ht">
                {formatDzd(quote.feesHtCentimes)}
              </div>
              <div className="text-[11px] text-indigo-800 mt-0.5">
                TVA: <span className="font-mono-num">{formatDzd(quote.tvaCentimes)}</span>
              </div>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-slate-500">رسوم الخزينة OPN</div>
              <div className="font-mono-num text-base font-bold text-slate-900 mt-1">
                {formatDzd(quote.treasuryTaxesTotalCentimes)}
              </div>
            </div>
            <div className="p-3 bg-slate-900 text-white rounded-lg">
              <div className="text-slate-300">إجمالي OPN المطلوب</div>
              <div className="font-mono-num text-base font-bold mt-1">{formatDzd(quote.grandTotalOpnCentimes)}</div>
              <div className="text-[11px] text-amber-300 mt-0.5">
                {quote.canFinalizeReceipt
                  ? 'جاهز لوصل نهائي'
                  : `مسودة فقط (${quote.blockingConfigTodos.length} CONFIG_TODO)`}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* CONFIG_TODO Verification Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
            بنود التعريفة العامة والآجال (تثبيت الجريدة الرسمية)
          </div>
          <div className="divide-y divide-slate-100">
            {versionFlags.map((vf) => (
              <div key={vf.field} className="p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{vf.label}</div>
                  <div className="text-slate-500 mt-0.5">
                    القيمة: <span className="font-mono-num font-bold">{vf.value}</span> · {vf.impact}
                  </div>
                </div>
                {vf.todo ? (
                  <button
                    type="button"
                    data-testid={`verify-flag-${vf.field}`}
                    onClick={() => {
                      setVerifyTarget({
                        targetTable: 'tariff_versions',
                        targetRowId: tariff.id,
                        fieldOrCode: vf.field,
                        label: vf.label,
                        currentNumeric: vf.value,
                      });
                      setNewNumericValue(String(vf.value));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 shrink-0"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> تأكيد CONFIG_TODO
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-teal-800 font-medium shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" /> مثبّت
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
            قواعد الرسوم والضرائب ({tariff.taxRules.length})
          </div>
          <div className="divide-y divide-slate-100">
            {tariff.taxRules.map((rule) => (
              <div key={rule.id} className="p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">
                    {rule.labelAr} ({rule.taxProfile})
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    النسبة: <span className="font-mono-num font-bold">{(rule.rateBps / 100).toFixed(2)}%</span> ·{' '}
                    {rule.legalRef}
                  </div>
                </div>
                {rule.isConfigTodo ? (
                  <button
                    type="button"
                    data-testid={`verify-tax-${rule.id}`}
                    onClick={() => {
                      setVerifyTarget({
                        targetTable: 'tariff_tax_rules',
                        targetRowId: rule.id,
                        fieldOrCode: `${rule.taxProfile}:${rule.taxCode}`,
                        label: rule.labelAr,
                        currentNumeric: rule.rateBps,
                      });
                      setNewNumericValue(String(rule.rateBps));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 shrink-0"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> تأكيد CONFIG_TODO
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-teal-800 font-medium shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" /> مثبّت
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Fixed Acts & Placeholder Fee Brackets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
            العقود الثابتة (ملحق المرسوم 08-243 — {tariff.fixedActs.length})
          </div>
          <div className="divide-y divide-slate-100">
            {tariff.fixedActs.map((fa) => (
              <div key={fa.id} className="p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{fa.labelAr}</div>
                  <div className="text-slate-500 mt-0.5">
                    المبلغ: <span className="font-mono-num font-bold">{formatDzd(fa.fixedAmountCentimes)}</span> · {fa.legalRef}
                  </div>
                </div>
                {fa.isConfigTodo ? (
                  <button
                    type="button"
                    onClick={() => {
                      setVerifyTarget({
                        targetTable: 'tariff_fixed_acts',
                        targetRowId: fa.id,
                        fieldOrCode: `FIXED:${fa.actCode}`,
                        label: fa.labelAr,
                        currentNumeric: fa.fixedAmountCentimes,
                      });
                      setNewNumericValue(String(fa.fixedAmountCentimes));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 shrink-0"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> تأكيد CONFIG_TODO
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-teal-800 font-medium shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" /> مثبّت
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-slate-900">
            شطور الأتعاب الخاصة المنتظرة للتأكيد ({tariff.brackets.filter((b) => b.isConfigTodo).length})
          </div>
          <div className="divide-y divide-slate-100">
            {tariff.brackets.filter((b) => b.isConfigTodo).length === 0 ? (
              <div className="p-4 text-teal-800 font-medium">جميع شطور الأتعاب التنازلية والخاصة مثبّتة.</div>
            ) : (
              tariff.brackets
                .filter((b) => b.isConfigTodo)
                .map((b) => (
                  <div key={b.id} className="p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">نوع العقد: {b.actType}</div>
                      <div className="text-slate-500 mt-0.5">
                        النسبة: <span className="font-mono-num font-bold">{(b.rateBps / 100).toFixed(2)}%</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVerifyTarget({
                          targetTable: 'tariff_fee_brackets',
                          targetRowId: b.id,
                          fieldOrCode: `BRACKET:${b.actType}`,
                          label: `شطر أتعاب (${b.actType})`,
                          currentNumeric: b.rateBps,
                        });
                        setNewNumericValue(String(b.rateBps));
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 shrink-0"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" /> تأكيد CONFIG_TODO
                    </button>
                  </div>
                ))
            )}
          </div>
        </section>
      </div>

      {/* Verification Audit Log */}
      {verifications.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center gap-2 font-bold text-sm text-slate-900">
            <FileCheck2 className="w-4 h-4 text-teal-700" />
            <span>سجل التثبيت من الجريدة الرسمية (TARIFF_CONFIG_VERIFIED)</span>
          </div>
          <div className="divide-y divide-slate-100">
            {verifications.map((v) => (
              <div key={v.id} className="p-3.5 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-mono-num font-semibold text-slate-900">{v.fieldOrCode}</span> · المرجع:{' '}
                  <strong className="text-teal-900">{v.gazetteRef}</strong>
                </div>
                <div className="text-slate-500">
                  {v.verifiedBy} · <span className="font-mono-num">{v.verifiedAt.slice(0, 10)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Gazette Verification Modal */}
      {verifyTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleConfirmVerify} className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">تأكيد بند تعريفة بمرجع الجريدة الرسمية</h3>
            <div className="text-slate-700 font-medium">{verifyTarget.label}</div>
            <label className="block space-y-1">
              <span className="text-slate-600">القيمة الرقمية المؤكدة (نقطة أساس / سنتيم / يوم)</span>
              <input
                type="number"
                required
                value={newNumericValue}
                onChange={(e) => setNewNumericValue(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">مرجع الجريدة الرسمية (إلزامي)</span>
              <input
                type="text"
                required
                value={gazetteRef}
                onChange={(e) => setGazetteRef(e.target.value)}
                placeholder="مثال: الجريدة الرسمية رقم 84 — قانون المالية 2026 م. 12"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVerifyTarget(null)} className="px-3 py-1.5 border rounded-lg">
                إلغاء
              </button>
              <button type="submit" className="px-3 py-1.5 bg-slate-900 text-white rounded-lg font-medium">
                تثبيت وإزالة CONFIG_TODO
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
