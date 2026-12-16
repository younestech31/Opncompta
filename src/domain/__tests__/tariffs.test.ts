import { describe, expect, it } from 'vitest';
import { calculateDossierQuote, calculateProgressiveFees, computeFeeBaseCentimes, TariffVersion } from '../tariffs';
import { buildItemizedReceipt } from '../receipt';
import { dzdToCentimes } from '../money';
import { DomainComplianceError } from '../errors';

function makeTestTariff(overrides?: Partial<TariffVersion>): TariffVersion {
  return {
    id: 1,
    versionCode: 'LF-2026-V1',
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    financeLawRef: 'ق.م 2026',
    tvaRateBps: 1900,
    tvaIsConfigTodo: true,
    feeBracketsIsConfigTodo: false,
    cashCeilingCentimes: 10_000_000,
    cashCeilingIsConfigTodo: true,
    chequePresentDomesticDays: 20,
    chequePresentMedDays: 30,
    chequePresentOtherDays: 70,
    registrationDeadlineDays: 30,
    registrationDeadlineIsConfigTodo: true,
    publicityAlertDays: 20,
    publicityAlertIsConfigTodo: true,
    dormantDepositDays: 90,
    dormantDepositIsConfigTodo: true,
    fgcmpiExpiryAlertDays: 30,
    fgcmpiAlertIsConfigTodo: true,
    brackets: [
      { id: 1, actType: 'vente_ancien', minCentimes: 0, maxCentimes: 50_000_000, rateBps: 300, sortOrder: 1, isConfigTodo: false },
      { id: 2, actType: 'vente_ancien', minCentimes: 50_000_000, maxCentimes: 100_000_000, rateBps: 200, sortOrder: 2, isConfigTodo: false },
      { id: 3, actType: 'vente_ancien', minCentimes: 100_000_000, maxCentimes: null, rateBps: 100, sortOrder: 3, isConfigTodo: false },
    ],
    fixedActs: [
      { id: 1, actCode: 'PROCURATION', labelAr: 'وكالة', labelFr: 'Procuration', fixedAmountCentimes: 200_000, legalRef: 'ملحق 08-243', isConfigTodo: true },
    ],
    taxRules: [
      { id: 1, taxProfile: 'ancien', taxCode: 'ENREGISTREMENT', labelAr: 'حقوق التسجيل', rateBps: 500, legalRef: 'ق.ت', isConfigTodo: true },
      { id: 2, taxProfile: 'ancien', taxCode: 'PUBLICITE', labelAr: 'الإشهار العقاري', rateBps: 100, legalRef: 'إ.ع', isConfigTodo: true },
    ],
    ...overrides,
  };
}

describe('Tariffs & Progressive Fees (Decree 08-243)', () => {
  it('computes exact progressive fee on 2,000,000 DZD = 35,000 DZD', () => {
    const t = makeTestTariff();
    const res = calculateProgressiveFees(dzdToCentimes('2000000'), t.brackets);
    expect(res.feesHtCentimes).toBe(dzdToCentimes('35000'));
  });

  it('computes exact progressive fee on 10,000,000 DZD = 115,000 DZD', () => {
    const t = makeTestTariff();
    const res = calculateProgressiveFees(dzdToCentimes('10000000'), t.brackets);
    expect(res.feesHtCentimes).toBe(dzdToCentimes('115000'));
  });

  it('uses fee_base = max(prix_declare, valeur_retenue)', () => {
    expect(computeFeeBaseCentimes(200_000_000, 300_000_000)).toBe(300_000_000);
    expect(computeFeeBaseCentimes(500_000_000, 300_000_000)).toBe(500_000_000);
  });

  it('allows draft receipt when CONFIG_TODO is active, blocks final receipt when used TVA/tax is CONFIG_TODO', () => {
    const t = makeTestTariff();
    const quote = calculateDossierQuote({
      tariff: t,
      officeAssujettiTva: true,
      actType: 'vente_ancien',
      taxProfile: 'ancien',
      prixDeclareCentimes: dzdToCentimes('2000000'),
      clientDisbursementsCentimes: 0,
      paidByCash: false,
    });
    expect(quote.canFinalizeReceipt).toBe(false);

    const draft = buildItemizedReceipt({
      receiptNumber: 'REC-1',
      requestedStatus: 'draft',
      quote,
      tariffVersionCode: t.versionCode,
      actType: 'vente_ancien',
      officeAssujettiTva: true,
      paidByCash: false,
      isArt6Advance: false,
      printCount: 0,
    });
    expect(draft.receiptStatus).toBe('draft');
    expect(draft.watermarkText).toContain('CONFIG_TODO');

    expect(() =>
      buildItemizedReceipt({
        receiptNumber: 'REC-2',
        requestedStatus: 'final',
        quote,
        tariffVersionCode: t.versionCode,
        actType: 'vente_ancien',
        officeAssujettiTva: true,
        paidByCash: false,
        isArt6Advance: false,
        printCount: 0,
      })
    ).toThrowError(DomainComplianceError);
  });

  it('allows final receipt when ONLY deadline/alert settings are CONFIG_TODO and cash is unused', () => {
    const t = makeTestTariff({
      tvaIsConfigTodo: false,
      taxRules: [
        { id: 1, taxProfile: 'ancien', taxCode: 'ENREGISTREMENT', labelAr: 'حقوق التسجيل', rateBps: 500, legalRef: 'ق.ت', isConfigTodo: false },
        { id: 2, taxProfile: 'ancien', taxCode: 'PUBLICITE', labelAr: 'الإشهار العقاري', rateBps: 100, legalRef: 'إ.ع', isConfigTodo: false },
      ],
      // Deadlines and cashCeiling remain CONFIG_TODO = true, but paidByCash = false
      cashCeilingIsConfigTodo: true,
      registrationDeadlineIsConfigTodo: true,
      publicityAlertIsConfigTodo: true,
      dormantDepositIsConfigTodo: true,
      fgcmpiAlertIsConfigTodo: true,
    });

    const quote = calculateDossierQuote({
      tariff: t,
      officeAssujettiTva: true,
      actType: 'vente_ancien',
      taxProfile: 'ancien',
      prixDeclareCentimes: dzdToCentimes('2000000'),
      clientDisbursementsCentimes: 0,
      paidByCash: false,
    });
    expect(quote.blockingConfigTodos).toEqual([]);
    expect(quote.warningConfigTodos.length).toBe(4);
    expect(quote.canFinalizeReceipt).toBe(true);

    // Unified Study §7: 100,000 DZD cash ceiling is an advisory warning only — does not block final receipt
    const cashQuote = calculateDossierQuote({
      tariff: t,
      officeAssujettiTva: true,
      actType: 'vente_ancien',
      taxProfile: 'ancien',
      prixDeclareCentimes: dzdToCentimes('2000000'),
      clientDisbursementsCentimes: 0,
      paidByCash: true,
    });
    expect(cashQuote.canFinalizeReceipt).toBe(true);
    expect(cashQuote.warningConfigTodos.length).toBe(5);
    expect(cashQuote.warningConfigTodos).toContain('cash_ceiling_centimes');
  });
});
