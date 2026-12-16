import { DomainComplianceError } from './errors';

export type DossierType =
  | 'vente_ancien'
  | 'vente_vehicule'
  | 'promesse'
  | 'vefa'
  | 'reservation'
  | 'hypotheque'
  | 'mainlevee'
  | 'societe'
  | 'succession'
  | 'donation'
  | 'autre';

export type DossierStatus = 'draft' | 'funded' | 'signed' | 'registered' | 'published' | 'closed';

export interface PartyInput {
  partyType: 'natural' | 'legal';
  isResident: boolean;
  fullName: string;
  birthDate?: string | null;
  address: string;
  nin?: string | null;
  passportOrForeignId?: string | null;
  rcNumber?: string | null;
  nif?: string | null;
  promoterRegNumber?: string | null;
  beneficialOwnerName?: string | null;
  beneficialOwnerDeclaredAt?: string | null;
  idDocRef?: string | null;
}

export function validatePartyInput(party: PartyInput): { warnings: string[] } {
  const warnings: string[] = [];
  if (!party.fullName.trim() || !party.address.trim()) {
    throw new DomainComplianceError(
      'ERR_PARTY_MISSING_IDENTITY',
      null,
      null,
      { party },
      'الاسم الكامل والعنوان إلزاميان لكل طرف.'
    );
  }

  if (party.partyType === 'natural') {
    const hasNin = Boolean(party.nin && party.nin.trim());
    const hasPassport = Boolean(party.passportOrForeignId && party.passportOrForeignId.trim());
    if (party.isResident && !hasNin) {
      throw new DomainComplianceError(
        'ERR_RESIDENT_PARTY_REQUIRES_NIN',
        null,
        null,
        { fullName: party.fullName },
        'الشخص الطبيعي المقيم يجب أن يملك رقم تعريف وطني (NIN).'
      );
    }
    if (!party.isResident && !hasNin && !hasPassport) {
      throw new DomainComplianceError(
        'ERR_NON_RESIDENT_REQUIRES_PASSPORT_OR_FOREIGN_ID',
        null,
        null,
        { fullName: party.fullName },
        'غير المقيم بدون رقم تعريف وطني يجب أن يرفق رقم جواز السفر أو هوية أجنبية.'
      );
    }
  } else {
    if (!party.rcNumber?.trim() || !party.nif?.trim()) {
      throw new DomainComplianceError(
        'ERR_LEGAL_PARTY_REQUIRES_RC_AND_NIF',
        null,
        null,
        { fullName: party.fullName },
        'الشخص المعنوي يتطلب السجل التجاري (RC) ورقم التعريف الجبائي (NIF).'
      );
    }
    if (!party.beneficialOwnerName?.trim() || !party.beneficialOwnerDeclaredAt?.trim()) {
      warnings.push(
        'تنبيه المرسوم 26-163: تصريح المستفيد الحقيقي للشخص المعنوي غير مكتمل (يُراجع قبل الإغلاق).'
      );
    }
  }

  return { warnings };
}

export function assertDossierCanClose(params: {
  dossierId: number;
  unsettledSdcDepositsCount: number;
  unmetReleaseConditionsCount: number;
}): void {
  if (params.unsettledSdcDepositsCount > 0) {
    throw new DomainComplianceError(
      'ERR_CANNOT_CLOSE_DOSSIER_UNSETTLED_SDC',
      'SDC',
      params.dossierId,
      { unsettledSdcDepositsCount: params.unsettledSdcDepositsCount },
      'لا يُقفل الملف وفي ذمته وديعة SDC غير مصفّاة (الرصيد الفرعي يجب أن يساوي صفراً).'
    );
  }
  if (params.unmetReleaseConditionsCount > 0) {
    throw new DomainComplianceError(
      'ERR_CANNOT_CLOSE_DOSSIER_UNMET_RELEASE_CONDITIONS',
      'SDC',
      params.dossierId,
      { unmetReleaseConditionsCount: params.unmetReleaseConditionsCount },
      'لا يُقفل الملف قبل استيفاء جميع شروط الإفراج المسجلة.'
    );
  }
}

export interface DossierDeadlineAlert {
  dossierId: number;
  dossierNumber: string;
  kind:
    | 'REGISTRATION_DEADLINE'
    | 'PUBLICITY_ALERT'
    | 'DORMANT_SDC_DEPOSIT'
    | 'ART256_TAX_FILING_REMINDER'
    | 'ART256_TAX_FILING_OVERDUE'
    | 'ART256_30D_READY'
    | 'FGCMPI_CERT_EXPIRED'
    | 'FGCMPI_CERT_EXPIRING_SOON';
  severity: 'warning' | 'danger';
  messageAr: string;
  daysElapsed: number;
}

export function evaluateDossierDeadlines(params: {
  dossierId: number;
  dossierNumber: string;
  status: DossierStatus;
  signedAt: string | null;
  registeredAt: string | null;
  publishedAt: string | null;
  todayIso: string;
  registrationDeadlineDays: number;
  publicityAlertDays: number;
}): DossierDeadlineAlert[] {
  const alerts: DossierDeadlineAlert[] = [];
  const todayMs = Date.parse(`${params.todayIso.slice(0, 10)}T00:00:00Z`);

  if (params.signedAt && !params.registeredAt) {
    const signedMs = Date.parse(`${params.signedAt.slice(0, 10)}T00:00:00Z`);
    const elapsed = Math.floor((todayMs - signedMs) / 86400000);
    if (elapsed >= params.registrationDeadlineDays - 5) {
      alerts.push({
        dossierId: params.dossierId,
        dossierNumber: params.dossierNumber,
        kind: 'REGISTRATION_DEADLINE',
        severity: elapsed > params.registrationDeadlineDays ? 'danger' : 'warning',
        daysElapsed: elapsed,
        messageAr:
          elapsed > params.registrationDeadlineDays
            ? `تجاوز أجل التسجيل (${elapsed} يوماً من حد ${params.registrationDeadlineDays})`
            : `يقترب أجل التسجيل (${elapsed}/${params.registrationDeadlineDays} يوماً)`,
      });
    }
  }

  if (params.signedAt && !params.publishedAt) {
    const signedMs = Date.parse(`${params.signedAt.slice(0, 10)}T00:00:00Z`);
    const elapsed = Math.floor((todayMs - signedMs) / 86400000);
    if (elapsed >= params.publicityAlertDays) {
      alerts.push({
        dossierId: params.dossierId,
        dossierNumber: params.dossierNumber,
        kind: 'PUBLICITY_ALERT',
        severity: 'warning',
        daysElapsed: elapsed,
        messageAr: `ملف موقّع لم يُشهر بعد لدى المحافظة العقارية (${elapsed} يوماً)`,
      });
    }
  }

  return alerts;
}

/**
 * Unified Study §6: Art. 256 deposit milestones (Day 7 warning, Day 10 overdue, Day 30 ready to pay seller).
 */
export function evaluateArt256DepositMilestones(params: {
  depositId: number;
  dossierId: number;
  dossierNumber: string;
  depositKind: string;
  depositStatus: string;
  contractSignedAt: string | null;
  taxRequestFiledAt: string | null;
  taxResponseAt: string | null;
  exemptionBasis: string | null;
  todayIso: string;
}): DossierDeadlineAlert[] {
  if (params.depositStatus === 'settled' || params.depositStatus === 'disbursed') return [];
  if (params.depositKind !== 'price_fifth' && params.depositKind !== 'contract_deposit') return [];
  if (params.exemptionBasis && params.exemptionBasis !== 'NONE') return [];

  const alerts: DossierDeadlineAlert[] = [];
  const todayMs = Date.parse(`${params.todayIso.slice(0, 10)}T00:00:00Z`);

  if (params.contractSignedAt && !params.taxRequestFiledAt && !params.taxResponseAt) {
    const signedMs = Date.parse(`${params.contractSignedAt.slice(0, 10)}T00:00:00Z`);
    const elapsed = Math.floor((todayMs - signedMs) / 86400000);
    if (elapsed >= 10) {
      alerts.push({
        dossierId: params.dossierId,
        dossierNumber: params.dossierNumber,
        kind: 'ART256_TAX_FILING_OVERDUE',
        severity: 'danger',
        daysElapsed: elapsed,
        messageAr: `وديعة #${params.depositId}: فات أجل 10 أيام على العقد ولم يُودع طلب الوضعية الجبائية (${elapsed} يوماً — م.256)`,
      });
    } else if (elapsed >= 7) {
      alerts.push({
        dossierId: params.dossierId,
        dossierNumber: params.dossierNumber,
        kind: 'ART256_TAX_FILING_REMINDER',
        severity: 'warning',
        daysElapsed: elapsed,
        messageAr: `وديعة #${params.depositId}: اليوم ${elapsed} من إبرام العقد — يلزم إيداع طلب الوضعية الجبائية خلال 10 أيام (م.256)`,
      });
    }
  }

  if (params.taxRequestFiledAt && !params.taxResponseAt) {
    const filedMs = Date.parse(`${params.taxRequestFiledAt.slice(0, 10)}T00:00:00Z`);
    const elapsed = Math.floor((todayMs - filedMs) / 86400000);
    if (elapsed >= 30 && (params.depositStatus === 'suspended' || params.depositStatus === 'tax_verified')) {
      alerts.push({
        dossierId: params.dossierId,
        dossierNumber: params.dossierNumber,
        kind: 'ART256_30D_READY',
        severity: 'warning',
        daysElapsed: elapsed,
        messageAr: `وديعة #${params.depositId}: انقضت مهلة 30 يوماً (${elapsed} يوماً) على طلب م.256 دون رد — يُتاح صرف الباقي للبائع`,
      });
    }
  }

  return alerts;
}

