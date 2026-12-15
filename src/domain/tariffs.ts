import { DomainComplianceError } from './errors';
import { applyBps, assertNonNegativeCentimes, Centimes } from './money';

export type TaxProfile = 'ancien' | 'vefa' | 'social' | 'public_program' | 'promesse';

export interface TariffBracket {
  id: number;
  actType: string;
  minCentimes: Centimes;
  maxCentimes: Centimes | null;
  rateBps: number;
  sortOrder: number;
  isConfigTodo: boolean;
}

export interface TariffFixedAct {
  id: number;
  actCode: string;
  labelAr: string;
  labelFr: string;
  fixedAmountCentimes: Centimes;
  legalRef: string;
  isConfigTodo: boolean;
}

export interface TariffTaxRule {
  id: number;
  taxProfile: TaxProfile;
  taxCode: 'ENREGISTREMENT' | 'PUBLICITE' | 'TIMBRE' | 'PROMESSE';
  labelAr: string;
  rateBps: number;
  legalRef: string;
  isConfigTodo: boolean;
}

export interface TariffVersion {
  id: number;
  versionCode: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  financeLawRef: string;
  tvaRateBps: number;
  tvaIsConfigTodo: boolean;
  feeBracketsIsConfigTodo: boolean;
  cashCeilingCentimes: Centimes;
  cashCeilingIsConfigTodo: boolean;
  chequePresentDomesticDays: 20;
  chequePresentMedDays: 30;
  chequePresentOtherDays: 70;
  registrationDeadlineDays: number;
  registrationDeadlineIsConfigTodo: boolean;
  publicityAlertDays: number;
  publicityAlertIsConfigTodo: boolean;
  dormantDepositDays: number;
  dormantDepositIsConfigTodo: boolean;
  fgcmpiExpiryAlertDays: number;
  fgcmpiAlertIsConfigTodo: boolean;
  brackets: TariffBracket[];
  fixedActs: TariffFixedAct[];
  taxRules: TariffTaxRule[];
}

export function computeFeeBaseCentimes(
  prixDeclareCentimes: Centimes,
  valeurRetenueCentimes?: Centimes | null
): Centimes {
  assertNonNegativeCentimes(prixDeclareCentimes, 'prixDeclareCentimes');
  if (valeurRetenueCentimes !== undefined && valeurRetenueCentimes !== null) {
    assertNonNegativeCentimes(valeurRetenueCentimes, 'valeurRetenueCentimes');
  }
  return Math.max(prixDeclareCentimes, valeurRetenueCentimes ?? 0);
}

export interface BracketBreakdownLine {
  minCentimes: Centimes;
  maxCentimes: Centimes | null;
  taxableSliceCentimes: Centimes;
  rateBps: number;
  feeCentimes: Centimes;
}

export function calculateProgressiveFees(
  feeBaseCentimes: Centimes,
  brackets: TariffBracket[]
): { feesHtCentimes: Centimes; breakdown: BracketBreakdownLine[]; hasConfigTodo: boolean } {
  assertNonNegativeCentimes(feeBaseCentimes, 'feeBaseCentimes');
  const sorted = [...brackets].sort((a, b) => a.sortOrder - b.sortOrder);

  let total = 0;
  let hasConfigTodo = false;
  const breakdown: BracketBreakdownLine[] = [];

  for (const b of sorted) {
    if (feeBaseCentimes <= b.minCentimes) continue;
    const upper = b.maxCentimes === null ? feeBaseCentimes : Math.min(feeBaseCentimes, b.maxCentimes);
    const slice = Math.max(0, upper - b.minCentimes);
    if (slice === 0) continue;

    if (b.isConfigTodo) hasConfigTodo = true;
    const fee = applyBps(slice, b.rateBps);
    total += fee;
    breakdown.push({
      minCentimes: b.minCentimes,
      maxCentimes: b.maxCentimes,
      taxableSliceCentimes: slice,
      rateBps: b.rateBps,
      feeCentimes: fee,
    });
  }

  return { feesHtCentimes: total, breakdown, hasConfigTodo };
}

export interface DossierQuoteInput {
  tariff: TariffVersion;
  officeAssujettiTva: boolean;
  actType: string;
  taxProfile: TaxProfile;
  prixDeclareCentimes: Centimes;
  valeurRetenueCentimes?: Centimes | null;
  fixedActId?: number | null;
  clientDisbursementsCentimes: Centimes;
  includePlusValueStubCheck?: boolean;
  paidByCash?: boolean;
}

export interface DossierQuoteTaxLine {
  ruleId: number;
  taxCode: 'ENREGISTREMENT' | 'PUBLICITE' | 'TIMBRE' | 'PROMESSE';
  labelAr: string;
  baseCentimes: Centimes;
  rateBps: number;
  amountCentimes: Centimes;
  legalRef: string;
  isConfigTodo: boolean;
}

export interface DossierQuoteResult {
  tariffVersionId: number;
  feeBaseCentimes: Centimes;
  feesHtCentimes: Centimes;
  tvaCentimes: Centimes;
  feesTtcCentimes: Centimes;
  bracketBreakdown: BracketBreakdownLine[];
  fixedActUsed: TariffFixedAct | null;
  opnTaxLines: DossierQuoteTaxLine[];
  treasuryTaxesTotalCentimes: Centimes;
  clientDisbursementsCentimes: Centimes;
  grandTotalOpnCentimes: Centimes;
  blockingConfigTodos: string[];
  warningConfigTodos: string[];
  canFinalizeReceipt: boolean;
}

export function calculateDossierQuote(input: DossierQuoteInput): DossierQuoteResult {
  if (input.includePlusValueStubCheck) {
    throw new DomainComplianceError(
      'ERR_SELLER_CAPITAL_GAINS_DISABLED_STUB',
      'OPN',
      null,
      {},
      'حساب الضريبة على فائض القيمة معطّل مؤقتاً (انظر OPEN_QUESTIONS.md).'
    );
  }

  assertNonNegativeCentimes(input.clientDisbursementsCentimes, 'clientDisbursementsCentimes');
  const feeBaseCentimes = computeFeeBaseCentimes(input.prixDeclareCentimes, input.valeurRetenueCentimes);

  const blockingConfigTodos: string[] = [];
  const warningConfigTodos: string[] = [];

  // Deadlines & alert settings produce warnings ONLY (Decision 6)
  if (input.tariff.registrationDeadlineIsConfigTodo) warningConfigTodos.push('registration_deadline_days');
  if (input.tariff.publicityAlertIsConfigTodo) warningConfigTodos.push('publicity_alert_days');
  if (input.tariff.dormantDepositIsConfigTodo) warningConfigTodos.push('dormant_deposit_days');
  if (input.tariff.fgcmpiAlertIsConfigTodo) warningConfigTodos.push('fgcmpi_expiry_alert_days');

  let feesHtCentimes = 0;
  let bracketBreakdown: BracketBreakdownLine[] = [];
  let fixedActUsed: TariffFixedAct | null = null;

  if (input.fixedActId) {
    const fixed = input.tariff.fixedActs.find((f) => f.id === input.fixedActId);
    if (!fixed) {
      throw new DomainComplianceError('ERR_FIXED_ACT_NOT_FOUND', 'OPN', null, { fixedActId: input.fixedActId }, 'العمل الثابت غير موجود في جدول التعريفة.');
    }
    fixedActUsed = fixed;
    feesHtCentimes = fixed.fixedAmountCentimes;
    if (fixed.isConfigTodo) blockingConfigTodos.push(`fixed_act:${fixed.actCode}`);
  } else {
    const matchingBrackets = input.tariff.brackets.filter((b) => b.actType === input.actType);
    if (matchingBrackets.length === 0) {
      throw new DomainComplianceError('ERR_NO_BRACKETS_FOR_ACT', 'OPN', null, { actType: input.actType }, `لا توجد شطور تعريفة مسجلة لنوع العقد: ${input.actType}`);
    }
    const calc = calculateProgressiveFees(feeBaseCentimes, matchingBrackets);
    feesHtCentimes = calc.feesHtCentimes;
    bracketBreakdown = calc.breakdown;
    if (input.tariff.feeBracketsIsConfigTodo || calc.hasConfigTodo) {
      blockingConfigTodos.push(`fee_brackets:${input.actType}`);
    }
  }

  const tvaCentimes = input.officeAssujettiTva ? applyBps(feesHtCentimes, input.tariff.tvaRateBps) : 0;
  if (input.officeAssujettiTva && input.tariff.tvaIsConfigTodo) {
    blockingConfigTodos.push('tva_rate_bps');
  }

  if (input.paidByCash && input.tariff.cashCeilingIsConfigTodo) {
    blockingConfigTodos.push('cash_ceiling_centimes');
  }

  const applicableTaxRules = input.tariff.taxRules.filter((r) => r.taxProfile === input.taxProfile);
  const opnTaxLines: DossierQuoteTaxLine[] = applicableTaxRules.map((rule) => {
    const amountCentimes = applyBps(feeBaseCentimes, rule.rateBps);
    if (rule.isConfigTodo) {
      blockingConfigTodos.push(`tax_rule:${rule.taxProfile}:${rule.taxCode}`);
    }
    return {
      ruleId: rule.id,
      taxCode: rule.taxCode,
      labelAr: rule.labelAr,
      baseCentimes: feeBaseCentimes,
      rateBps: rule.rateBps,
      amountCentimes,
      legalRef: rule.legalRef,
      isConfigTodo: rule.isConfigTodo,
    };
  });

  const treasuryTaxesTotalCentimes = opnTaxLines.reduce((acc, l) => acc + l.amountCentimes, 0);
  const feesTtcCentimes = feesHtCentimes + tvaCentimes;
  const grandTotalOpnCentimes =
    treasuryTaxesTotalCentimes + input.clientDisbursementsCentimes + feesTtcCentimes;

  return {
    tariffVersionId: input.tariff.id,
    feeBaseCentimes,
    feesHtCentimes,
    tvaCentimes,
    feesTtcCentimes,
    bracketBreakdown,
    fixedActUsed,
    opnTaxLines,
    treasuryTaxesTotalCentimes,
    clientDisbursementsCentimes: input.clientDisbursementsCentimes,
    grandTotalOpnCentimes,
    blockingConfigTodos,
    warningConfigTodos,
    canFinalizeReceipt: blockingConfigTodos.length === 0,
  };
}
