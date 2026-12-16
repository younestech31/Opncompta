import { AccountCode, DomainComplianceError } from '../../domain/errors';
import { SqliteDb } from '../interfaces';

const SQLITE_ERR_MESSAGES: Record<string, string> = {
  ERR_IMMUTABLE_JOURNAL_UPDATE: 'يومية العمليات غير قابلة للتعديل؛ التصحيح يكون بقيد عكسي مؤرّخ على نفس الحساب.',
  ERR_IMMUTABLE_JOURNAL_DELETE: 'ممنوع حذف قيود اليومية.',
  ERR_INSTRUMENT_DELETE_FORBIDDEN: 'الصكوك لا تُحذف أبداً؛ تُلغى أو تُعلّم مرفوضة مع حفظ الأثر.',
  ERR_BOTH_ACCOUNTS_MUST_BE_OPENED: 'يجب تسجيل شهادتي فتح حسابي SDC و OPN قبل أي قيد.',
  ERR_BOTH_CHEQUE_BOOKS_REQUIRED: 'يجب تسجيل أول دفتر صكوك لكل من SDC و OPN قبل أي عملية.',
  ERR_CHEQUE_BOOK_SAME_ACCOUNT_OVERLAP: 'تداخل مرفوض في نطاق أرقام دفتر الصكوك على الحساب نفسه.',
  ERR_INVALID_OR_GAPPED_CHEQUE_NUMBER: 'رقم الصك الصادر يجب أن يكون متسلسلاً دون فجوات ومن دفتر نشط لنفس الحساب.',
  ERR_CASH_BANNED_ON_DOSSIER_TYPE: 'النقد محظور قانوناً في بيوع العقار والمركبات والبيع على التصاميم (قانون المالية 2025).',
  ERR_CASH_EXCEEDS_FINANCE_LAW_CEILING: 'المبلغ النقدي يتجاوز سقف قانون المالية المعتمد في التعريفة.',
  ERR_SDC_DEFICIT_DISBURSEMENT_FROZEN: 'الصرف من SDC مجمّد لوجود عجز في معادلة مطابقة SDC.',
  ERR_OPN_DEFICIT_EXPENSE_FROZEN: 'صرف مصاريف OPN مجمّد لوجود عجز في معادلة مطابقة OPN.',
  ERR_OPN_REFUND_EXCEEDS_CLEARED_DOSSIER_PROVISIONS: 'مجموع استردادات OPN_PROVISION_REFUND تجاوز المخصصات المحصّلة (المرصودة وغير المرفوضة) لهذا الملف.',
  ERR_SDC_OUTGOING_REQUIRES_CLEARED_FUNDS_AND_TAX_DOC: 'لا صرف من SDC قبل تحصيل الصك الوارد واستيفاء شروط نوع الوديعة.',
  ERR_SDC_ARRHES_DISBURSEMENT_DISABLED: 'صرف وديعة العربون / تسبيق الوعد (arrhes) غير مفعّل في هذا الإصدار بانتظار التأكيد.',
  ERR_SDC_LOAN_DEPOSIT_LOCKED: 'مال القرض (loan_deposit) محبوس على SDC؛ صرف البائع أو المرتهن مغلق بقرار المكتب.',
  ERR_DEPOSIT_SETTLED_REQUIRES_CLEARED_OUTGOING: 'لا تُغلق الوديعة (settled) قبل إثبات خصم أدوات الصرف في كشف حساب SDC.',
  ERR_SDC_TAX_CHEQUE_INVALID: 'صك قباضة الضرائب من SDC غير مطابق للدين المثبت أو تكرر إصداره.',
  ERR_SDC_REFUND_CHEQUE_INVALID: 'صك/تحويل رد الباقي للزبون من SDC غير مسموح أو المستفيد/المبلغ غير مطابق.',
  ERR_INSTRUMENT_CLEARED_REQUIRES_STATEMENT_MATCH: 'لا يُعد الصك محصّلاً قبل مطابقته لسطر في كشف الحساب نفسه.',
  ERR_STATEMENT_LINE_ALREADY_MATCHED: 'سطر كشف الخزينة مطابق مسبقاً ولا يُطابق مرتين.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_TVA_CONFIG_TODO: 'نسبة الرسم على القيمة المضافة تحمل علامة CONFIG_TODO: الوصل النهائي ممنوع.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_CASH_CONFIG_TODO: 'سقف النقد يحمل علامة CONFIG_TODO: الوصل النهائي للدفع النقدي ممنوع.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_BRACKET_CONFIG_TODO: 'شطور الأتعاب المستعملة تحمل علامة CONFIG_TODO: الوصل النهائي ممنوع.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_FIXED_ACT_CONFIG_TODO: 'العقد الثابت يحمل علامة CONFIG_TODO: الوصل النهائي ممنوع.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_CONFIG_TODO: 'إحدى القيم المستعملة في الوصل تحمل علامة CONFIG_TODO: يُسمح بالمسودة فقط.',
  ERR_RECEIPT_FINAL_BLOCKED_BY_TAX_RULE_CONFIG_TODO: 'أحد الرسوم المستعملة يحمل علامة CONFIG_TODO: الوصل النهائي ممنوع.',
  ERR_CANNOT_CLOSE_DOSSIER_UNSETTLED_SDC: 'لا يُغلق الملف وفي ذمته وديعة SDC غير مصفّاة.',
  ERR_CANNOT_CLOSE_DOSSIER_UNMET_RELEASE_CONDITIONS: 'لا يُغلق الملف قبل استيفاء جميع شروط الإفراج.',
  ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION: 'إلغاء علامة CONFIG_TODO يتطلب مرجع الجريدة الرسمية والمراجع والتاريخ.',
  ERR_PROMOTER_MUST_BE_LEGAL_ENTITY: 'المرقي العقاري يجب أن يكون شخصاً معنوياً مسجلاً (شركة / مؤسسة بسجل تجاري و NIF).',
  ERR_PROMOTER_BATCH_LOCKED: 'مسودة دفعة المرقي مقفلة أو صادرة بالفعل ولا يمكن تعديل ودائعها.',
  ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT: 'لا يدخل شيك المرقي إلا مال مرصود فعلاً في كشف خزينة SDC (حالة خضراء).',
  ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER: 'الدفعة المجمعة مخصصة لمرقٍ واحد فقط؛ لا تُخلط ودائع مرقين مختلفين أو ودائع بلا مرقي.',
  ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN: 'صرف المرقي محظور في بيوع العقار القديم (vente_ancien).',
  ERR_PROMOTER_DEPOSIT_ALREADY_RESERVED: 'الوديعة محجوزة بالفعل في دفعة مرقي أخرى ولا يمكن إضافتها مرتين.',
  ERR_SDC_PROMOTER_PAYOUT_INVALID: 'شيك أو تحويل المرقي غير مطابق لشروط الصرف المرصود أو المستفيد القانوني أو مجموع الدفعة.',
};

export function mapToComplianceError(
  err: unknown,
  ctx: { accountCode: AccountCode | null; dossierId: number | null }
): DomainComplianceError {
  if (err instanceof DomainComplianceError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const matchedCode = Object.keys(SQLITE_ERR_MESSAGES).find((code) => msg.includes(code));
  if (matchedCode) {
    return new DomainComplianceError(
      matchedCode,
      ctx.accountCode,
      ctx.dossierId,
      { sqliteError: msg },
      SQLITE_ERR_MESSAGES[matchedCode]
    );
  }
  if (msg.includes('FOREIGN KEY constraint failed') || msg.includes('CHECK constraint failed') || msg.includes('UNIQUE constraint failed')) {
    return new DomainComplianceError(
      'ERR_SQLITE_CONSTRAINT_VIOLATION',
      ctx.accountCode,
      ctx.dossierId,
      { sqliteError: msg },
      `رفض قاعدة البيانات لمخالفة القيد النظامي: ${msg}`
    );
  }
  return new DomainComplianceError(
    'ERR_UNEXPECTED_COMPLIANCE_FAILURE',
    ctx.accountCode,
    ctx.dossierId,
    { rawError: msg },
    msg
  );
}

/**
 * Executes domain checks + DB transaction. On any DomainComplianceError or SQLite RAISE(ABORT) / constraint failure,
 * the failed transaction rolls back cleanly and the attempted violation is persisted in a SEPARATE transaction.
 */
export function runGuardedMutation<T>(
  db: SqliteDb,
  ctx: { operatorName: string; accountCode: AccountCode | null; dossierId: number | null; action?: string },
  domainCheck: () => void,
  dbOperation: () => T
): T {
  try {
    domainCheck();
    return db.transaction(() => dbOperation());
  } catch (err) {
    const mapped = mapToComplianceError(err, ctx);
    try {
      db.transaction(() => {
        db.run(
          `INSERT INTO compliance_attempts
           (event_type, rule_code, account_code, dossier_id, details_json, operator_name)
           VALUES ('RULE_VIOLATION_BLOCKED', ?, ?, ?, ?, ?)`,
          [
            mapped.ruleCode,
            mapped.accountCode,
            mapped.dossierId,
            JSON.stringify({ ...mapped.details, action: ctx.action ?? null, message: mapped.message }),
            ctx.operatorName.trim() || 'الموثق',
          ]
        );
      });
    } catch {
      // Never mask original compliance error if violation logging encounters a secondary issue
    }
    throw mapped;
  }
}
