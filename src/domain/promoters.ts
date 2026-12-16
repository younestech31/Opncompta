import { DomainComplianceError } from './errors';
import { assertPositiveCentimes, Centimes } from './money';
import { DossierType } from './dossiers';

/**
 * قسم المرقين العقاريين داخل حساب الزبائن (SDC):
 * - يخص الشيك/التحويل الموحد للمرقي من ودائع VEFA/حفظ الحق بعد رصدها فعلياً في كشف SDC فقط.
 * - لا يجيز المرسوم 13-431 (اقتطاع 5% أو نسب مراحل آلية) ولا خلط مرقيين ولا تجزئة الوديعة.
 * - وديعة البيع العادي (`vente_ancien`) أو العربون (`arrhes`) أو القرض قبل الرصد (`loan_deposit`) لا تدخل دفعة المرقي.
 */
export type PromoterDepositLayer =
  | 'in_office'
  | 'in_transit'
  | 'cleared_green'
  | 'reserved_blue'
  | 'paid';

export interface PromoterDepositLayerMeta {
  layer: PromoterDepositLayer;
  labelAr: string;
  selectableForBatch: boolean;
}

export const PROMOTER_LAYER_META: Record<PromoterDepositLayer, PromoterDepositLayerMeta> = {
  in_office: {
    layer: 'in_office',
    labelAr: 'في المكتب (غير مودع)',
    selectableForBatch: false,
  },
  in_transit: {
    layer: 'in_transit',
    labelAr: 'على جدول الإرسال (لم يُرصد بعد)',
    selectableForBatch: false,
  },
  cleared_green: {
    layer: 'cleared_green',
    labelAr: 'مرصود في الخزينة (متاح)',
    selectableForBatch: true,
  },
  reserved_blue: {
    layer: 'reserved_blue',
    labelAr: 'محجوز في دفعة / شيك لم يُسحب',
    selectableForBatch: false,
  },
  paid: {
    layer: 'paid',
    labelAr: 'مُسدَّد للمرقي (مخصوم في الكشف)',
    selectableForBatch: false,
  },
};

export interface PromoterLayerInput {
  depositStatus: 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled';
  incomingInstrumentStatus:
    | 'recorded'
    | 'in_hand'
    | 'deposited'
    | 'clearing'
    | 'cleared'
    | 'rejected'
    | 'cancelled'
    | 'opposed'
    | null;
  hasDepositSlip: boolean;
  activeBatchStatus: 'draft' | 'issued' | 'paid' | 'cancelled' | null;
}

export function classifyPromoterDepositLayer(input: PromoterLayerInput): PromoterDepositLayer {
  if (input.depositStatus === 'settled' || input.activeBatchStatus === 'paid') {
    return 'paid';
  }
  if (
    input.depositStatus === 'disbursed' ||
    input.activeBatchStatus === 'draft' ||
    input.activeBatchStatus === 'issued'
  ) {
    return 'reserved_blue';
  }
  if (input.depositStatus === 'suspended' && input.incomingInstrumentStatus === 'cleared') {
    return 'cleared_green';
  }
  if (
    input.hasDepositSlip ||
    input.incomingInstrumentStatus === 'deposited' ||
    input.incomingInstrumentStatus === 'clearing'
  ) {
    return 'in_transit';
  }
  return 'in_office';
}

export interface FgcmpiAlertInfo {
  status: 'ok' | 'expiring_soon' | 'expired' | 'missing';
  severity: 'info' | 'warning' | 'danger';
  daysRemaining: number | null;
  messageAr: string;
}

/**
 * تقييم صلاحية شهادة ضمان FGCMPI: للتنبيه فقط ولا يمنع تحرير شيك المرقي للأموال المرصودة.
 */
export function evaluateFgcmpiAlert(params: {
  fgcmpiCertRef: string | null;
  fgcmpiExpiresAt: string | null;
  todayIso: string;
  alertDays?: number;
}): FgcmpiAlertInfo {
  const ref = params.fgcmpiCertRef?.trim() ?? '';
  const exp = params.fgcmpiExpiresAt?.trim() ?? '';
  if (!ref || !exp) {
    return {
      status: 'missing',
      severity: 'warning',
      daysRemaining: null,
      messageAr: 'تنبيه: مرجع أو تاريخ انتهاء شهادة FGCMPI غير مكتمل (لا يمنع الصرف بعد الرصد).',
    };
  }
  const todayMs = Date.parse(`${params.todayIso.slice(0, 10)}T00:00:00Z`);
  const expMs = Date.parse(`${exp.slice(0, 10)}T00:00:00Z`);
  const daysRemaining = Math.floor((expMs - todayMs) / 86400000);
  const windowDays = params.alertDays ?? 30;
  if (daysRemaining < 0) {
    return {
      status: 'expired',
      severity: 'danger',
      daysRemaining,
      messageAr: `شهادة FGCMPI (${ref}) منتهية منذ ${Math.abs(daysRemaining)} يوماً (${exp}) — تنبيه مراجعة فقط.`,
    };
  }
  if (daysRemaining <= windowDays) {
    return {
      status: 'expiring_soon',
      severity: 'warning',
      daysRemaining,
      messageAr: `شهادة FGCMPI (${ref}) تنتهي خلال ${daysRemaining} يوماً (${exp}).`,
    };
  }
  return {
    status: 'ok',
    severity: 'info',
    daysRemaining,
    messageAr: `شهادة FGCMPI (${ref}) سارية حتى ${exp}.`,
  };
}

export interface PromoterBatchCandidateDeposit {
  depositId: number;
  dossierId: number;
  dossierNumber: string;
  dossierType: DossierType | string;
  depositKind: string;
  depositStatus: 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled';
  amountCentimes: Centimes;
  promoterPartyId: number | null;
  promoterPartyType: 'natural' | 'legal' | null;
  promoterProjectId: number | null;
  projectName: string | null;
  projectRef: string | null;
  payerName: string;
  drawerBank: string | null;
  incomingInstrumentStatus: PromoterLayerInput['incomingInstrumentStatus'];
  incomingPostedEntryId: number | null;
  incomingStatementRef: string | null;
  incomingStatementDate: string | null;
  hasDepositSlip: boolean;
  activeBatchId: number | null;
  activeBatchStatus: 'draft' | 'issued' | 'paid' | 'cancelled' | null;
}

export interface PromoterBatchAnnexRow {
  depositId: number;
  dossierId: number;
  dossierNumber: string;
  payerName: string;
  drawerBank: string | null;
  projectId: number | null;
  projectName: string | null;
  projectRef: string | null;
  incomingStatementRef: string | null;
  incomingStatementDate: string | null;
  amountCentimes: Centimes;
}

export interface ValidatedPromoterBatchResult {
  promoterPartyId: number;
  totalAmountCentimes: Centimes;
  annexRows: PromoterBatchAnnexRow[];
  projectIds: number[];
}

export function validatePromoterBatchSelection(params: {
  promoterPartyId: number;
  promoterPartyType: 'natural' | 'legal' | null;
  deposits: PromoterBatchCandidateDeposit[];
  currentBatchId?: number | null;
}): ValidatedPromoterBatchResult {
  if (params.promoterPartyType !== 'legal') {
    throw new DomainComplianceError(
      'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY',
      'SDC',
      null,
      { promoterPartyId: params.promoterPartyId, partyType: params.promoterPartyType },
      'المرقي العقاري المستحق يجب أن يكون شخصاً معنوياً مسجلاً (شركة بسجل تجاري وNIF).'
    );
  }

  if (params.deposits.length === 0) {
    throw new DomainComplianceError(
      'ERR_SDC_PROMOTER_PAYOUT_INVALID',
      'SDC',
      null,
      { promoterPartyId: params.promoterPartyId },
      'يجب اختيار وديعة مرصودة واحدة على الأقل لتشكيل دفعة المرقي.'
    );
  }

  const seenIds = new Set<number>();
  let totalAmountCentimes = 0;
  const projectIdSet = new Set<number>();
  const annexRows: PromoterBatchAnnexRow[] = [];

  for (const dep of params.deposits) {
    if (seenIds.has(dep.depositId)) {
      throw new DomainComplianceError(
        'ERR_SDC_PROMOTER_PAYOUT_INVALID',
        'SDC',
        dep.dossierId,
        { depositId: dep.depositId },
        `الوديعة #${dep.depositId} مكررة في نفس الدفعة.`
      );
    }
    seenIds.add(dep.depositId);
    assertPositiveCentimes(dep.amountCentimes, `deposit[${dep.depositId}].amountCentimes`);

    if (dep.dossierType === 'vente_ancien' || dep.depositKind === 'price_fifth') {
      throw new DomainComplianceError(
        'ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN',
        'SDC',
        dep.dossierId,
        { depositId: dep.depositId, dossierType: dep.dossierType, depositKind: dep.depositKind },
        'ودائع البيع العادي (خُمس الثمن) تبقى على مسار القباضة والرد ولا تُدرج في شيك المرقي.'
      );
    }

    if (dep.depositKind === 'arrhes' || dep.depositKind === 'loan_deposit') {
      throw new DomainComplianceError(
        'ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT',
        'SDC',
        dep.dossierId,
        { depositId: dep.depositId, depositKind: dep.depositKind },
        'العربون أو القرض غير المحوّل لوديعة ترقية بعد الرصد لا يدخل دفعة المرقي.'
      );
    }

    if (dep.promoterPartyId !== params.promoterPartyId) {
      throw new DomainComplianceError(
        'ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER',
        'SDC',
        dep.dossierId,
        {
          depositId: dep.depositId,
          depositPromoterPartyId: dep.promoterPartyId,
          targetPromoterPartyId: params.promoterPartyId,
        },
        'شيك المرقي يخص مرقياً واحداً فقط؛ يُمنع خلط ودائع مرقٍ آخر أو ودائع غير منسوبة.'
      );
    }

    const effectiveActiveBatchStatus =
      dep.activeBatchId && params.currentBatchId && dep.activeBatchId === params.currentBatchId
        ? null
        : dep.activeBatchStatus;

    if (effectiveActiveBatchStatus === 'draft' || effectiveActiveBatchStatus === 'issued' || effectiveActiveBatchStatus === 'paid') {
      throw new DomainComplianceError(
        'ERR_PROMOTER_DEPOSIT_ALREADY_RESERVED',
        'SDC',
        dep.dossierId,
        { depositId: dep.depositId, activeBatchId: dep.activeBatchId, activeBatchStatus: effectiveActiveBatchStatus },
        `الوديعة #${dep.depositId} محجوزة بالفعل في دفعة أو شيك آخر (${effectiveActiveBatchStatus}).`
      );
    }

    if (
      dep.depositStatus !== 'suspended' ||
      dep.incomingInstrumentStatus !== 'cleared' ||
      !dep.incomingPostedEntryId
    ) {
      throw new DomainComplianceError(
        'ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT',
        'SDC',
        dep.dossierId,
        {
          depositId: dep.depositId,
          depositStatus: dep.depositStatus,
          incomingInstrumentStatus: dep.incomingInstrumentStatus,
        },
        `الوديعة #${dep.depositId} لم تُرصد بعد في كشف خزينة SDC؛ يُسمح بصرف المال المرصود (الأخضر) فقط.`
      );
    }

    totalAmountCentimes += dep.amountCentimes;
    if (dep.promoterProjectId !== null) {
      projectIdSet.add(dep.promoterProjectId);
    }

    annexRows.push({
      depositId: dep.depositId,
      dossierId: dep.dossierId,
      dossierNumber: dep.dossierNumber,
      payerName: dep.payerName,
      drawerBank: dep.drawerBank,
      projectId: dep.promoterProjectId,
      projectName: dep.projectName,
      projectRef: dep.projectRef,
      incomingStatementRef: dep.incomingStatementRef,
      incomingStatementDate: dep.incomingStatementDate,
      amountCentimes: dep.amountCentimes,
    });
  }

  return {
    promoterPartyId: params.promoterPartyId,
    totalAmountCentimes,
    annexRows,
    projectIds: Array.from(projectIdSet),
  };
}
