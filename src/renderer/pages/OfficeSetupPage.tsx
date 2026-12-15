import React, { useState } from 'react';
import { Download, Lock, Plus, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { AccountCode } from '../../domain/errors';
import { SqliteWasmAdapter } from '../../db/adapters/sqliteWasmAdapter';
import {
  decryptBytesFromBrowserBackup,
  encryptBytesForBrowserBackup,
  triggerBlobDownload,
} from '../utils/browserCryptoBackup';

interface OfficeSetupPageProps {
  service: NotaryService;
  adapter: SqliteWasmAdapter;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
  onResetDemo: () => Promise<void>;
}

export const OfficeSetupPage: React.FC<OfficeSetupPageProps> = ({
  service,
  adapter,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
  onResetDemo,
}) => {
  const office = service.getOfficeConfig();
  const accounts = service.getTreasuryAccounts();
  const books = service.getChequeBooks();
  const sdcAcc = accounts.find((a) => a.code === 'SDC');
  const opnAcc = accounts.find((a) => a.code === 'OPN');

  const [notaryName, setNotaryName] = useState(office?.notaryName ?? '');
  const [officeAddress, setOfficeAddress] = useState(office?.officeAddress ?? '');
  const [wilayaTreasury, setWilayaTreasury] = useState(office?.wilayaTreasury ?? '');
  const [assujettiTva, setAssujettiTva] = useState(office?.assujettiTva ?? true);

  const [sdcNumber, setSdcNumber] = useState(sdcAcc?.accountNumber ?? '');
  const [sdcRef, setSdcRef] = useState(sdcAcc?.certificateRef ?? '');
  const [opnNumber, setOpnNumber] = useState(opnAcc?.accountNumber ?? '');
  const [opnRef, setOpnRef] = useState(opnAcc?.certificateRef ?? '');

  // New Cheque Book
  const [bookAccount, setBookAccount] = useState<AccountCode>('SDC');
  const [bookLabel, setBookLabel] = useState('');
  const [seriesFrom, setSeriesFrom] = useState('1051');
  const [seriesTo, setSeriesTo] = useState('1100');
  const [issuedAt, setIssuedAt] = useState(new Date().toISOString().slice(0, 10));

  // Oppose book inline state
  const [opposeBookId, setOpposeBookId] = useState<number | null>(null);
  const [opposeReason, setOpposeReason] = useState('');

  // Backup state
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');

  const handleSaveOffice = (e: React.FormEvent) => {
    e.preventDefault();
    try {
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
          certificateTitle: sdcAcc?.certificateTitle ?? `SDC — ${wilayaTreasury}`,
          certificateRef: sdcRef,
          openedAt: sdcAcc?.openedAt ?? new Date().toISOString().slice(0, 10),
          authorizedSignatory: sdcAcc?.authorizedSignatory ?? notaryName,
        },
        opnAccount: {
          code: 'OPN',
          accountNumber: opnNumber,
          certificateTitle: opnAcc?.certificateTitle ?? `OPN — ${wilayaTreasury}`,
          certificateRef: opnRef,
          openedAt: opnAcc?.openedAt ?? new Date().toISOString().slice(0, 10),
          authorizedSignatory: opnAcc?.authorizedSignatory ?? notaryName,
        },
        sdcFirstBook: {
          bookLabel: 'دفتر SDC-01',
          seriesFrom: 1001,
          seriesTo: 1050,
          issuedAt: '2026-01-15',
        },
        opnFirstBook: {
          bookLabel: 'دفتر OPN-01',
          seriesFrom: 2001,
          seriesTo: 2050,
          issuedAt: '2026-01-15',
        },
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
      onSuccess('تم تصدير النسخة الاحتياطية المشفرة (AES-256-GCM) وتنزيلها محلياً.');
    } catch (err) {
      onError(err);
    }
  };

  const handleRestoreBackup = async () => {
    try {
      if (window.notaryElectron?.isElectron) {
        const res = await window.notaryElectron.restoreEncryptedBackup(restorePassphrase);
        if (res.ok) {
          onRefresh();
          onSuccess('تمت استعادة النسخة المشفرة إلى قاعدة بيانات المكتب بنجاح.');
        }
        return;
      }
    } catch (err) {
      onError(err);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = new Uint8Array(await file.arrayBuffer());
      const decrypted = await decryptBytesFromBrowserBackup(raw, restorePassphrase);
      const { saveSnapshotToIndexedDb } = await import('../../db/adapters/sqliteWasmAdapter');
      await saveSnapshotToIndexedDb(decrypted);
      onSuccess('تم فك تشفير النسخة واستعادتها في التخزين المحلي. سيتم تحديث الصفحة لتحميل القاعدة المستعادة.');
      window.setTimeout(() => window.location.reload(), 600);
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
            شهادتا فتح حسابي الخزينة (SDC / OPN)، وضعية الخضوع للـ TVA، دفاتر الصكوك المستقلة، والتشفير المحلي.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onResetDemo()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>إعادة ضبط البيانات التجريبية</span>
        </button>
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
          <label className="flex items-center gap-2 pt-5">
            <input
              type="checkbox"
              checked={assujettiTva}
              onChange={(e) => setAssujettiTva(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="text-slate-800 font-medium">المكتب خاضع للـ TVA (Assujetti TVA)</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="p-4 rounded-lg border border-teal-200 bg-teal-50/40 space-y-3 text-xs">
            <div className="font-bold text-teal-900">حساب ودائع الزبائن (SDC)</div>
            <div className="grid grid-cols-2 gap-3">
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
          </div>

          <div className="p-4 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-3 text-xs">
            <div className="font-bold text-indigo-900">حساب المكتب (OPN)</div>
            <div className="grid grid-cols-2 gap-3">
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
          </div>
        </div>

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
        <form onSubmit={handleRegisterBook} className="grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end">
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
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">
              3. التشفير والنسخ الاحتياطي المشفر (AES-256-GCM + SQLCipher)
            </h3>
          </div>
          <span className="text-xs text-slate-600">
            وضع قاعدة البيانات الحالي:{' '}
            <strong className="font-mono-num text-slate-900">{office?.dbCipherMode ?? adapter.mode}</strong>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير نسخة مشفرة (.notarybak)</span>
            </button>
          </div>

          <div className="p-4 border border-slate-200 rounded-lg space-y-3">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-slate-600" />
              <span>فك تشفير واستعادة نسخة</span>
            </div>
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="عبارة مرور النسخة"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
            {window.notaryElectron?.isElectron ? (
              <button
                type="button"
                onClick={() => void handleRestoreBackup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-100"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>اختيار ملف النسخة المشفرة (.notaryenc)</span>
              </button>
            ) : (
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-100 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>اختيار ملف النسخة واستعادته (.notarybak)</span>
                <input type="file" accept=".notarybak" onChange={(e) => void handleRestoreFile(e)} className="hidden" />
              </label>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
