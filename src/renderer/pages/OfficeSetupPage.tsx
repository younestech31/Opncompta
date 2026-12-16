import React, { useState } from 'react';
import { Download, Lock, Plus, ShieldCheck, Upload } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { SqliteWasmAdapter } from '../../db/adapters/sqliteWasmAdapter';
import {
  encryptBytesForBrowserBackup,
  triggerBlobDownload,
} from '../utils/browserCryptoBackup';

interface FirstBookDraft {
  bookLabel: string;
  seriesFrom: string;
  seriesTo: string;
  issuedAt: string;
}

const FirstBookFields: React.FC<{ account: AccountCode; value: FirstBookDraft; onChange: (value: FirstBookDraft) => void }> = ({ account, value, onChange }) => (
  <fieldset className="rounded-lg border border-slate-300 p-3 space-y-2 text-xs">
    <legend className="font-bold px-1">بيانات أول دفتر {account} كما هي في الدفتر</legend>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <label>تسمية الدفتر
        <input required value={value.bookLabel} onChange={(e) => onChange({ ...value, bookLabel: e.target.value })} className="w-full px-2 py-2 border rounded" />
      </label>
      <label>من رقم
        <input required type="number" min="1" step="1" value={value.seriesFrom} onChange={(e) => onChange({ ...value, seriesFrom: e.target.value })} className="w-full px-2 py-2 border rounded" />
      </label>
      <label>إلى رقم
        <input required type="number" min="1" step="1" value={value.seriesTo} onChange={(e) => onChange({ ...value, seriesTo: e.target.value })} className="w-full px-2 py-2 border rounded" />
      </label>
      <label>تاريخ إصدار الدفتر
        <input required type="date" value={value.issuedAt} onChange={(e) => onChange({ ...value, issuedAt: e.target.value })} className="w-full px-2 py-2 border rounded" />
      </label>
    </div>
  </fieldset>
);

interface OfficeSetupPageProps {
  service: NotaryService;
  adapter: SqliteWasmAdapter;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const OfficeSetupPage: React.FC<OfficeSetupPageProps> = ({
  service,
  adapter,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const office = service.getOfficeConfig();
  const accounts = service.getTreasuryAccounts();
  const books = service.getChequeBooks();
  const sdcAcc = accounts.find((a) => a.code === 'SDC');
  const opnAcc = accounts.find((a) => a.code === 'OPN');
  const sdcExistingBook = books.find((b) => b.accountCode === 'SDC');
  const opnExistingBook = books.find((b) => b.accountCode === 'OPN');

  const [notaryName, setNotaryName] = useState(office?.notaryName ?? '');
  const [officeAddress, setOfficeAddress] = useState(office?.officeAddress ?? '');
  const [wilayaTreasury, setWilayaTreasury] = useState(office?.wilayaTreasury ?? '');
  const [assujettiTva, setAssujettiTva] = useState<boolean | null>(office?.assujettiTva ?? null);

  const [sdcNumber, setSdcNumber] = useState(sdcAcc?.accountNumber ?? '');
  const [sdcRef, setSdcRef] = useState(sdcAcc?.certificateRef ?? '');
  const [opnNumber, setOpnNumber] = useState(opnAcc?.accountNumber ?? '');
  const [opnRef, setOpnRef] = useState(opnAcc?.certificateRef ?? '');
  const [sdcTitle, setSdcTitle] = useState(sdcAcc?.certificateTitle ?? '');
  const [sdcOpenedAt, setSdcOpenedAt] = useState(sdcAcc?.openedAt ?? '');
  const [sdcSignatory, setSdcSignatory] = useState(sdcAcc?.authorizedSignatory ?? '');
  const [opnTitle, setOpnTitle] = useState(opnAcc?.certificateTitle ?? '');
  const [opnOpenedAt, setOpnOpenedAt] = useState(opnAcc?.openedAt ?? '');
  const [opnSignatory, setOpnSignatory] = useState(opnAcc?.authorizedSignatory ?? '');
  const [sdcBook, setSdcBook] = useState<FirstBookDraft>({
    bookLabel: sdcExistingBook?.bookLabel ?? '', seriesFrom: sdcExistingBook ? String(sdcExistingBook.seriesFrom) : '',
    seriesTo: sdcExistingBook ? String(sdcExistingBook.seriesTo) : '', issuedAt: sdcExistingBook?.issuedAt ?? '',
  });
  const [opnBook, setOpnBook] = useState<FirstBookDraft>({
    bookLabel: opnExistingBook?.bookLabel ?? '', seriesFrom: opnExistingBook ? String(opnExistingBook.seriesFrom) : '',
    seriesTo: opnExistingBook ? String(opnExistingBook.seriesTo) : '', issuedAt: opnExistingBook?.issuedAt ?? '',
  });

  // New Cheque Book
  const [bookAccount, setBookAccount] = useState<AccountCode>('SDC');
  const [bookLabel, setBookLabel] = useState('');
  const [seriesFrom, setSeriesFrom] = useState('');
  const [seriesTo, setSeriesTo] = useState('');
  const [issuedAt, setIssuedAt] = useState('');

  // Oppose book inline state
  const [opposeBookId, setOpposeBookId] = useState<number | null>(null);
  const [opposeReason, setOpposeReason] = useState('');

  // Backup state
  const [backupPassphrase, setBackupPassphrase] = useState('');

  const handleSaveOffice = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (assujettiTva === null) throw new Error('يجب تحديد وضعية الخضوع للرسم على القيمة المضافة.');
      service.setupOfficeAndAccounts({
        office: {
          notaryName,
          officeAddress,
          wilayaTreasury,
          assujettiTva,
        },
        sdcAccount: {
          code: 'SDC',
          accountNumber: sdcNumber,
          certificateTitle: sdcTitle,
          certificateRef: sdcRef,
          openedAt: sdcOpenedAt,
          authorizedSignatory: sdcSignatory,
          certificateScanPath: sdcAcc?.certificateScanPath ?? null,
        },
        opnAccount: {
          code: 'OPN',
          accountNumber: opnNumber,
          certificateTitle: opnTitle,
          certificateRef: opnRef,
          openedAt: opnOpenedAt,
          authorizedSignatory: opnSignatory,
          certificateScanPath: opnAcc?.certificateScanPath ?? null,
        },
        sdcFirstBook: { ...sdcBook, seriesFrom: Number(sdcBook.seriesFrom), seriesTo: Number(sdcBook.seriesTo) },
        opnFirstBook: { ...opnBook, seriesFrom: Number(opnBook.seriesFrom), seriesTo: Number(opnBook.seriesTo) },
        operatorName,
      });
      onRefresh();
      onSuccess('تم تحديث بيانات المكتب وحسابي الخزينة (SDC و OPN) بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handleRegisterBook = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = service.registerChequeBook({
        accountCode: bookAccount,
        bookLabel,
        seriesFrom: Number(seriesFrom),
        seriesTo: Number(seriesTo),
        issuedAt,
        operatorName,
      });
      setBookLabel('');
      onRefresh();
      onSuccess(
        res.crossAccountOverlapWarning
          ? `تم تسجيل الدفتر لحساب ${bookAccount} مع تنبيه بتشابه الترقيم مع الحساب الآخر.`
          : `تم تسجيل دفتر الصكوك لحساب ${bookAccount} بنجاح.`
      );
    } catch (err) {
      onError(err);
    }
  };

  const handleOpposeBook = (bookId: number) => {
    try {
      service.opposeChequeBook(bookId, opposeReason, operatorName);
      setOpposeBookId(null);
      setOpposeReason('');
      onRefresh();
      onSuccess('تم تسجيل المعارضة على دفتر الصكوك وإغلاقه.');
    } catch (err) {
      onError(err);
    }
  };

  const handleExportBackup = async () => {
    try {
      if (window.notaryElectron?.isElectron) {
        const res = await window.notaryElectron.exportEncryptedBackup(backupPassphrase);
        if (res.ok) onSuccess(`تم حفظ النسخة المشفرة AES-256-GCM في: ${res.savedPath}`);
        return;
      }
      const bytes = adapter.exportBytes();
      const encrypted = await encryptBytesForBrowserBackup(bytes, backupPassphrase);
      triggerBlobDownload(encrypted, `notaire-backup-${new Date().toISOString().slice(0, 10)}.notarybak`, 'application/octet-stream');
      onSuccess('تم طلب تنزيل بيانات المعاينة المشفرة. تحقق من حفظ الملف؛ لا يشمل الوثائق وليس نسخة إنتاجية.');
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">إعداد المكتب والحسابات والنسخ المشفر</h2>
          <p className="text-xs text-slate-600 mt-1">
            شهادتا فتح حسابي الخزينة (SDC / OPN)، وضعية الخضوع للـ TVA ودفاتر الصكوك المستقلة.
          </p>
        </div>
        <span className="text-xs text-amber-800" role="status">
          إعادة ضبط البيانات التجريبية متوقفة لحماية البيانات الحالية؛ لا يوجد وضع تجريبي معزول بعد.
        </span>
      </div>

      {/* Office & Dual Accounts Form */}
      <form onSubmit={handleSaveOffice} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <h3 className="text-sm font-bold text-slate-900">1. بيانات المكتب وشهادتا الحسابين لدى الخزينة</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="space-y-1">
            <span className="text-slate-600 block">اسم الموثق / المكتب</span>
            <input
              type="text"
              required
              value={notaryName}
              onChange={(e) => setNotaryName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">عنوان المكتب</span>
            <input
              type="text"
              required
              value={officeAddress}
              onChange={(e) => setOfficeAddress(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">خزينة الولاية</span>
            <input
              type="text"
              required
              value={wilayaTreasury}
              onChange={(e) => setWilayaTreasury(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">وضعية الخضوع للـ TVA</span>
            <select required value={assujettiTva === null ? '' : assujettiTva ? 'yes' : 'no'}
              onChange={(e) => setAssujettiTva(e.target.value === '' ? null : e.target.value === 'yes')}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
              <option value="">اختر الوضعية الحقيقية</option>
              <option value="yes">خاضع للـ TVA</option>
              <option value="no">غير خاضع للـ TVA</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="p-4 rounded-lg border border-teal-200 bg-teal-50/40 space-y-3 text-xs">
            <div className="font-bold text-teal-900">حساب ودائع الزبائن (SDC)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">رقم حساب الخزينة كما في الشهادة</span>
                <input
                  type="text"
                  required
                  value={sdcNumber}
                  onChange={(e) => setSdcNumber(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">مرجع شهادة الفتح</span>
                <input
                  type="text"
                  required
                  value={sdcRef}
                  onChange={(e) => setSdcRef(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
            </div>
            <label className="block">عنوان الشهادة <input required value={sdcTitle} onChange={(e) => setSdcTitle(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
            <label className="block">تاريخ الفتح <input required type="date" value={sdcOpenedAt} onChange={(e) => setSdcOpenedAt(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
            <label className="block">الموقّع المخوّل <input required value={sdcSignatory} onChange={(e) => setSdcSignatory(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
          </div>

          <div className="p-4 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-3 text-xs">
            <div className="font-bold text-indigo-900">حساب المكتب (OPN)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">رقم حساب الخزينة كما في الشهادة</span>
                <input
                  type="text"
                  required
                  value={opnNumber}
                  onChange={(e) => setOpnNumber(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">مرجع شهادة الفتح</span>
                <input
                  type="text"
                  required
                  value={opnRef}
                  onChange={(e) => setOpnRef(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
            </div>
            <label className="block">عنوان الشهادة <input required value={opnTitle} onChange={(e) => setOpnTitle(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
            <label className="block">تاريخ الفتح <input required type="date" value={opnOpenedAt} onChange={(e) => setOpnOpenedAt(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
            <label className="block">الموقّع المخوّل <input required value={opnSignatory} onChange={(e) => setOpnSignatory(e.target.value)} className="w-full px-3 py-2 border rounded" /></label>
          </div>
        </div>
        {!sdcExistingBook && <FirstBookFields account="SDC" value={sdcBook} onChange={setSdcBook} />}
        {!opnExistingBook && <FirstBookFields account="OPN" value={opnBook} onChange={setOpnBook} />}

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            حفظ إعدادات المكتب والحسابين
          </button>
        </div>
      </form>

      {/* Cheque Books */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-slate-900">2. دفاتر الصكوك المنفصلة (Carnets de chèques SDC & OPN)</h3>
        <form onSubmit={handleRegisterBook} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs items-end">
          <label className="space-y-1">
            <span className="text-slate-600 block">الحساب</span>
            <select
              value={bookAccount}
              onChange={(e) => setBookAccount(e.target.value as AccountCode)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="SDC">SDC — ودائع الزبائن</option>
              <option value="OPN">OPN — المكتب</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">تسمية الدفتر</span>
            <input
              type="text"
              required
              value={bookLabel}
              onChange={(e) => setBookLabel(e.target.value)}
              placeholder="مثال: دفتر SDC-02"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">من رقم</span>
            <input
              type="number"
              required
              value={seriesFrom}
              onChange={(e) => setSeriesFrom(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">إلى رقم</span>
            <input
              type="number"
              required
              value={seriesTo}
              onChange={(e) => setSeriesTo(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600 block">تاريخ الاستلام</span>
            <input
              type="date"
              required
              value={issuedAt}
              onChange={(e) => setIssuedAt(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
            />
          </label>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة دفتر</span>
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border border-slate-200">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-2.5 text-right border-b border-slate-200">الحساب</th>
                <th className="p-2.5 text-right border-b border-slate-200">الدفتر</th>
                <th className="p-2.5 text-right border-b border-slate-200">السلسلة</th>
                <th className="p-2.5 text-right border-b border-slate-200">الرقم المنتظر التالي</th>
                <th className="p-2.5 text-right border-b border-slate-200">الحالة</th>
                <th className="p-2.5 text-right border-b border-slate-200">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {books.map((b) => (
                <tr key={b.id}>
                  <td className="p-2.5 font-mono-num font-semibold">{b.accountCode}</td>
                  <td className="p-2.5 font-medium text-slate-900">{b.bookLabel}</td>
                  <td className="p-2.5 font-mono-num">
                    {b.seriesFrom} — {b.seriesTo}
                  </td>
                  <td className="p-2.5 font-mono-num font-semibold text-slate-900">{b.nextExpectedNumber}</td>
                  <td className="p-2.5">
                    {b.status === 'active'
                      ? 'نشط (Actif)'
                      : b.status === 'opposed'
                      ? `معارض عليه (${b.closureReason ?? ''})`
                      : 'منتهٍ (Épuisé)'}
                  </td>
                  <td className="p-2.5">
                    {b.status === 'active' && (
                      opposeBookId === b.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={opposeReason}
                            onChange={(e) => setOpposeReason(e.target.value)}
                            placeholder="سبب المعارضة (ضياع/سرقة)"
                            className="px-2 py-1 border border-slate-300 rounded text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleOpposeBook(b.id)}
                            className="px-2 py-1 rounded bg-red-700 text-white"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setOpposeBookId(null)}
                            className="px-2 py-1 rounded border border-slate-300"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setOpposeBookId(b.id)}
                          className="text-red-700 hover:underline"
                        >
                          معارضة (Opposition)
                        </button>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Encryption & Backup */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <p className="text-xs text-red-800" role="alert">البرنامج للمعاينة فقط. قاعدة الواجهة غير مشفرة وغير موحدة مع قاعدة Electron، والتصدير لا يشمل الوثائق.</p>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">
              3. تصدير بيانات المعاينة المشفرة (ليس نسخة احتياطية إنتاجية)
            </h3>
          </div>
          <span className="text-xs text-slate-600">
            وضع قاعدة الواجهة: <strong className="font-mono-num text-slate-900">{adapter.mode}</strong> — لا يُثبت تشفير القاعدة
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 border border-slate-200 rounded-lg space-y-3">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-600" />
              <span>تصدير نسخة احتياطية مشفرة</span>
            </div>
            <input
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="عبارة مرور التشفير (8 أحرف فأكثر)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              disabled={Boolean(window.notaryElectron?.isElectron)}
              title={window.notaryElectron?.isElectron ? 'تصدير Electron متوقف حتى توحيد القاعدة' : undefined}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{window.notaryElectron?.isElectron ? 'تصدير Electron متوقف مؤقتاً' : 'تصدير بيانات المعاينة (.notarybak)'}</span>
            </button>
          </div>

          <div className="p-4 border border-amber-300 rounded-lg space-y-3 text-amber-900" role="status">
            <div className="font-semibold flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> الاستعادة متوقفة مؤقتاً
            </div>
            <p>لحماية البيانات الحالية لن تُستبدل أي قاعدة حتى اكتمال التحقق من النسخة والاستعادة الآمنة.</p>
          </div>
        </div>
      </div>
    </div>
  );
};
