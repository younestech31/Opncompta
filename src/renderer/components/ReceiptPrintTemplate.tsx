import React from 'react';
import { Printer } from 'lucide-react';
import { formatDzd } from '../../domain/money';
import { ItemizedReceiptModel } from '../../domain/receipt';

interface ReceiptPrintTemplateProps {
  receiptNumber: string;
  notaryName: string;
  officeAddress: string;
  wilayaTreasury: string;
  opnAccountNumber: string;
  payerName: string;
  dossierNumber: string | null;
  issuedAt: string;
  operatorName: string;
  printCount: number;
  model: ItemizedReceiptModel;
  onPrint: () => void;
  onClose?: () => void;
}

export function buildPrintableReceiptHtml(props: Omit<ReceiptPrintTemplateProps, 'onPrint' | 'onClose'>): string {
  const sec1Rows =
    props.model.section1TreasuryTaxes.length === 0
      ? `<tr><td colspan="3">لا توجد حقوق خزينة مستحقة في هذا الوصل</td></tr>`
      : props.model.section1TreasuryTaxes
          .map(
            (t) =>
              `<tr><td>${t.labelAr}</td><td>${t.legalRef}</td><td style="text-align:left;font-family:monospace;direction:ltr">${formatDzd(
                t.amountCentimes
              )}</td></tr>`
          )
          .join('');

  const watermark =
    props.model.receiptStatus === 'draft'
      ? 'مسودة — قيّم غير مثبّتة من الجريدة الرسمية (CONFIG_TODO)'
      : props.printCount > 0
      ? 'نسخة / COPIE'
      : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>وصل OPN ${props.receiptNumber}</title>
<style>
  body { font-family: "IBM Plex Sans Arabic", Arial, sans-serif; color: #0f172a; padding: 28px; position: relative; }
  .watermark { position: fixed; top: 42%; left: 15%; right: 15%; text-align: center; font-size: 32px; color: rgba(180, 83, 9, 0.22); transform: rotate(-18deg); font-weight: bold; pointer-events: none; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; }
  h2 { font-size: 15px; margin: 18px 0 6px; padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: right; }
  th { background: #f8fafc; }
  .total-box { border: 2px solid #0f172a; padding: 10px 14px; margin-top: 16px; display: flex; justify-content: space-between; font-size: 16px; font-weight: bold; }
  .meta { font-size: 12px; color: #475569; margin-top: 18px; }
</style>
</head>
<body>
${watermark ? `<div class="watermark">${watermark}</div>` : ''}
<header>
  <div>
    <strong>${props.notaryName}</strong><br/>
    <span>${props.officeAddress}</span><br/>
    <span>حساب المكتب (OPN): ${props.opnAccountNumber} — ${props.wilayaTreasury}</span>
  </div>
  <div style="text-align:left">
    <strong>وصل قبض مفصّل (المرسوم 08-243 م.7)</strong><br/>
    <span>رقم الوصل: ${props.receiptNumber}</span><br/>
    <span>الحالة: ${props.model.receiptStatus === 'draft' ? 'مسودة (BROUILLON)' : 'نهائي (FINAL)'}</span><br/>
    <span>التاريخ: ${props.issuedAt.slice(0, 10)}</span>
  </div>
</header>
<p><strong>الدافع (Partie versante):</strong> ${props.payerName} ${
    props.dossierNumber ? `· <strong>الملف:</strong> ${props.dossierNumber}` : ''
  } ${props.model.isArt6Advance ? '· <strong>تسبيق المادة 6</strong>' : ''}</p>

<h2>القسم 1 — حقوق ومستحقات الخزينة العمومية (Droits dus au Trésor)</h2>
<table>
  <thead><tr><th>البيان</th><th>المرجع القانوني</th><th style="text-align:left">المبلغ</th></tr></thead>
  <tbody>${sec1Rows}</tbody>
</table>

<h2>القسم 2 — المصاريف الملحقة المصروفة لحساب الزبون (Débours justifiés)</h2>
<table>
  <tbody>
    <tr>
      <td>${props.model.section2ClientDisbursements.labelAr}</td>
      <td style="text-align:left;font-family:monospace;direction:ltr">${formatDzd(
        props.model.section2ClientDisbursements.amountCentimes
      )}</td>
    </tr>
  </tbody>
</table>

<h2>القسم 3 — الأتعاب التوثيقية والرسم على القيمة المضافة (Honoraires & TVA)</h2>
<table>
  <tbody>
    <tr><td>وعاء الحساب (Base = max(prix, valeur retenue))</td><td style="text-align:left;font-family:monospace;direction:ltr">${formatDzd(
      props.model.section3NotaryFees.feeBaseCentimes
    )}</td></tr>
    <tr><td>الأتعاب التوثيقية دون رسم (Honoraires HT — ${props.model.section3NotaryFees.tariffVersionCode})</td><td style="text-align:left;font-family:monospace;direction:ltr">${formatDzd(
      props.model.section3NotaryFees.feesHtCentimes
    )}</td></tr>
    <tr><td>الرسم على القيمة المضافة (TVA)</td><td style="text-align:left;font-family:monospace;direction:ltr">${formatDzd(
      props.model.section3NotaryFees.tvaCentimes
    )}</td></tr>
    <tr><td><strong>مجموع الأتعاب مع الرسم (Honoraires TTC)</strong></td><td style="text-align:left;font-family:monospace;direction:ltr"><strong>${formatDzd(
      props.model.section3NotaryFees.feesTtcCentimes
    )}</strong></td></tr>
  </tbody>
</table>

<div class="total-box">
  <span>المجموع الكلي للوصل على حساب OPN:</span>
  <span style="font-family:monospace;direction:ltr">${formatDzd(props.model.totalCentimes)}</span>
</div>
<div class="meta">
  المشغّل: ${props.operatorName} · رقم النسخة: ${props.printCount} · تنبيه: هذا الوصل خاص بحساب OPN ولا يشمل أي وديعة SDC.
</div>
</body>
</html>`;
}

export const ReceiptPrintTemplate: React.FC<ReceiptPrintTemplateProps> = (props) => {
  const isDraft = props.model.receiptStatus === 'draft';
  const watermark = isDraft
    ? 'مسودة — قيّم غير مثبّتة من الجريدة الرسمية (CONFIG_TODO)'
    : props.printCount > 0
    ? 'نسخة / COPIE'
    : null;

  return (
    <div className="bg-white border border-slate-300 rounded-xl p-4 sm:p-6 relative overflow-hidden">
      {watermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center"
        >
          <span className="text-2xl font-bold text-amber-700/15 -rotate-12 text-center px-6">
            {watermark}
          </span>
        </div>
      )}

      <div className="relative z-10 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="text-base font-bold text-slate-900">{props.notaryName}</div>
            <div className="text-xs text-slate-600 mt-0.5">{props.officeAddress}</div>
            <div className="text-xs text-indigo-800 font-medium mt-1">
              حساب المكتب (OPN): <span className="font-mono-num">{props.opnAccountNumber}</span> · {props.wilayaTreasury}
            </div>
          </div>

          <div className="text-right sm:text-left space-y-0.5 text-xs">
            <div className="text-sm font-bold text-slate-900">وصل قبض مفصّل — المرسوم 08-243 م. 7</div>
            <div>
              رقم الوصل: <span className="font-mono-num font-semibold">{props.receiptNumber}</span>
            </div>
            <div>
              الحالة:{' '}
              <span className={`font-semibold ${isDraft ? 'text-amber-800' : 'text-teal-800'}`}>
                {isDraft ? 'مسودة (Brouillon — CONFIG_TODO)' : 'نهائي (Final)'}
              </span>
            </div>
            <div>
              التاريخ: <span className="font-mono-num">{props.issuedAt.slice(0, 10)}</span> · الطبعات:{' '}
              <span className="font-mono-num">{props.printCount}</span>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-700 flex flex-wrap gap-3">
          <span>
            <strong className="text-slate-900">الدافع:</strong> {props.payerName}
          </span>
          {props.dossierNumber && (
            <>
              <span className="text-slate-300">·</span>
              <span>
                <strong className="text-slate-900">الملف:</strong>{' '}
                <span className="font-mono-num">{props.dossierNumber}</span>
              </span>
            </>
          )}
          {props.model.isArt6Advance && (
            <>
              <span className="text-slate-300">·</span>
              <span className="font-medium text-indigo-800">تسبيق وفق المادة 6 (Avance Art. 6)</span>
            </>
          )}
        </div>

        {/* Section 1 */}
        <div>
          <h4 className="text-xs font-semibold text-slate-800 mb-2">
            1. حقوق ومستحقات الخزينة العمومية (Droits et taxes dus au Trésor)
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2 text-right border-b border-slate-200">الحق / الرسم</th>
                  <th className="p-2 text-right border-b border-slate-200">المرجع</th>
                  <th className="p-2 text-left border-b border-slate-200">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {props.model.section1TreasuryTaxes.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="p-2 text-slate-500">
                      لا توجد رسوم خزينة مسجلة في هذا الوصل.
                    </td>
                  </tr>
                ) : (
                  props.model.section1TreasuryTaxes.map((t, idx) => (
                    <tr key={idx} className="border-b border-slate-100">
                      <td className="p-2 text-slate-900">{t.labelAr}</td>
                      <td className="p-2 text-slate-600">{t.legalRef}</td>
                      <td className="p-2 text-left font-mono-num font-medium whitespace-nowrap">{formatDzd(t.amountCentimes)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 2 */}
        <div>
          <h4 className="text-xs font-semibold text-slate-800 mb-2">
            2. المصاريف الملحقة المصروفة لحساب الزبون بسند (Débours justifiés)
          </h4>
          <div className="border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50/40">
            <span>{props.model.section2ClientDisbursements.labelAr}</span>
            <span className="font-mono-num font-medium">
              {formatDzd(props.model.section2ClientDisbursements.amountCentimes)}
            </span>
          </div>
        </div>

        {/* Section 3 */}
        <div>
          <h4 className="text-xs font-semibold text-slate-800 mb-2">
            3. الأتعاب التوثيقية والرسم على القيمة المضافة (Honoraires & TVA)
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-200">
              <tbody>
                <tr className="border-b border-slate-100">
                  <td className="p-2 text-slate-700">وعاء الحساب (Base = max(prix, valeur retenue))</td>
                  <td className="p-2 text-left font-mono-num whitespace-nowrap">{formatDzd(props.model.section3NotaryFees.feeBaseCentimes)}</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className="p-2 text-slate-700">
                    الأتعاب التوثيقية HT ({props.model.section3NotaryFees.tariffVersionCode})
                  </td>
                  <td className="p-2 text-left font-mono-num whitespace-nowrap">{formatDzd(props.model.section3NotaryFees.feesHtCentimes)}</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className="p-2 text-slate-700">الرسم على القيمة المضافة (TVA)</td>
                  <td className="p-2 text-left font-mono-num whitespace-nowrap">{formatDzd(props.model.section3NotaryFees.tvaCentimes)}</td>
                </tr>
                <tr className="bg-slate-50 font-semibold">
                  <td className="p-2 text-slate-900">مجموع الأتعاب مع الرسم (Honoraires TTC)</td>
                  <td className="p-2 text-left font-mono-num whitespace-nowrap">{formatDzd(props.model.section3NotaryFees.feesTtcCentimes)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="border-2 border-slate-900 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900">المجموع الكلي المستحق على OPN:</span>
          <span className="font-mono-num text-base font-bold text-slate-900">{formatDzd(props.model.totalCentimes)}</span>
        </div>

        <div className="no-print flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500">
          <span>المشغّل: {props.operatorName}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={props.onPrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 font-medium"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة / تصدير PDF</span>
            </button>
            {props.onClose && (
              <button
                type="button"
                onClick={props.onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100"
              >
                إغلاق
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
