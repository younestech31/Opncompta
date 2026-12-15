import { LEDGER_ACCOUNT_SEEDS } from '../../domain/office';
import { DISABLED_FEATURE_STUBS } from '../../domain/stubs';
import { SqliteDb } from '../interfaces';

export function seedSystemBaseline(db: SqliteDb): { tariffVersionId: number } {
  return db.transaction(() => {
    const existingTariff = db.get<{ id: number }>(
      `SELECT id FROM tariff_versions WHERE version_code = 'LF-2026-V1'`
    );

    let tariffVersionId = existingTariff?.id ?? 0;
    if (!tariffVersionId) {
      const res = db.run(
        `INSERT INTO tariff_versions (
          version_code, effective_from, effective_to, finance_law_ref,
          tva_rate_bps, tva_is_config_todo,
          fee_brackets_is_config_todo,
          cash_ceiling_centimes, cash_ceiling_is_config_todo,
          cheque_present_domestic_days, cheque_present_med_days, cheque_present_other_days,
          registration_deadline_days, registration_deadline_is_config_todo,
          publicity_alert_days, publicity_alert_is_config_todo,
          dormant_deposit_days, dormant_deposit_is_config_todo,
          fgcmpi_expiry_alert_days, fgcmpi_alert_is_config_todo
        ) VALUES (
          'LF-2026-V1', '2026-01-01', NULL, 'قانون المالية 2026 + المرسوم التنفيذي 08-243 (قيم أولية للمراجعة)',
          1900, 1,
          0,
          10000000, 1,
          20, 30, 70,
          30, 1,
          20, 1,
          90, 1,
          30, 1
        )`
      );
      tariffVersionId = res.lastInsertRowid;

      // Progressive brackets per Decree 08-243 (verified in Sec. 7.1 -> is_config_todo = 0)
      const saleActs = ['vente_ancien', 'vefa', 'donation'];
      for (const actType of saleActs) {
        db.run(
          `INSERT INTO tariff_fee_brackets (tariff_version_id, act_type, min_centimes, max_centimes, rate_bps, sort_order, is_config_todo)
           VALUES (?, ?, 0, 50000000, 300, 1, 0)`,
          [tariffVersionId, actType]
        );
        db.run(
          `INSERT INTO tariff_fee_brackets (tariff_version_id, act_type, min_centimes, max_centimes, rate_bps, sort_order, is_config_todo)
           VALUES (?, ?, 50000000, 100000000, 200, 2, 0)`,
          [tariffVersionId, actType]
        );
        db.run(
          `INSERT INTO tariff_fee_brackets (tariff_version_id, act_type, min_centimes, max_centimes, rate_bps, sort_order, is_config_todo)
           VALUES (?, ?, 100000000, NULL, 100, 3, 0)`,
          [tariffVersionId, actType]
        );
      }

      // Promesse & Hypotheque placeholder brackets flagged CONFIG_TODO = 1 until Annex verified
      for (const actType of ['promesse', 'hypotheque', 'societe', 'autre']) {
        db.run(
          `INSERT INTO tariff_fee_brackets (tariff_version_id, act_type, min_centimes, max_centimes, rate_bps, sort_order, is_config_todo)
           VALUES (?, ?, 0, NULL, 100, 1, 1)`,
          [tariffVersionId, actType]
        );
      }

      // Fixed acts from Decree 08-243 Annex (CONFIG_TODO = 1)
      const fixedActs = [
        ['PROCURATION', 'وكالة توثيقية', 'Procuration authentique', 200000, 'ملحق المرسوم 08-243 (CONFIG_TODO)'],
        ['ATTESTATION', 'شهادة توثيقية / إيداع', 'Attestation / Dépôt de pièces', 150000, 'ملحق المرسوم 08-243 (CONFIG_TODO)'],
        ['MAINLEVEE', 'عقد رفع يد عن رهن', 'Mainlevée d’hypothèque', 300000, 'ملحق المرسوم 08-243 (CONFIG_TODO)'],
      ] as const;

      for (const [code, ar, fr, amt, ref] of fixedActs) {
        db.run(
          `INSERT INTO tariff_fixed_acts (tariff_version_id, act_code, label_ar, label_fr, fixed_amount_centimes, legal_ref, is_config_todo)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
          [tariffVersionId, code, ar, fr, amt, ref]
        );
      }

      // Tax rules (CONFIG_TODO = 1 pending Official Gazette verification)
      const taxRules = [
        ['ancien', 'ENREGISTREMENT', 'حقوق التسجيل (5%)', 500, 'قانون التسجيل — يُراجع في الجريدة الرسمية'],
        ['ancien', 'PUBLICITE', 'رسم الإشهار العقاري (1%)', 100, 'رسم الإشهار العقاري — يُراجع في الجريدة الرسمية'],
        ['promesse', 'PROMESSE', 'رسم الوعد بالبيع (2.5%)', 250, 'المادة 252 ق. التسجيل / ق.م 2026 — يُراجع'],
        ['vefa', 'ENREGISTREMENT', 'حقوق التسجيل — بيع على التصاميم', 500, 'قانون المالية / ق. التسجيل — يُراجع'],
        ['vefa', 'PUBLICITE', 'رسم الإشهار العقاري — بيع على التصاميم', 100, 'رسم الإشهار العقاري — يُراجع'],
        ['social', 'ENREGISTREMENT', 'حقوق التسجيل — سكن اجتماعي (مخفّض)', 100, 'يُضبط حسب قانون المالية'],
        ['public_program', 'ENREGISTREMENT', 'حقوق التسجيل — برنامج عمومي', 100, 'يُضبط حسب قانون المالية'],
      ] as const;

      for (const [profile, taxCode, labelAr, bps, ref] of taxRules) {
        db.run(
          `INSERT INTO tariff_tax_rules (tariff_version_id, tax_profile, tax_code, label_ar, rate_bps, legal_ref, is_config_todo)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
          [tariffVersionId, profile, taxCode, labelAr, bps, ref]
        );
      }
    }

    // Disabled feature stubs
    for (const stub of DISABLED_FEATURE_STUBS) {
      db.run(
        `INSERT OR IGNORE INTO disabled_feature_stubs (feature_key, status, open_question_ref)
         VALUES (?, ?, ?)`,
        [stub.featureKey, stub.status, stub.openQuestionRef]
      );
    }

    return { tariffVersionId };
  });
}

export function seedLedgerAccountsAfterOpening(db: SqliteDb): void {
  for (const acc of LEDGER_ACCOUNT_SEEDS) {
    db.run(
      `INSERT OR IGNORE INTO ledger_accounts (code, account_code, label_ar, label_fr, normal_side)
       VALUES (?, ?, ?, ?, ?)`,
      [acc.code, acc.accountCode, acc.labelAr, acc.labelFr, acc.normalSide]
    );
  }
}
