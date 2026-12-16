import React, { useState } from 'react';
import { Check, Download, FileCheck2, FolderPlus, Lock, UserPlus } from 'lucide-react';
import { NotaryService } from '../../db/repositories/notaryService';
import { DossierStatus, DossierType } from '../../domain/dossiers';
import { dzdToCentimes, formatDzd } from '../../domain/money';
import { TaxProfile } from '../../domain/tariffs';
import {
  AMOUNT_LAYER_STYLES,
  DOSSIER_STATUS_LABELS,
  DOSSIER_TYPE_LABELS,
  SDC_DEPOSIT_KIND_LABELS,
  SDC_DEPOSIT_STATUS_LABELS,
} from '../types';
import { triggerBlobDownload } from '../utils/browserCryptoBackup';

interface DossiersPageProps {
  service: NotaryService;
  operatorName: string;
  onRefresh: () => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown) => void;
}

export const DossiersPage: React.FC<DossiersPageProps> = ({
  service,
  operatorName,
  onRefresh,
  onSuccess,
  onError,
}) => {
  const parties = service.getParties();
  const dossiers = service.getDossiers();
  const sdcDeposits = service.getSdcDeposits();
  const opnInstruments = service.getInstruments('OPN');
  const opnReceipts = service.getOpnReceipts();

  // New Party State
  const [partyType, setPartyType] = useState<'natural' | 'legal'>('natural');
  const [isResident, setIsResident] = useState(true);
  const [fullName, setFullName] = useState('');
  const [address, setAddress] = useState('');
  const [nin, setNin] = useState('');
  const [passport, setPassport] = useState('');
  const [rcNumber, setRcNumber] = useState('');
  const [nif, setNif] = useState('');
  const [promoterRegNumber, setPromoterRegNumber] = useState('');
  const [beneficialOwner, setBeneficialOwner] = useState('');

  // New Dossier State
  const [dossierNumber, setDossierNumber] = useState('');
  const [dossierType, setDossierType] = useState<DossierType>('vente_ancien');
  const [taxProfile, setTaxProfile] = useState<TaxProfile>('ancien');
  const [prixDzd, setPrixDzd] = useState('');
  const [valeurRetenueDzd, setValeurRetenueDzd] = useState('');
  const [propertyRef, setPropertyRef] = useState('');
  const [feePayerId, setFeePayerId] = useState<string>(parties[0]?.id ? String(parties[0].id) : '');
  const [counterpartyId, setCounterpartyId] = useState<string>('');
  const [counterpartyRole, setCounterpartyRole] = useState<'seller' | 'promoter' | 'manager' | 'other'>('seller');
  const [releaseDesc, setReleaseDesc] = useState('');

  // CTRF manual export state
  const [ctrfDossierId, setCtrfDossierId] = useState<number | null>(null);
  const [ctrfReason, setCtrfReason] = useState('');

  // Condition fulfillment evidence ref
  const [evidenceInput, setEvidenceInput] = useState<Record<number, string>>({});

  const handleCreateParty = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      service.createParty({
        partyType,
        isResident,
        fullName,
        address,
        nin: partyType === 'natural' ? nin : null,
        passportOrForeignId: partyType === 'natural' && !isResident ? passport : null,
        rcNumber: partyType === 'legal' ? rcNumber : null,
        nif: partyType === 'legal' ? nif : null,
        promoterRegNumber: partyType === 'legal' && promoterRegNumber.trim() ? promoterRegNumber.trim() : null,
        beneficialOwnerName: partyType === 'legal' ? beneficialOwner : null,
        beneficialOwnerDeclaredAt: partyType === 'legal' && beneficialOwner.trim() ? new Date().toISOString().slice(0, 10) : null,
        operatorName,
      });
      setFullName('');
      setAddress('');
      setNin('');
      setPassport('');
      setRcNumber('');
      setNif('');
      setPromoterRegNumber('');
      setBeneficialOwner('');
      onRefresh();
      onSuccess('تم تسجيل الطرف في قاعدة البيانات بنجاح.');
    } catch (err) {
      onError(err);
    }
  };

  const handleCreateDossier = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const dossierPartiesList: Array<{ partyId: number; role: string }> = [];
      if (feePayerId) {
        dossierPartiesList.push({ partyId: Number(feePayerId), role: 'buyer' });
      }
      if (counterpartyId && counterpartyId !== feePayerId) {
        dossierPartiesList.push({ partyId: Number(counterpartyId), role: counterpartyRole });
      }
      service.createDossier({
        dossierNumber,
        dossierType,
        taxProfile,
        prixDeclareCentimes: dzdToCentimes(prixDzd),
        valeurRetenueCentimes: valeurRetenueDzd.trim() ? dzdToCentimes(valeurRetenueDzd) : null,
        propertyRef,
        feePayerPartyId: feePayerId ? Number(feePayerId) : null,
        parties: dossierPartiesList,
        releaseConditions: releaseDesc.trim() ? [{ conditionType: 'publication', description: releaseDesc.trim() }] : [],
        operatorName,
      });
      setDossierNumber('');
      setPropertyRef('');
      setCounterpartyId('');
      setReleaseDesc('');
      onRefresh();
      onSuccess('تم فتح الملف التوثيقي وربطه بإصدار التعريفة الساري.');
    } catch (err) {
      onError(err);
    }
  };

  const handleCloseDossier = (dossierId: number) => {
    try {
      service.updateDossierMilestones({
        dossierId,
        status: 'closed',
        operatorName,
      });
      onRefresh();
      onSuccess('تم إغلاق الملف بعد التحقق من تصفية جميع ودائع SDC وشروط الإفراج.');
    } catch (err) {
      onError(err);
    }
  };

  const handleAdvanceStatus = (dossierId: number, status: DossierStatus) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      service.updateDossierMilestones({
        dossierId,
        status,
        signedAt: status === 'signed' ? today : undefined,
        registeredAt: status === 'registered' ? today : undefined,
        publishedAt: status === 'published' ? today : undefined,
        operatorName,
      });
      onRefresh();
      onSuccess(`تم تحديث حالة الملف إلى: ${DOSSIER_STATUS_LABELS[status]}`);
    } catch (err) {
      onError(err);
    }
  };

  const handleFulfillCondition = (conditionId: number) => {
    try {
      service.fulfillReleaseCondition(conditionId, evidenceInput[conditionId] ?? '', operatorName);
      onRefresh();
      onSuccess('تم توثيق استيفاء شرط الإفراج للوديعة.');
    } catch (err) {
      onError(err);
    }
  };

  const handleExportCtrf = async () => {
    if (!ctrfDossierId) return;
    try {
      const json = service.exportCtrfBundle(ctrfDossierId, ctrfReason || 'مراجعة امتثال يدوية', operatorName);
      if (window.notaryElectron?.isElectron) {
        await window.notaryElectron.exportCtrfJson(json, `ctrf-dossier-${ctrfDossierId}.json`);
      } else {
        triggerBlobDownload(json, `ctrf-dossier-${ctrfDossierId}.json`, 'application/json');
      }
      setCtrfDossierId(null);
      setCtrfReason('');
      onRefresh();
      onSuccess('تم تحضير حزمة CTRF للتصدير اليدوي وتدوين القرار في سجل الامتثال (لا إرسال آلي).');
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">الملفات التوثيقية والأطراف (Dossiers & Parties)</h2>
        <p className="text-xs text-slate-600 mt-1">
          تحديد الأطراف (القانون 05-01 والمرسوم 26-163 للمستفيد الحقيقي)، وعاء الأتعاب = max(الثمن المصرح، القيمة المعتمدة)، وشروط الإغلاق.
        </p>
      </div>

      {/* Create Party & Create Dossier side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleCreateParty} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <UserPlus className="w-4 h-4 text-slate-700" />
            <span>إضافة طرف جديد (شخص طبيعي أو معنوي)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الصفة</span>
              <select
                value={partyType}
                onChange={(e) => setPartyType(e.target.value as 'natural' | 'legal')}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="natural">شخص طبيعي (Personne physique)</option>
                <option value="legal">شخص معنوي (Personne morale)</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pt-1 sm:pt-5">
              <input type="checkbox" checked={isResident} onChange={(e) => setIsResident(e.target.checked)} />
              <span>مقيم بالجزائر (Résident)</span>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الاسم الكامل / التسمية</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">العنوان</span>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
          </div>
          {partyType === 'natural' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">رقم التعريف الوطني (NIN)</span>
                <input
                  type="text"
                  value={nin}
                  onChange={(e) => setNin(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              {!isResident && (
                <label className="space-y-1">
                  <span className="text-slate-600 block">جواز السفر / هوية أجنبية (لغير المقيم)</span>
                  <input
                    type="text"
                    value={passport}
                    onChange={(e) => setPassport(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </label>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="space-y-1">
                <span className="text-slate-600 block">السجل التجاري (RC)</span>
                <input
                  type="text"
                  value={rcNumber}
                  onChange={(e) => setRcNumber(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">الرقم الجبائي (NIF)</span>
                <input
                  type="text"
                  value={nif}
                  onChange={(e) => setNif(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">قيد المرقي العقاري (اختياري)</span>
                <input
                  type="text"
                  value={promoterRegNumber}
                  onChange={(e) => setPromoterRegNumber(e.target.value)}
                  placeholder="AG-PROM-..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 block">المستفيد الحقيقي (26-163)</span>
                <input
                  type="text"
                  value={beneficialOwner}
                  onChange={(e) => setBeneficialOwner(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </label>
            </div>
          )}
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800">
              تسجيل الطرف
            </button>
          </div>
        </form>

        <form onSubmit={handleCreateDossier} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <FolderPlus className="w-4 h-4 text-slate-700" />
            <span>فتح ملف توثيقي جديد (Nouveau dossier)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">رقم الملف</span>
              <input
                type="text"
                required
                value={dossierNumber}
                onChange={(e) => setDossierNumber(e.target.value)}
                placeholder="DOS-2026-025"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">نوع العقد</span>
              <select
                value={dossierType}
                onChange={(e) => setDossierType(e.target.value as DossierType)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(DOSSIER_TYPE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">النظام الجبائي</span>
              <select
                value={taxProfile}
                onChange={(e) => setTaxProfile(e.target.value as TaxProfile)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="ancien">عادي (5% + 1%)</option>
                <option value="vefa">ترقية عقارية VEFA</option>
                <option value="promesse">وعد بالبيع (2.5%)</option>
                <option value="social">سكن اجتماعي</option>
                <option value="public_program">برنامج عمومي</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الثمن المصرح به (دج)</span>
              <input
                type="number"
                required
                value={prixDzd}
                onChange={(e) => setPrixDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">القيمة المعتمدة (اختياري، دج)</span>
              <input
                type="number"
                value={valeurRetenueDzd}
                onChange={(e) => setValeurRetenueDzd(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">الطرف الدافع للرسوم</span>
              <select
                value={feePayerId}
                onChange={(e) => setFeePayerId(e.target.value)}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">الطرف المقابل / المستفيد (بائع / مرقّي / مسيّر — اختياري)</span>
              <select
                value={counterpartyId}
                onChange={(e) => setCounterpartyId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">— بدون طرف ثانٍ —</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">صفة الطرف المقابل في العقد</span>
              <select
                value={counterpartyRole}
                onChange={(e) =>
                  setCounterpartyRole(e.target.value as 'seller' | 'promoter' | 'manager' | 'other')
                }
                disabled={!counterpartyId}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
              >
                <option value="seller">بائع (Vendeur — خُمس الثمن م.256)</option>
                <option value="promoter">مرقّي عقاري (Promoteur — VEFA)</option>
                <option value="manager">مسيّر الشركة (Gérant — م.567 ق.ت)</option>
                <option value="other">طرف / مستفيد آخر (Autre)</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-600 block">المرجع العقاري / المحافظة</span>
              <input
                type="text"
                value={propertyRef}
                onChange={(e) => setPropertyRef(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">شرط إفراج للوديعة (اختياري)</span>
              <input
                type="text"
                value={releaseDesc}
                onChange={(e) => setReleaseDesc(e.target.value)}
                placeholder="مثال: إشهار العقد بالمحافظة العقارية"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800">
              فتح الملف
            </button>
          </div>
        </form>
      </div>

      {/* Dossiers Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">قائمة الملفات التوثيقية ({dossiers.length})</h3>
          <span className="text-xs text-slate-500">الإغلاق مرفوض آلياً إذا بقيت وديعة SDC غير مصفّاة</span>
        </div>
        <div className="divide-y divide-slate-200">
          {dossiers.map((d) => (
            <div key={d.id} className="p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-sm font-bold text-slate-900">{d.dossierNumber}</span>
                    <span className="text-slate-300">·</span>
                    <span className="font-medium text-slate-800">{DOSSIER_TYPE_LABELS[d.dossierType] ?? d.dossierType}</span>
                    <span className="text-slate-300">·</span>
                    <span className="font-medium text-indigo-800">{DOSSIER_STATUS_LABELS[d.status] ?? d.status}</span>
                  </div>
                  <div className="text-slate-600">
                    الثمن المصرح: <span className="font-mono-num">{formatDzd(d.prixDeclareCentimes)}</span> · وعاء
                    التعريفة: <span className="font-mono-num font-semibold text-slate-900">{formatDzd(d.feeBaseCentimes)}</span>
                    {d.propertyRef ? ` · ${d.propertyRef}` : ''}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {d.status !== 'closed' && (
                    <>
                      {!d.signedAt && (
                        <button
                          type="button"
                          onClick={() => handleAdvanceStatus(d.id, 'signed')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100"
                        >
                          تسجيل التوقيع
                        </button>
                      )}
                      {d.signedAt && !d.registeredAt && (
                        <button
                          type="button"
                          onClick={() => handleAdvanceStatus(d.id, 'registered')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100"
                        >
                          تسجيل الضرائب
                        </button>
                      )}
                      {d.registeredAt && !d.publishedAt && (
                        <button
                          type="button"
                          onClick={() => handleAdvanceStatus(d.id, 'published')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100"
                        >
                          إشهار عقاري
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`close-dossier-${d.dossierNumber}`}
                        onClick={() => handleCloseDossier(d.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                      >
                        <Lock className="w-3 h-3" />
                        <span>إغلاق الملف</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setCtrfDossierId(d.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                  >
                    <Download className="w-3 h-3" />
                    <span>تصدير CTRF يدوي</span>
                  </button>
                </div>
              </div>

              {(() => {
                const dossierSdc = sdcDeposits.filter((s) => s.dossierId === d.id);
                const dossierOpnInst = opnInstruments.filter((i) => i.dossierId === d.id);
                const dossierOpnRec = opnReceipts.filter((r) => r.dossierId === d.id);
                if (dossierSdc.length === 0 && dossierOpnInst.length === 0 && dossierOpnRec.length === 0) {
                  return null;
                }
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1" data-testid={`dossier-ledger-rows-${d.dossierNumber}`}>
                    <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-2.5 space-y-1">
                      <div className="font-bold text-teal-900">صفوف SDC (ودائع الزبون — لا تُجمع مع OPN ولا تُجمع الطبقات)</div>
                      {dossierSdc.length === 0 ? (
                        <div className="text-slate-500">لا توجد ودائع SDC مرتبطة.</div>
                      ) : (
                        dossierSdc.map((s) => (
                          <div key={`sdc-${s.id}`} className="flex flex-wrap items-center justify-between gap-2 text-slate-800">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-block px-1.5 py-0.5 rounded bg-teal-800 text-white font-mono-num text-[10px]">
                                SDC
                              </span>
                              <span>
                                {SDC_DEPOSIT_KIND_LABELS[s.depositKind] ?? s.depositKind} (
                                {SDC_DEPOSIT_STATUS_LABELS[s.status] ?? s.status})
                              </span>
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${
                                  AMOUNT_LAYER_STYLES[s.amountLayer.layer] ?? 'bg-slate-100 border-slate-300'
                                }`}
                              >
                                {s.amountLayer.labelAr}
                              </span>
                            </span>
                            <span className="font-mono-num font-semibold">{formatDzd(s.amountCentimes)}</span>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-2.5 space-y-1">
                      <div className="font-bold text-indigo-900">صفوف OPN (الرسوم والأتعاب — لا تُجمع مع SDC ولا تُجمع الطبقات)</div>
                      {dossierOpnInst.length === 0 && dossierOpnRec.length === 0 ? (
                        <div className="text-slate-500">لا توجد حركات أو وصولات OPN مرتبطة.</div>
                      ) : (
                        <>
                          {dossierOpnRec.map((r) => (
                            <div key={`rec-${r.id}`} className="flex items-center justify-between gap-2 text-slate-800">
                              <span className="flex items-center gap-1.5">
                                <span className="inline-block px-1.5 py-0.5 rounded bg-indigo-900 text-white font-mono-num text-[10px]">
                                  OPN
                                </span>
                                <span>وصل {r.receiptNumber}</span>
                              </span>
                              <span className="font-mono-num font-semibold">{formatDzd(r.totalCentimes)}</span>
                            </div>
                          ))}
                          {dossierOpnInst.map((inst) => (
                            <div key={`opn-${inst.id}`} className="flex flex-wrap items-center justify-between gap-2 text-slate-800">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-block px-1.5 py-0.5 rounded bg-indigo-900 text-white font-mono-num text-[10px]">
                                  OPN
                                </span>
                                <span>
                                  {inst.direction === 'in' ? 'قبض' : 'صرف'} ({inst.instrumentNumber})
                                </span>
                                <span
                                  className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${
                                    AMOUNT_LAYER_STYLES[inst.amountLayer.layer] ?? 'bg-slate-100 border-slate-300'
                                  }`}
                                >
                                  {inst.amountLayer.labelAr}
                                </span>
                              </span>
                              <span className="font-mono-num font-semibold">{formatDzd(inst.amountCentimes)}</span>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}

              {d.releaseConditions.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>شروط الإفراج المرتبطة بالملف</span>
                  </div>
                  {d.releaseConditions.map((rc) => (
                    <div key={rc.id} className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-slate-900">{rc.description}</span>
                        {rc.isMet && rc.evidenceDocRef && (
                          <span className="text-teal-800 font-medium mr-2">
                            — مستوفى (مرجع: <span className="font-mono-num">{rc.evidenceDocRef}</span>)
                          </span>
                        )}
                      </div>
                      {!rc.isMet && (
                        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                          <input
                            type="text"
                            value={evidenceInput[rc.id] ?? ''}
                            onChange={(e) => setEvidenceInput((prev) => ({ ...prev, [rc.id]: e.target.value }))}
                            placeholder="مرجع الوثيقة المثبتة"
                            className="flex-1 sm:flex-initial min-w-0 px-2 py-1 border border-slate-300 rounded bg-white font-mono-num"
                          />
                          <button
                            type="button"
                            onClick={() => handleFulfillCondition(rc.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-800 text-white shrink-0"
                          >
                            <Check className="w-3 h-3" /> استيفاء
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Registered Parties Directory */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">سجل الأطراف المسجلين ({parties.length})</h3>
          <span className="text-slate-500">الهوية الجبائية والوطنية والمستفيد الحقيقي (المرسوم 26-163)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4 font-semibold">الاسم / التسمية</th>
                <th className="py-2.5 px-4 font-semibold">الصفة والإقامة</th>
                <th className="py-2.5 px-4 font-semibold">المعرّف القانوني (NIN / جواز / RC-NIF)</th>
                <th className="py-2.5 px-4 font-semibold">المستفيد الحقيقي</th>
                <th className="py-2.5 px-4 font-semibold">العنوان</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {parties.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{p.fullName}</td>
                  <td className="py-2.5 px-4 text-slate-700">
                    {p.partyType === 'natural' ? 'شخص طبيعي' : 'شخص معنوي'} · {p.isResident ? 'مقيم' : 'غير مقيم'}
                  </td>
                  <td className="py-2.5 px-4 font-mono-num text-slate-800">
                    {p.partyType === 'natural'
                      ? p.nin || p.passportOrForeignId || '—'
                      : `RC: ${p.rcNumber || '—'} · NIF: ${p.nif || '—'}${p.promoterRegNumber ? ` · اعتماد مرقّي: ${p.promoterRegNumber}` : ''}`}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700">{p.beneficialOwnerName || '—'}</td>
                  <td className="py-2.5 px-4 text-slate-600">{p.address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manual CTRF Export Modal */}
      {ctrfDossierId !== null && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">تجهيز حزمة تصدير CTRF يدوياً (القانون 05-01)</h3>
            <p className="text-slate-600 leading-relaxed">
              الإصدار الأول يجهّز ملف JSON يضم بيانات الملف والأطراف والصكوك للتصدير اليدوي فقط، ولا يقوم بأي إرسال آلي.
            </p>
            <label className="block space-y-1">
              <span className="text-slate-700 font-medium">سبب الاشتباه / الملاحظة المهنية</span>
              <textarea
                rows={3}
                value={ctrfReason}
                onChange={(e) => setCtrfReason(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                placeholder="مثال: تجزئة مبالغ نقدية غير مبررة أو امتناع عن تقديم هوية المستفيد الحقيقي"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCtrfDossierId(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleExportCtrf()}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium"
              >
                تصدير JSON وتوثيق القرار
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
