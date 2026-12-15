import { DomainComplianceError } from './errors';
import { Centimes } from './money';
import { DossierQuoteResult } from './tariffs';

export type ReceiptStatus = 'draft' | 'final';

export interface ItemizedReceiptModel {
  receiptNumber: string;
  receiptStatus: ReceiptStatus;
  watermarkText: string | null;
  isArt6Advance: boolean;
  tariffVersionId: number;
  usesTva: boolean;
  usesCash: boolean;
  usedFeeBracketActType: string | null;
  usedFixedActId: number | null;
  usedTaxRuleIds: number[];
  // Decree 08-243 art. 7 — Mandatory 3 Sections
  section1TreasuryTaxes: Array<{ labelAr: string; legalRef: string; amountCentimes: Centimes }>;
  section2ClientDisbursements: { labelAr: string; amountCentimes: Centimes };
  section3NotaryFees: {
    feeBaseCentimes: Centimes;
    feesHtCentimes: Centimes;
    tvaCentimes: Centimes;
    feesTtcCentimes: Centimes;
    tariffVersionCode: string;
  };
  totalCentimes: Centimes;
  blockingReasons: string[];
}

export function buildItemizedReceipt(params: {
  receiptNumber: string;
  requestedStatus: ReceiptStatus;
  quote: DossierQuoteResult;
  tariffVersionCode: string;
  actType: string | null;
  officeAssujettiTva: boolean;
  paidByCash: boolean;
  isArt6Advance: boolean;
  printCount: number;
}): ItemizedReceiptModel {
  if (params.requestedStatus === 'final' && !params.quote.canFinalizeReceipt) {
    throw new DomainComplianceError(
      'ERR_RECEIPT_FINAL_BLOCKED_BY_CONFIG_TODO',
      'OPN',
      null,
      { blockingConfigTodos: params.quote.blockingConfigTodos },
      `لا يمكن إصدار وصل نهائي ما دامت القيم المستعملة تحمل علامة CONFIG_TODO: ${params.quote.blockingConfigTodos.join(', ')}`
    );
  }

  const watermarkText =
    params.requestedStatus === 'draft'
      ? 'مسودة — قيّم غير مثبّتة من الجريدة الرسمية (CONFIG_TODO)'
      : params.printCount > 0
      ? 'نسخة / COPIE'
      : null;

  return {
    receiptNumber: params.receiptNumber,
    receiptStatus: params.requestedStatus,
    watermarkText,
    isArt6Advance: params.isArt6Advance,
    tariffVersionId: params.quote.tariffVersionId,
    usesTva: params.officeAssujettiTva,
    usesCash: params.paidByCash,
    usedFeeBracketActType: params.quote.fixedActUsed ? null : params.actType,
    usedFixedActId: params.quote.fixedActUsed ? params.quote.fixedActUsed.id : null,
    usedTaxRuleIds: params.quote.opnTaxLines.map((l) => l.ruleId),
    section1TreasuryTaxes: params.quote.opnTaxLines.map((l) => ({
      labelAr: l.labelAr,
      legalRef: l.legalRef,
      amountCentimes: l.amountCentimes,
    })),
    section2ClientDisbursements: {
      labelAr: 'مصاريف ملحقة مصروفة لحساب الزبون بسند (نسخ / تنقل / إشهار)',
      amountCentimes: params.quote.clientDisbursementsCentimes,
    },
    section3NotaryFees: {
      feeBaseCentimes: params.quote.feeBaseCentimes,
      feesHtCentimes: params.quote.feesHtCentimes,
      tvaCentimes: params.quote.tvaCentimes,
      feesTtcCentimes: params.quote.feesTtcCentimes,
      tariffVersionCode: params.tariffVersionCode,
    },
    totalCentimes: params.quote.grandTotalOpnCentimes,
    blockingReasons: params.quote.blockingConfigTodos,
  };
}
