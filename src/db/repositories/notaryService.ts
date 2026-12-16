import { isCalendarDate } from '../../domain/date';
import { ChequeBookRecord, findStubGaps, validateNewChequeBook, validateOutgoingChequeFromBook } from '../../domain/chequeBook';
import {
  assertDossierCanClose,
  DossierDeadlineAlert,
  DossierStatus,
  DossierType,
  evaluateArt256DepositMilestones,
  evaluateDossierDeadlines,
  PartyInput,
  validatePartyInput,
} from '../../domain/dossiers';
import { AccountCode, DomainComplianceError } from '../../domain/errors';
import {
  AmountLayerBadge,
  ChequeDeadlineInfo,
  computeChequePresentationDeadline,
  formatOpnIntakeNote,
  getInstrumentAmountLayerInfo,
  IncomingWarning,
  InstrumentDirection,
  InstrumentKind,
  InstrumentStatus,
  isDirectStatementKind,
  OpnIntakeTarget,
  OpnOutgoingRole,
  OriginZone,
  parseOpnIntakeNote,
  SdcOutgoingRole,
  validateIncomingInstrument,
  validateInstrumentTransition,
} from '../../domain/instruments';
import { buildReversalEntry, JournalEntryInput, JournalEntryRecord, validateJournalEntryInput } from '../../domain/journal';
import { Centimes } from '../../domain/money';
import {
  assertDistinctAccountNumbers,
  assertDualAccountsAndBooksReady,
  OfficeConfigRecord,
  TreasuryAccountRecord,
  validateTreasuryAccountInput,
} from '../../domain/office';
import { buildItemizedReceipt, ItemizedReceiptModel, ReceiptStatus } from '../../domain/receipt';
import { computeOpnReconciliation, computeSdcReconciliation, ReconciliationResult } from '../../domain/reconciliation';
import {
  assertSdcDepositKindAllowedInV1,
  computeSdcSettlement,
  validateTaxClearanceDoc,
  SdcDepositKind,
  SdcExemptionBasis,
  SdcSettlementBasis,
  SdcSettlementComputation,
  TaxClearanceDocInput,
} from '../../domain/sdcSettlement';
import { normalizeStatementRows, RawStatementRow, StatementLineRecord, validateStatementLineMatch } from '../../domain/statements';
import { DisabledFeatureKey, invokeDisabledStub } from '../../domain/stubs';
import {
  classifyPromoterDepositLayer,
  evaluateFgcmpiAlert,
  FgcmpiAlertInfo,
  PromoterBatchAnnexRow,
  PromoterBatchCandidateDeposit,
  PromoterDepositLayer,
  validatePromoterBatchSelection,
} from '../../domain/promoters';
import {
  calculateDossierQuote,
  DossierQuoteResult,
  TariffBracket,
  TariffFixedAct,
  TariffTaxRule,
  TariffVersion,
  TaxProfile,
} from '../../domain/tariffs';
import { SqliteDb } from '../interfaces';
import { seedLedgerAccountsAfterOpening, seedSystemBaseline } from '../seed/defaultTariff2026';
import { runGuardedMutation } from './complianceRunner';

export interface TodayDashboardData {
  todayIso: string;
  officeReady: boolean;
  sdcReconciliation: ReconciliationResult;
  opnReconciliation: ReconciliationResult;
  chequeDeadlines: Array<{
    instrumentId: number;
    internalRef: string;
    accountCode: AccountCode;
    instrumentNumber: string;
    drawerName: string;
    amountCentimes: Centimes;
    status: InstrumentStatus;
    deadline: ChequeDeadlineInfo;
  }>;
  stubGaps: Array<{ bookId: number; accountCode: AccountCode; bookLabel: string; missingNumbers: number[] }>;
  unallocatedSdcItems: Array<{
    id: number;
    statementLineId: number;
    amountCentimes: Centimes;
    bankReference: string;
    lineDate: string;
    label: string;
  }>;
  dossierAlerts: DossierDeadlineAlert[];
  fgcmpiAlerts: Array<{
    projectId: number;
    promoterPartyId: number;
    promoterName: string;
    projectName: string;
    projectRef: string;
    fgcmpiCertRef: string | null;
    fgcmpiExpiresAt: string | null;
    alert: FgcmpiAlertInfo;
  }>;
  configTodoWarnings: string[];
  recentBlockedAttemptsCount: number;
}

export class NotaryService {
  constructor(private readonly db: SqliteDb) {}

  public ensureBaseline(): { tariffVersionId: number } {
    return seedSystemBaseline(this.db);
  }

  public getOfficeConfig(): OfficeConfigRecord | null {
    const row = this.db.get<Record<string, unknown>>(`SELECT * FROM office_config WHERE id = 1`);
    if (!row) return null;
    return {
      notaryName: String(row.notary_name),
      officeAddress: String(row.office_address),
      wilayaTreasury: String(row.wilaya_treasury),
      assujettiTva: Number(row.assujetti_tva) === 1,
      activeTariffVersionId: row.active_tariff_version_id ? Number(row.active_tariff_version_id) : null,
      // Historical stored values are not evidence of encryption; report the active adapter.
      dbCipherMode: this.db.mode,
      lastEncryptedBackupAt: row.last_encrypted_backup_at ? String(row.last_encrypted_backup_at) : null,
    };
  }

  public getTreasuryAccounts(): TreasuryAccountRecord[] {
    return this.db
      .all<Record<string, unknown>>(`SELECT * FROM treasury_accounts ORDER BY code DESC`)
      .map((r) => ({
        code: r.code as AccountCode,
        accountNumber: String(r.account_number),
        certificateTitle: String(r.certificate_title),
        certificateRef: String(r.certificate_ref),
        openedAt: String(r.opened_at),
        authorizedSignatory: String(r.authorized_signatory),
        certificateScanPath: r.certificate_scan_path ? String(r.certificate_scan_path) : null,
      }));
  }

  public getChequeBooks(accountCode?: AccountCode): ChequeBookRecord[] {
    const sql = accountCode
      ? `SELECT * FROM cheque_books WHERE account_code = ? ORDER BY id DESC`
      : `SELECT * FROM cheque_books ORDER BY account_code DESC, id DESC`;
    const rows = accountCode
      ? this.db.all<Record<string, unknown>>(sql, [accountCode])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => ({
      id: Number(r.id),
      accountCode: r.account_code as AccountCode,
      bookLabel: String(r.book_label),
      seriesFrom: Number(r.series_from),
      seriesTo: Number(r.series_to),
      nextExpectedNumber: Number(r.next_expected_number),
      status: r.status as ChequeBookRecord['status'],
      issuedAt: String(r.issued_at),
      closedAt: r.closed_at ? String(r.closed_at) : null,
      closureReason: r.closure_reason ? String(r.closure_reason) : null,
    }));
  }

  public setupOfficeAndAccounts(params: {
    office: Omit<OfficeConfigRecord, 'activeTariffVersionId' | 'dbCipherMode' | 'lastEncryptedBackupAt'>;
    sdcAccount: TreasuryAccountRecord;
    opnAccount: TreasuryAccountRecord;
    sdcFirstBook: { bookLabel: string; seriesFrom: number; seriesTo: number; issuedAt: string };
    opnFirstBook: { bookLabel: string; seriesFrom: number; seriesTo: number; issuedAt: string };
    operatorName: string;
  }): void {
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: null, dossierId: null, action: 'OFFICE_SETUP' },
      () => {
        if (!params.office.notaryName.trim() || !params.office.officeAddress.trim() || !params.office.wilayaTreasury.trim() ||
            typeof params.office.assujettiTva !== 'boolean') {
          throw new DomainComplianceError('ERR_OFFICE_SETUP_INCOMPLETE', null, null, {}, 'بيانات المكتب إلزامية.');
        }
        validateTreasuryAccountInput(params.sdcAccount);
        validateTreasuryAccountInput(params.opnAccount);
        assertDistinctAccountNumbers(params.sdcAccount.accountNumber, params.opnAccount.accountNumber);
        if (params.sdcAccount.code !== 'SDC' || params.opnAccount.code !== 'OPN') {
          throw new DomainComplianceError('ERR_INVALID_SETUP_CODES', null, null, {}, 'يجب تسجيل حساب SDC وحساب OPN معاً.');
        }
        validateNewChequeBook([], { accountCode: 'SDC', ...params.sdcFirstBook });
        validateNewChequeBook([], { accountCode: 'OPN', ...params.opnFirstBook });
        if (!isCalendarDate(params.sdcFirstBook.issuedAt) || !isCalendarDate(params.opnFirstBook.issuedAt)) {
          throw new DomainComplianceError('ERR_INVALID_CHEQUE_BOOK_DATE', null, null, {}, 'تاريخ إصدار دفتر الصكوك غير صالح.');
        }

      },
      () => {
        for (const acc of [params.sdcAccount, params.opnAccount]) {
          const existing = this.db.get<{ account_number: string }>('SELECT account_number FROM treasury_accounts WHERE code = ?', [acc.code]);
          if (existing && existing.account_number !== acc.accountNumber.trim()) {
            const activity = this.db.get<{ n: number }>(
              `SELECT (SELECT COUNT(*) FROM journal_entries WHERE account_code = ?)
                    + (SELECT COUNT(*) FROM instruments WHERE account_code = ?)
                    + (SELECT COUNT(*) FROM treasury_statements WHERE account_code = ?) AS n`,
              [acc.code, acc.code, acc.code]
            );
            if ((activity?.n ?? 0) > 0) {
              throw new DomainComplianceError('ERR_ACCOUNT_NUMBER_CHANGE_WITH_ACTIVITY', acc.code, null, {}, 'لا يمكن تغيير رقم حساب مسجلت عليه حركات أو كشوف دون إجراء تصحيح معتمد.');
            }
          }
        }
        const { tariffVersionId } = seedSystemBaseline(this.db);
        const existingOffice = this.db.get(`SELECT id FROM office_config WHERE id = 1`);
        if (existingOffice) {
          this.db.run(
            `UPDATE office_config SET notary_name = ?, office_address = ?, wilaya_treasury = ?, assujetti_tva = ? WHERE id = 1`,
            [params.office.notaryName, params.office.officeAddress, params.office.wilayaTreasury, params.office.assujettiTva ? 1 : 0]
          );
        } else {
          this.db.run(
            `INSERT INTO office_config (id, notary_name, office_address, wilaya_treasury, assujetti_tva, active_tariff_version_id, db_cipher_mode)
             VALUES (1, ?, ?, ?, ?, ?, ?)`,
            [
              params.office.notaryName,
              params.office.officeAddress,
              params.office.wilayaTreasury,
              params.office.assujettiTva ? 1 : 0,
              tariffVersionId,
              // The legacy CHECK only supports these two values. Native plaintext
              // is restricted to memory; use the non-encrypted legacy marker.
              this.db.mode === 'sqlite_unencrypted' ? 'wasm_preview' : this.db.mode,
            ]
          );
        }

        for (const acc of [params.sdcAccount, params.opnAccount]) {
          this.db.run(
            `INSERT INTO treasury_accounts (code, account_number, certificate_title, certificate_ref, opened_at, authorized_signatory, certificate_scan_path)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET account_number = excluded.account_number,
               certificate_title = excluded.certificate_title, certificate_ref = excluded.certificate_ref,
               opened_at = excluded.opened_at, authorized_signatory = excluded.authorized_signatory,
               certificate_scan_path = COALESCE(excluded.certificate_scan_path, treasury_accounts.certificate_scan_path)`,
            [
              acc.code,
              acc.accountNumber.trim(),
              acc.certificateTitle.trim(),
              acc.certificateRef.trim(),
              acc.openedAt,
              acc.authorizedSignatory,
              acc.certificateScanPath ?? null,
            ]
          );
        }

        seedLedgerAccountsAfterOpening(this.db);

        if (this.getChequeBooks('SDC').length === 0) {
          this.db.run(
            `INSERT INTO cheque_books (account_code, book_label, series_from, series_to, next_expected_number, status, issued_at)
             VALUES ('SDC', ?, ?, ?, ?, 'active', ?)`,
            [params.sdcFirstBook.bookLabel, params.sdcFirstBook.seriesFrom, params.sdcFirstBook.seriesTo, params.sdcFirstBook.seriesFrom, params.sdcFirstBook.issuedAt]
          );
        }
        if (this.getChequeBooks('OPN').length === 0) {
          this.db.run(
            `INSERT INTO cheque_books (account_code, book_label, series_from, series_to, next_expected_number, status, issued_at)
             VALUES ('OPN', ?, ?, ?, ?, 'active', ?)`,
            [params.opnFirstBook.bookLabel, params.opnFirstBook.seriesFrom, params.opnFirstBook.seriesTo, params.opnFirstBook.seriesFrom, params.opnFirstBook.issuedAt]
          );
        }
      }
    );
  }

  public registerChequeBook(params: {
    accountCode: AccountCode;
    bookLabel: string;
    seriesFrom: number;
    seriesTo: number;
    issuedAt: string;
    operatorName: string;
  }): { bookId: number; crossAccountOverlapWarning: boolean } {
    let warning = false;
    const bookId = runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: params.accountCode, dossierId: null, action: 'REGISTER_CHEQUE_BOOK' },
      () => {
        const existing = this.getChequeBooks();
        if (!isCalendarDate(params.issuedAt)) {
          throw new DomainComplianceError('ERR_INVALID_CHEQUE_BOOK_DATE', params.accountCode, null, {}, 'تاريخ إصدار دفتر الصكوك غير صالح.');
        }
        const check = validateNewChequeBook(existing, params);
        warning = check.crossAccountOverlapWarning;
      },
      () => {
        const res = this.db.run(
          `INSERT INTO cheque_books (account_code, book_label, series_from, series_to, next_expected_number, status, issued_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          [params.accountCode, params.bookLabel, params.seriesFrom, params.seriesTo, params.seriesFrom, params.issuedAt]
        );
        return res.lastInsertRowid;
      }
    );
    return { bookId, crossAccountOverlapWarning: warning };
  }

  public opposeChequeBook(bookId: number, reason: string, operatorName: string): void {
    const book = this.getChequeBooks().find((b) => b.id === bookId);
    runGuardedMutation(
      this.db,
      { operatorName, accountCode: book?.accountCode ?? null, dossierId: null, action: 'OPPOSE_CHEQUE_BOOK' },
      () => {
        if (!book) throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', null, null, { bookId }, 'الدفتر غير موجود.');
        if (!reason.trim()) throw new DomainComplianceError('ERR_OPPOSITION_REQUIRES_REASON', book.accountCode, null, { bookId }, 'يجب ذكر سبب المعارضة على الدفتر.');
      },
      () => {
        this.db.run(
          `UPDATE cheque_books SET status = 'opposed', closed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), closure_reason = ? WHERE id = ?`,
          [reason.trim(), bookId]
        );
      }
    );
  }

  public getJournalEntries(accountCode?: AccountCode): JournalEntryRecord[] {
    const sql = accountCode
      ? `SELECT * FROM journal_entries WHERE account_code = ? ORDER BY id DESC`
      : `SELECT * FROM journal_entries ORDER BY id DESC`;
    const rows = accountCode
      ? this.db.all<Record<string, unknown>>(sql, [accountCode])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => ({
      id: Number(r.id),
      accountCode: r.account_code as AccountCode,
      entryDate: String(r.entry_date),
      entryType: r.entry_type as JournalEntryInput['entryType'],
      debitAccount: String(r.debit_account),
      creditAccount: String(r.credit_account),
      amountCentimes: Number(r.amount_centimes),
      dossierId: r.dossier_id ? Number(r.dossier_id) : null,
      instrumentId: r.instrument_id ? Number(r.instrument_id) : null,
      documentRef: String(r.document_ref),
      description: String(r.description),
      reversesEntryId: r.reverses_entry_id ? Number(r.reverses_entry_id) : null,
      operatorName: String(r.operator_name),
      createdAt: String(r.created_at),
    }));
  }

  public postJournalEntry(input: JournalEntryInput): number {
    return runGuardedMutation(
      this.db,
      { operatorName: input.operatorName, accountCode: input.accountCode, dossierId: input.dossierId ?? null, action: 'POST_JOURNAL_ENTRY' },
      () => {
        assertDualAccountsAndBooksReady(
          this.getTreasuryAccounts(),
          this.getChequeBooks().map((b) => b.accountCode)
        );
        validateJournalEntryInput(input);
      },
      () => this.insertJournalEntryRaw(input)
    );
  }

  private insertJournalEntryRaw(input: JournalEntryInput): number {
    const res = this.db.run(
      `INSERT INTO journal_entries (
        account_code, entry_date, entry_type, debit_account, credit_account,
        amount_centimes, dossier_id, instrument_id, document_ref, description,
        reverses_entry_id, operator_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.accountCode,
        input.entryDate,
        input.entryType,
        input.debitAccount,
        input.creditAccount,
        input.amountCentimes,
        input.dossierId ?? null,
        input.instrumentId ?? null,
        input.documentRef,
        input.description,
        input.reversesEntryId ?? null,
        input.operatorName,
      ]
    );
    return res.lastInsertRowid;
  }

  public reverseJournalEntry(
    originalEntryId: number,
    targetAccountCode: AccountCode,
    reason: string,
    operatorName: string,
    reversalDate: string
  ): number {
    const orig = this.getJournalEntries().find((e) => e.id === originalEntryId);
    return runGuardedMutation(
      this.db,
      { operatorName, accountCode: targetAccountCode, dossierId: orig?.dossierId ?? null, action: 'REVERSE_JOURNAL_ENTRY' },
      () => {
        if (!orig) {
          throw new DomainComplianceError('ERR_JOURNAL_ENTRY_NOT_FOUND', targetAccountCode, null, { originalEntryId }, 'القيد المطلوب عكسه غير موجود.');
        }
        const reversal = buildReversalEntry(orig, targetAccountCode, reason, operatorName, reversalDate);
        validateJournalEntryInput(reversal);
      },
      () => {
        const reversal = buildReversalEntry(orig!, targetAccountCode, reason, operatorName, reversalDate);
        return this.insertJournalEntryRaw(reversal);
      }
    );
  }

  public getTariffVersion(tariffVersionId?: number): TariffVersion {
    const id =
      tariffVersionId ??
      this.getOfficeConfig()?.activeTariffVersionId ??
      this.db.get<{ id: number }>(`SELECT id FROM tariff_versions ORDER BY id DESC LIMIT 1`)?.id;

    const tv = this.db.get<Record<string, unknown>>(`SELECT * FROM tariff_versions WHERE id = ?`, [id]);
    if (!tv) throw new Error('Tariff version not found');

    const brackets: TariffBracket[] = this.db
      .all<Record<string, unknown>>(`SELECT * FROM tariff_fee_brackets WHERE tariff_version_id = ? ORDER BY sort_order`, [id])
      .map((b) => ({
        id: Number(b.id),
        actType: String(b.act_type),
        minCentimes: Number(b.min_centimes),
        maxCentimes: b.max_centimes === null ? null : Number(b.max_centimes),
        rateBps: Number(b.rate_bps),
        sortOrder: Number(b.sort_order),
        isConfigTodo: Number(b.is_config_todo) === 1,
      }));

    const fixedActs: TariffFixedAct[] = this.db
      .all<Record<string, unknown>>(`SELECT * FROM tariff_fixed_acts WHERE tariff_version_id = ? ORDER BY id`, [id])
      .map((f) => ({
        id: Number(f.id),
        actCode: String(f.act_code),
        labelAr: String(f.label_ar),
        labelFr: String(f.label_fr),
        fixedAmountCentimes: Number(f.fixed_amount_centimes),
        legalRef: String(f.legal_ref),
        isConfigTodo: Number(f.is_config_todo) === 1,
      }));

    const taxRules: TariffTaxRule[] = this.db
      .all<Record<string, unknown>>(`SELECT * FROM tariff_tax_rules WHERE tariff_version_id = ? ORDER BY id`, [id])
      .map((t) => ({
        id: Number(t.id),
        taxProfile: t.tax_profile as TaxProfile,
        taxCode: t.tax_code as TariffTaxRule['taxCode'],
        labelAr: String(t.label_ar),
        rateBps: Number(t.rate_bps),
        legalRef: String(t.legal_ref),
        isConfigTodo: Number(t.is_config_todo) === 1,
      }));

    return {
      id: Number(tv.id),
      versionCode: String(tv.version_code),
      effectiveFrom: String(tv.effective_from),
      effectiveTo: tv.effective_to ? String(tv.effective_to) : null,
      financeLawRef: String(tv.finance_law_ref),
      tvaRateBps: Number(tv.tva_rate_bps),
      tvaIsConfigTodo: Number(tv.tva_is_config_todo) === 1,
      feeBracketsIsConfigTodo: Number(tv.fee_brackets_is_config_todo) === 1,
      cashCeilingCentimes: Number(tv.cash_ceiling_centimes),
      cashCeilingIsConfigTodo: Number(tv.cash_ceiling_is_config_todo) === 1,
      chequePresentDomesticDays: 20,
      chequePresentMedDays: 30,
      chequePresentOtherDays: 70,
      registrationDeadlineDays: Number(tv.registration_deadline_days),
      registrationDeadlineIsConfigTodo: Number(tv.registration_deadline_is_config_todo) === 1,
      publicityAlertDays: Number(tv.publicity_alert_days),
      publicityAlertIsConfigTodo: Number(tv.publicity_alert_is_config_todo) === 1,
      dormantDepositDays: Number(tv.dormant_deposit_days),
      dormantDepositIsConfigTodo: Number(tv.dormant_deposit_is_config_todo) === 1,
      fgcmpiExpiryAlertDays: Number(tv.fgcmpi_expiry_alert_days),
      fgcmpiAlertIsConfigTodo: Number(tv.fgcmpi_alert_is_config_todo) === 1,
      brackets,
      fixedActs,
      taxRules,
    };
  }

  public verifyTariffConfigTodo(params: {
    tariffVersionId: number;
    targetTable: 'tariff_versions' | 'tariff_fee_brackets' | 'tariff_fixed_acts' | 'tariff_tax_rules';
    targetRowId: number;
    fieldOrCode: string;
    newNumericValue?: number;
    gazetteRef: string;
    operatorName: string;
  }): void {
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: null, dossierId: null, action: 'VERIFY_TARIFF_CONFIG_TODO' },
      () => {
        if (!params.gazetteRef.trim()) {
          throw new DomainComplianceError('ERR_GAZETTE_REF_REQUIRED', null, null, {}, 'مرجع الجريدة الرسمية إلزامي لإزالة علامة CONFIG_TODO.');
        }
      },
      () => {
        const compRes = this.db.run(
          `INSERT INTO compliance_attempts (event_type, rule_code, account_code, dossier_id, details_json, operator_name)
           VALUES ('TARIFF_CONFIG_VERIFIED', ?, NULL, NULL, ?, ?)`,
          [
            params.fieldOrCode,
            JSON.stringify({
              targetTable: params.targetTable,
              targetRowId: params.targetRowId,
              gazetteRef: params.gazetteRef,
              newNumericValue: params.newNumericValue ?? null,
            }),
            params.operatorName,
          ]
        );
        this.db.run(
          `INSERT INTO tariff_verifications (tariff_version_id, target_table, target_row_id, field_or_code, gazette_ref, compliance_attempt_id, verified_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            params.tariffVersionId,
            params.targetTable,
            params.targetRowId,
            params.fieldOrCode,
            params.gazetteRef,
            compRes.lastInsertRowid,
            params.operatorName,
          ]
        );

        if (params.targetTable === 'tariff_versions') {
          const allowedCols: Record<string, string | null> = {
            tva_is_config_todo: 'tva_rate_bps',
            fee_brackets_is_config_todo: null,
            cash_ceiling_is_config_todo: 'cash_ceiling_centimes',
            registration_deadline_is_config_todo: 'registration_deadline_days',
            publicity_alert_is_config_todo: 'publicity_alert_days',
            dormant_deposit_is_config_todo: 'dormant_deposit_days',
            fgcmpi_alert_is_config_todo: 'fgcmpi_expiry_alert_days',
          };
          if (!(params.fieldOrCode in allowedCols)) {
            throw new DomainComplianceError('ERR_UNKNOWN_TARIFF_FLAG', null, null, { field: params.fieldOrCode }, 'حقل غير معروف.');
          }
          const valueCol = allowedCols[params.fieldOrCode];
          if (valueCol && params.newNumericValue !== undefined) {
            this.db.run(`UPDATE tariff_versions SET ${valueCol} = ?, ${params.fieldOrCode} = 0 WHERE id = ?`, [
              params.newNumericValue,
              params.targetRowId,
            ]);
          } else {
            this.db.run(`UPDATE tariff_versions SET ${params.fieldOrCode} = 0 WHERE id = ?`, [params.targetRowId]);
          }
        } else if (params.targetTable === 'tariff_tax_rules') {
          if (params.newNumericValue !== undefined) {
            this.db.run(`UPDATE tariff_tax_rules SET rate_bps = ?, is_config_todo = 0 WHERE id = ?`, [
              params.newNumericValue,
              params.targetRowId,
            ]);
          } else {
            this.db.run(`UPDATE tariff_tax_rules SET is_config_todo = 0 WHERE id = ?`, [params.targetRowId]);
          }
        } else if (params.targetTable === 'tariff_fixed_acts') {
          if (params.newNumericValue !== undefined) {
            this.db.run(`UPDATE tariff_fixed_acts SET fixed_amount_centimes = ?, is_config_todo = 0 WHERE id = ?`, [
              params.newNumericValue,
              params.targetRowId,
            ]);
          } else {
            this.db.run(`UPDATE tariff_fixed_acts SET is_config_todo = 0 WHERE id = ?`, [params.targetRowId]);
          }
        } else if (params.targetTable === 'tariff_fee_brackets') {
          if (params.newNumericValue !== undefined) {
            this.db.run(`UPDATE tariff_fee_brackets SET rate_bps = ?, is_config_todo = 0 WHERE id = ?`, [
              params.newNumericValue,
              params.targetRowId,
            ]);
          } else {
            this.db.run(`UPDATE tariff_fee_brackets SET is_config_todo = 0 WHERE id = ?`, [params.targetRowId]);
          }
        }
      }
    );
  }

  public createParty(input: PartyInput & { operatorName: string }): number {
    return runGuardedMutation(
      this.db,
      { operatorName: input.operatorName, accountCode: null, dossierId: null, action: 'CREATE_PARTY' },
      () => {
        validatePartyInput(input);
      },
      () => {
        const res = this.db.run(
          `INSERT INTO parties (party_type, is_resident, full_name, birth_date, address, nin, passport_or_foreign_id, rc_number, nif, promoter_reg_number, beneficial_owner_name, beneficial_owner_declared_at, id_doc_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.partyType,
            input.isResident ? 1 : 0,
            input.fullName.trim(),
            input.birthDate ?? null,
            input.address.trim(),
            input.nin?.trim() || null,
            input.passportOrForeignId?.trim() || null,
            input.rcNumber?.trim() || null,
            input.nif?.trim() || null,
            input.promoterRegNumber?.trim() || null,
            input.beneficialOwnerName?.trim() || null,
            input.beneficialOwnerDeclaredAt?.trim() || null,
            input.idDocRef?.trim() || null,
          ]
        );
        return res.lastInsertRowid;
      }
    );
  }

  public getParties(): Array<PartyInput & { id: number; createdAt: string }> {
    return this.db.all<Record<string, unknown>>(`SELECT * FROM parties ORDER BY id DESC`).map((r) => ({
      id: Number(r.id),
      partyType: r.party_type as 'natural' | 'legal',
      isResident: Number(r.is_resident) === 1,
      fullName: String(r.full_name),
      birthDate: r.birth_date ? String(r.birth_date) : null,
      address: String(r.address),
      nin: r.nin ? String(r.nin) : null,
      passportOrForeignId: r.passport_or_foreign_id ? String(r.passport_or_foreign_id) : null,
      rcNumber: r.rc_number ? String(r.rc_number) : null,
      nif: r.nif ? String(r.nif) : null,
      promoterRegNumber: r.promoter_reg_number ? String(r.promoter_reg_number) : null,
      beneficialOwnerName: r.beneficial_owner_name ? String(r.beneficial_owner_name) : null,
      beneficialOwnerDeclaredAt: r.beneficial_owner_declared_at ? String(r.beneficial_owner_declared_at) : null,
      idDocRef: r.id_doc_ref ? String(r.id_doc_ref) : null,
      createdAt: String(r.created_at),
    }));
  }

  public createDossier(params: {
    dossierNumber: string;
    dossierType: DossierType;
    taxProfile: TaxProfile;
    prixDeclareCentimes: Centimes;
    valeurRetenueCentimes?: Centimes | null;
    propertyRef?: string | null;
    conservationFonciere?: string | null;
    feePayerPartyId?: number | null;
    parties?: Array<{ partyId: number; role: string; proxyRef?: string; proxyAllowsPriceReceipt?: boolean }>;
    releaseConditions?: Array<{ conditionType: string; description: string }>;
    operatorName: string;
  }): number {
    const tariff = this.getTariffVersion();
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: null, dossierId: null, action: 'CREATE_DOSSIER' },
      () => {
        if (!params.dossierNumber.trim()) {
          throw new DomainComplianceError('ERR_DOSSIER_NUMBER_REQUIRED', null, null, {}, 'رقم الملف إلزامي.');
        }
      },
      () => {
        const res = this.db.run(
          `INSERT INTO dossiers (dossier_number, dossier_type, tax_profile, status, tariff_version_id, prix_declare_centimes, valeur_retenue_centimes, property_ref, conservation_fonciere, fee_payer_party_id, operator_name)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`,
          [
            params.dossierNumber.trim(),
            params.dossierType,
            params.taxProfile,
            tariff.id,
            params.prixDeclareCentimes,
            params.valeurRetenueCentimes ?? null,
            params.propertyRef ?? null,
            params.conservationFonciere ?? null,
            params.feePayerPartyId ?? null,
            params.operatorName,
          ]
        );
        const dossierId = res.lastInsertRowid;
        for (const p of params.parties ?? []) {
          this.db.run(
            `INSERT INTO dossier_parties (dossier_id, party_id, role, proxy_ref, proxy_allows_price_receipt) VALUES (?, ?, ?, ?, ?)`,
            [dossierId, p.partyId, p.role, p.proxyRef ?? null, p.proxyAllowsPriceReceipt ? 1 : 0]
          );
        }
        for (const rc of params.releaseConditions ?? []) {
          this.db.run(
            `INSERT INTO dossier_release_conditions (dossier_id, condition_type, description, is_met, operator_name) VALUES (?, ?, ?, 0, ?)`,
            [dossierId, rc.conditionType, rc.description, params.operatorName]
          );
        }
        return dossierId;
      }
    );
  }

  public getDossiers(): Array<{
    id: number;
    dossierNumber: string;
    dossierType: DossierType;
    taxProfile: TaxProfile;
    status: DossierStatus;
    tariffVersionId: number;
    prixDeclareCentimes: Centimes;
    valeurRetenueCentimes: Centimes | null;
    feeBaseCentimes: Centimes;
    propertyRef: string | null;
    conservationFonciere: string | null;
    feePayerPartyId: number | null;
    signedAt: string | null;
    registeredAt: string | null;
    publishedAt: string | null;
    closedAt: string | null;
    operatorName: string;
    parties: Array<{ partyId: number; fullName: string; role: string }>;
    releaseConditions: Array<{ id: number; conditionType: string; description: string; isMet: boolean; evidenceDocRef: string | null }>;
  }> {
    const rows = this.db.all<Record<string, unknown>>(`SELECT * FROM dossiers ORDER BY id DESC`);
    return rows.map((r) => {
      const dossierId = Number(r.id);
      const conditions = this.db
        .all<Record<string, unknown>>(`SELECT * FROM dossier_release_conditions WHERE dossier_id = ? ORDER BY id`, [dossierId])
        .map((c) => ({
          id: Number(c.id),
          conditionType: String(c.condition_type),
          description: String(c.description),
          isMet: Number(c.is_met) === 1,
          evidenceDocRef: c.evidence_doc_ref ? String(c.evidence_doc_ref) : null,
        }));
      const parties = this.db
        .all<Record<string, unknown>>(
          `SELECT dp.party_id, dp.role, p.full_name
           FROM dossier_parties dp
           JOIN parties p ON p.id = dp.party_id
           WHERE dp.dossier_id = ?
           ORDER BY dp.rowid`,
          [dossierId]
        )
        .map((dp) => ({
          partyId: Number(dp.party_id),
          fullName: String(dp.full_name),
          role: String(dp.role),
        }));
      return {
        id: dossierId,
        dossierNumber: String(r.dossier_number),
        dossierType: r.dossier_type as DossierType,
        taxProfile: r.tax_profile as TaxProfile,
        status: r.status as DossierStatus,
        tariffVersionId: Number(r.tariff_version_id),
        prixDeclareCentimes: Number(r.prix_declare_centimes),
        valeurRetenueCentimes: r.valeur_retenue_centimes === null ? null : Number(r.valeur_retenue_centimes),
        feeBaseCentimes: Number(r.fee_base_centimes),
        propertyRef: r.property_ref ? String(r.property_ref) : null,
        conservationFonciere: r.conservation_fonciere ? String(r.conservation_fonciere) : null,
        feePayerPartyId: r.fee_payer_party_id ? Number(r.fee_payer_party_id) : null,
        signedAt: r.signed_at ? String(r.signed_at) : null,
        registeredAt: r.registered_at ? String(r.registered_at) : null,
        publishedAt: r.published_at ? String(r.published_at) : null,
        closedAt: r.closed_at ? String(r.closed_at) : null,
        operatorName: String(r.operator_name),
        parties,
        releaseConditions: conditions,
      };
    });
  }

  public fulfillReleaseCondition(conditionId: number, evidenceDocRef: string, operatorName: string): void {
    const cond = this.db.get<{ dossier_id: number }>(`SELECT dossier_id FROM dossier_release_conditions WHERE id = ?`, [conditionId]);
    runGuardedMutation(
      this.db,
      { operatorName, accountCode: 'SDC', dossierId: cond?.dossier_id ?? null, action: 'FULFILL_RELEASE_CONDITION' },
      () => {
        if (!cond) throw new DomainComplianceError('ERR_CONDITION_NOT_FOUND', null, null, { conditionId }, 'شرط الإفراج غير موجود.');
        if (!evidenceDocRef.trim()) throw new DomainComplianceError('ERR_EVIDENCE_DOC_REQUIRED', null, cond.dossier_id, {}, 'مرجع الوثيقة المثبتة إلزامي.');
      },
      () => {
        this.db.run(
          `UPDATE dossier_release_conditions SET is_met = 1, evidence_doc_ref = ?, met_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
          [evidenceDocRef.trim(), conditionId]
        );
        const unmet = this.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM dossier_release_conditions WHERE dossier_id = ? AND is_met = 0`,
          [cond!.dossier_id]
        );
        if ((unmet?.cnt ?? 0) === 0) {
          this.db.run(`UPDATE sdc_deposits SET release_condition_met = 1 WHERE dossier_id = ?`, [cond!.dossier_id]);
        }
      }
    );
  }

  /** Payment is confirmed only when active outgoing instruments (tax/refund or consolidated promoter payout) are cleared against SDC statement debit lines. */
  private areSettlementChequesConfirmed(depositId: number): boolean {
    const promoterPaidInst = this.db.get<{ id: number }>(
      `SELECT i.id
       FROM promoter_payout_batch_items pbi
       JOIN promoter_payout_batches pb ON pb.id = pbi.batch_id
       JOIN instruments i ON i.id = pb.instrument_id AND i.promoter_batch_id = pb.id
       JOIN journal_entries j ON j.id = i.posted_entry_id AND j.instrument_id = i.id
         AND j.account_code = i.account_code AND j.amount_centimes = i.amount_centimes
       WHERE pbi.deposit_id = ?
         AND pb.status = 'paid'
         AND i.account_code = 'SDC'
         AND i.direction = 'out'
         AND i.sdc_role = 'PROMOTER_PAYOUT'
         AND i.status = 'cleared'
         AND i.clearance_date IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM treasury_statement_lines l
           WHERE l.account_code = i.account_code AND l.direction = 'debit'
             AND l.amount_centimes = i.amount_centimes AND l.line_date = i.clearance_date
             AND l.matched_journal_entry_id = i.posted_entry_id
         )
       ORDER BY pb.id DESC LIMIT 1`,
      [depositId]
    );
    if (promoterPaidInst) return true;

    const settlement = this.db.get<{
      tax_debt_paid_centimes: number;
      client_refund_centimes: number;
    }>(
      `SELECT tax_debt_paid_centimes, client_refund_centimes
       FROM sdc_settlements WHERE deposit_id = ? ORDER BY id DESC LIMIT 1`,
      [depositId]
    );
    if (!settlement) return false;
    const checks = [
      { amount: settlement.tax_debt_paid_centimes, role: 'TAX_DEBT' },
      { amount: settlement.client_refund_centimes, role: 'CLIENT_REFUND' },
    ];
    const active = checks.filter((c) => c.amount > 0);
    if (active.length === 0) return false;
    return active.every((c) => {
      const activeInst = this.db.get<{ id: number }>(
        `SELECT i.id FROM instruments i
         JOIN journal_entries j ON j.id = i.posted_entry_id AND j.instrument_id = i.id
           AND j.account_code = i.account_code AND j.amount_centimes = i.amount_centimes
         WHERE i.sdc_deposit_id = ? AND i.account_code = 'SDC'
           AND i.sdc_role = ? AND i.amount_centimes = ?
           AND i.direction = 'out' AND i.status = 'cleared' AND i.clearance_date IS NOT NULL
           AND EXISTS (SELECT 1 FROM treasury_statement_lines l
             WHERE l.account_code = i.account_code AND l.direction = 'debit'
               AND l.amount_centimes = i.amount_centimes AND l.line_date = i.clearance_date
               AND l.matched_journal_entry_id = i.posted_entry_id)
         ORDER BY i.id DESC LIMIT 1`,
        [depositId, c.role, c.amount]
      );
      return Boolean(activeInst);
    });
  }

  public updateDossierMilestones(params: {
    dossierId: number;
    status?: DossierStatus;
    valeurRetenueCentimes?: Centimes | null;
    signedAt?: string | null;
    registeredAt?: string | null;
    publishedAt?: string | null;
    operatorName: string;
  }): void {
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: null, dossierId: params.dossierId, action: 'UPDATE_DOSSIER' },
      () => {
        if (params.status === 'closed') {
          const deposits = this.db.all<{ id: number; status: string }>(
            'SELECT id, status FROM sdc_deposits WHERE dossier_id = ?', [params.dossierId]
          );
          const unsettled = deposits.filter((d) => d.status !== 'settled' || !this.areSettlementChequesConfirmed(d.id)).length;
          const unmet = this.db.get<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM dossier_release_conditions WHERE dossier_id = ? AND is_met = 0`,
            [params.dossierId]
          );
          assertDossierCanClose({
            dossierId: params.dossierId,
            unsettledSdcDepositsCount: unsettled,
            unmetReleaseConditionsCount: unmet?.cnt ?? 0,
          });
        }
      },
      () => {
        const cur = this.db.get<Record<string, unknown>>(`SELECT * FROM dossiers WHERE id = ?`, [params.dossierId]);
        if (!cur) throw new Error('Dossier not found');
        this.db.run(
          `UPDATE dossiers
           SET status = ?, valeur_retenue_centimes = ?, signed_at = ?, registered_at = ?, published_at = ?,
               closed_at = CASE WHEN ? = 'closed' THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE closed_at END
           WHERE id = ?`,
          [
            params.status ?? cur.status,
            params.valeurRetenueCentimes !== undefined ? params.valeurRetenueCentimes : cur.valeur_retenue_centimes,
            params.signedAt !== undefined ? params.signedAt : cur.signed_at,
            params.registeredAt !== undefined ? params.registeredAt : cur.registered_at,
            params.publishedAt !== undefined ? params.publishedAt : cur.published_at,
            params.status ?? cur.status,
            params.dossierId,
          ]
        );
      }
    );
  }

  private resolveDefaultBeneficiaryPartyId(
    dossierId: number | null | undefined,
    depositKind: SdcDepositKind,
    payerPartyId: number
  ): number {
    if (!dossierId) return payerPartyId;
    const targetRole =
      depositKind === 'company_capital'
        ? 'manager'
        : depositKind === 'vefa_installment'
        ? 'promoter'
        : depositKind === 'price_fifth' || depositKind === 'contract_deposit'
        ? 'seller'
        : null;
    if (!targetRole) return payerPartyId;
    const matched = this.db.get<{ party_id: number }>(
      `SELECT party_id FROM dossier_parties WHERE dossier_id = ? AND role = ? ORDER BY rowid ASC LIMIT 1`,
      [dossierId, targetRole]
    );
    return matched?.party_id ?? payerPartyId;
  }

  private resolvePromoterAttribution(params: {
    dossierId: number | null | undefined;
    depositKind: SdcDepositKind | string;
    promoterPartyId?: number | null;
    promoterProjectId?: number | null;
  }): { promoterPartyId: number | null; promoterProjectId: number | null } {
    let promoterPartyId = params.promoterPartyId ?? null;
    const promoterProjectId = params.promoterProjectId ?? null;

    if (promoterProjectId !== null) {
      const proj = this.db.get<{ id: number; promoter_party_id: number }>(
        `SELECT id, promoter_party_id FROM promoter_projects WHERE id = ?`,
        [promoterProjectId]
      );
      if (!proj) {
        throw new DomainComplianceError(
          'ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER',
          'SDC',
          params.dossierId ?? null,
          { promoterProjectId },
          'مشروع الترقية العقارية المختار غير موجود.'
        );
      }
      if (promoterPartyId !== null && proj.promoter_party_id !== promoterPartyId) {
        throw new DomainComplianceError(
          'ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER',
          'SDC',
          params.dossierId ?? null,
          { promoterPartyId, promoterProjectId, expectedPromoterId: proj.promoter_party_id },
          'المشروع المختار لا يتبع للمرقي العقاري المحدد.'
        );
      }
      promoterPartyId = proj.promoter_party_id;
    }

    if (promoterPartyId === null && params.dossierId && params.depositKind === 'vefa_installment') {
      const linked = this.db.get<{ party_id: number }>(
        `SELECT dp.party_id
         FROM dossier_parties dp
         JOIN parties p ON p.id = dp.party_id
         WHERE dp.dossier_id = ? AND dp.role = 'promoter' AND p.party_type = 'legal'
         ORDER BY dp.rowid ASC LIMIT 1`,
        [params.dossierId]
      );
      if (linked) promoterPartyId = linked.party_id;
    }

    if (promoterPartyId !== null) {
      const party = this.db.get<{ party_type: string }>(`SELECT party_type FROM parties WHERE id = ?`, [promoterPartyId]);
      if (!party || party.party_type !== 'legal') {
        throw new DomainComplianceError(
          'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY',
          'SDC',
          params.dossierId ?? null,
          { promoterPartyId },
          'المرقي العقاري يجب أن يكون شخصاً معنوياً مسجلاً (شركة).'
        );
      }
    }

    return { promoterPartyId, promoterProjectId };
  }

  public recordIncomingInstrument(params: {
    accountCode: AccountCode;
    kind: InstrumentKind;
    dossierId?: number | null;
    partyId: number;
    beneficiaryPartyId?: number | null;
    promoterPartyId?: number | null;
    promoterProjectId?: number | null;
    sdcDepositKind?: SdcDepositKind | string;
    opnIntakeTarget?: OpnIntakeTarget;
    opnReceiptRef?: string | null;
    instrumentNumber: string;
    externalRef?: string | null;
    drawerBank?: string | null;
    drawerName: string;
    payeeName: string;
    originZone?: OriginZone;
    amountCentimes: Centimes;
    issueDate: string;
    isMixedDepositAndFee?: boolean;
    isForeignCurrency?: boolean;
    isEndorsedToThirdParty?: boolean;
    markInHandImmediately?: boolean;
    overrideReason?: string | null;
    contractSignedAt?: string | null;
    taxRequestFiledAt?: string | null;
    taxRequestReceiptRef?: string | null;
    exemptionBasis?: SdcExemptionBasis | null;
    exemptionDocRef?: string | null;
    exemptionDocDate?: string | null;
    companyRcRef?: string | null;
    companyRcDate?: string | null;
    subscribedAt?: string | null;
    operatorName: string;
  }): { instrumentId: number; sdcDepositId: number | null; warnings: IncomingWarning[] } {
    const tariff = this.getTariffVersion();
    const dossier = params.dossierId
      ? this.db.get<{ dossier_type: DossierType; signed_at: string | null }>(
          `SELECT dossier_type, signed_at FROM dossiers WHERE id = ?`,
          [params.dossierId]
        )
      : undefined;

    const effectiveDepositKind =
      params.sdcDepositKind ?? (dossier?.dossier_type === 'vente_ancien' ? 'price_fifth' : 'contract_deposit');
    let recordedWarnings: IncomingWarning[] = [];

    const result = runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: params.accountCode, dossierId: params.dossierId ?? null, action: 'RECORD_INCOMING_INSTRUMENT' },
      () => {
        if (!params.instrumentNumber.trim() || !params.drawerName.trim() || !params.payeeName.trim() || !isCalendarDate(params.issueDate)) {
          throw new DomainComplianceError('ERR_INCOMING_INSTRUMENT_INCOMPLETE', params.accountCode, params.dossierId ?? null, {}, 'رقم وسيلة الدفع والدافع والمستفيد وتاريخ الإصدار الصحيح إلزامية.');
        }
        if (isDirectStatementKind(params.kind) && !params.externalRef?.trim()) {
          throw new DomainComplianceError(
            'ERR_DIRECT_INSTRUMENT_REQUIRES_EXTERNAL_REF',
            params.accountCode,
            params.dossierId ?? null,
            { kind: params.kind },
            'التحويل البنكي والدفع الإلكتروني يتطلبان المرجع البنكي أو رقم التفويض (Réf. externe).'
          );
        }
        assertDualAccountsAndBooksReady(
          this.getTreasuryAccounts(),
          this.getChequeBooks().map((b) => b.accountCode)
        );
        if (params.accountCode === 'SDC') {
          assertSdcDepositKindAllowedInV1(effectiveDepositKind);
          if (params.promoterPartyId != null || params.promoterProjectId != null) {
            if (dossier?.dossier_type === 'vente_ancien' || effectiveDepositKind === 'price_fifth') {
              throw new DomainComplianceError(
                'ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN',
                'SDC',
                params.dossierId ?? null,
                { dossierType: dossier?.dossier_type ?? null, effectiveDepositKind },
                'ممنوع ربط وديعة البيع العادي (خُمس الثمن) بالمرقي العقاري.'
              );
            }
            this.resolvePromoterAttribution({
              dossierId: params.dossierId,
              depositKind: effectiveDepositKind,
              promoterPartyId: params.promoterPartyId,
              promoterProjectId: params.promoterProjectId,
            });
          }
        }
        const validation = validateIncomingInstrument({
          accountCode: params.accountCode,
          kind: params.kind,
          dossierId: params.dossierId ?? null,
          dossierType: dossier?.dossier_type ?? null,
          sdcDepositKind: params.accountCode === 'SDC' ? effectiveDepositKind : null,
          amountCentimes: params.amountCentimes,
          isMixedDepositAndFee: params.isMixedDepositAndFee,
          isForeignCurrency: params.isForeignCurrency,
          isEndorsedToThirdParty: params.isEndorsedToThirdParty,
          cashCeilingCentimes: tariff.cashCeilingCentimes,
          overrideReason: params.overrideReason,
        });
        recordedWarnings = validation.warnings;
      },
      () => {
        const internalRef = `${params.accountCode}-IN-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        const directStatement = isDirectStatementKind(params.kind);
        const initialStatus: InstrumentStatus = directStatement
          ? 'recorded'
          : params.markInHandImmediately
          ? 'in_hand'
          : 'recorded';
        const res = this.db.run(
          `INSERT INTO instruments (
            internal_ref, account_code, direction, kind, dossier_id, party_id,
            instrument_number, external_ref, drawer_bank, drawer_name, payee_name, origin_zone,
            amount_centimes, issue_date, receipt_date, status, operator_name
          ) VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            internalRef,
            params.accountCode,
            params.kind,
            params.dossierId ?? null,
            params.partyId,
            params.instrumentNumber.trim(),
            params.externalRef?.trim() || null,
            params.drawerBank?.trim() || null,
            params.drawerName.trim(),
            params.payeeName.trim(),
            params.originZone ?? 'DZ',
            params.amountCentimes,
            params.issueDate,
            !directStatement && params.markInHandImmediately ? params.issueDate : null,
            initialStatus,
            params.operatorName,
          ]
        );
        const instrumentId = res.lastInsertRowid;
        const initialActionNote =
          params.accountCode === 'OPN'
            ? formatOpnIntakeNote(params.opnIntakeTarget ?? 'OPN_TAX_PROVISIONS', params.opnReceiptRef)
            : directStatement
            ? 'تبليغ تحويل / دفع إلكتروني وارد في انتظار سطر الكشف'
            : 'تسجيل وسيلة دفع واردة';
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, ?, ?, ?)`,
          [instrumentId, initialStatus, initialActionNote, params.operatorName]
        );

        if (recordedWarnings.length > 0 && params.overrideReason?.trim()) {
          for (const warn of recordedWarnings) {
            this.db.run(
              `INSERT INTO compliance_attempts (event_type, rule_code, account_code, dossier_id, details_json, operator_name)
               VALUES ('RULE_WARNING_OVERRIDDEN', ?, ?, ?, ?, ?)`,
              [
                warn.ruleCode,
                params.accountCode,
                params.dossierId ?? null,
                JSON.stringify({
                  instrumentId,
                  amountCentimes: params.amountCentimes,
                  overrideReason: params.overrideReason.trim(),
                  message: warn.messageAr,
                }),
                params.operatorName,
              ]
            );
          }
        }

        let sdcDepositId: number | null = null;
        if (params.accountCode === 'SDC') {
          const unmet = params.dossierId
            ? this.db.get<{ cnt: number }>(
                `SELECT COUNT(*) AS cnt FROM dossier_release_conditions WHERE dossier_id = ? AND is_met = 0`,
                [params.dossierId]
              )?.cnt ?? 0
            : 0;
          const depositKindTyped = effectiveDepositKind as SdcDepositKind;
          const promoterAttrs =
            dossier?.dossier_type === 'vente_ancien' || depositKindTyped === 'price_fifth'
              ? { promoterPartyId: null, promoterProjectId: null }
              : this.resolvePromoterAttribution({
                  dossierId: params.dossierId,
                  depositKind: depositKindTyped,
                  promoterPartyId: params.promoterPartyId,
                  promoterProjectId: params.promoterProjectId,
                });
          const beneficiaryId =
            params.beneficiaryPartyId ??
            promoterAttrs.promoterPartyId ??
            this.resolveDefaultBeneficiaryPartyId(params.dossierId, depositKindTyped, params.partyId);
          const dbExemptionBasis =
            params.exemptionBasis && params.exemptionBasis !== 'NONE' ? params.exemptionBasis : null;
          const depRes = this.db.run(
            `INSERT INTO sdc_deposits (
               dossier_id, party_id, payer_party_id, beneficiary_party_id,
               promoter_party_id, promoter_project_id,
               deposit_kind, incoming_instrument_id, amount_centimes, status, release_condition_met,
               contract_signed_at, tax_request_filed_at, tax_request_receipt_ref,
               exemption_basis, exemption_doc_ref, exemption_doc_date,
               company_rc_ref, company_rc_date, subscribed_at, operator_name
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_clearance', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              params.dossierId ?? null,
              params.partyId,
              params.partyId,
              beneficiaryId,
              promoterAttrs.promoterPartyId,
              promoterAttrs.promoterProjectId,
              depositKindTyped,
              instrumentId,
              params.amountCentimes,
              unmet === 0 ? 1 : 0,
              params.contractSignedAt ?? dossier?.signed_at ?? null,
              params.taxRequestFiledAt ?? null,
              params.taxRequestReceiptRef?.trim() || null,
              dbExemptionBasis,
              params.exemptionDocRef?.trim() || null,
              params.exemptionDocDate ?? null,
              params.companyRcRef?.trim() || null,
              params.companyRcDate ?? null,
              params.subscribedAt ?? null,
              params.operatorName,
            ]
          );
          sdcDepositId = depRes.lastInsertRowid;
        }
        return { instrumentId, sdcDepositId, warnings: recordedWarnings };
      }
    );

    return result;
  }

  public recordSdcTaxRequestFiling(params: {
    depositId: number;
    taxRequestFiledAt: string;
    taxRequestReceiptRef: string;
    contractSignedAt?: string | null;
    operatorName: string;
  }): void {
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [params.depositId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'RECORD_ART256_FILING' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, { depositId: params.depositId }, 'الوديعة غير موجودة.');
        if (!isCalendarDate(params.taxRequestFiledAt) || !params.taxRequestReceiptRef.trim()) {
          throw new DomainComplianceError('ERR_TAX_FILING_INCOMPLETE', 'SDC', null, {}, 'تاريخ إيداع طلب م.256 ورقم الوصل إلزاميان.');
        }
        if (params.contractSignedAt && !isCalendarDate(params.contractSignedAt)) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ إبرام العقد غير صالح.');
        }
      },
      () => {
        this.db.run(
          `UPDATE sdc_deposits
           SET tax_request_filed_at = ?, tax_request_receipt_ref = ?,
               contract_signed_at = COALESCE(?, contract_signed_at)
           WHERE id = ?`,
          [params.taxRequestFiledAt, params.taxRequestReceiptRef.trim(), params.contractSignedAt ?? null, params.depositId]
        );
      }
    );
  }

  public recordSdcExemption(params: {
    depositId: number;
    exemptionBasis: SdcExemptionBasis;
    exemptionDocRef: string;
    exemptionDocDate: string;
    operatorName: string;
  }): void {
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [params.depositId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'RECORD_ART257_EXEMPTION' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, { depositId: params.depositId }, 'الوديعة غير موجودة.');
        if (params.exemptionBasis === 'NONE' || !params.exemptionDocRef.trim() || !isCalendarDate(params.exemptionDocDate)) {
          throw new DomainComplianceError('ERR_SDC_EXEMPTION_DOC_INCOMPLETE', 'SDC', null, {}, 'أساس الإعفاء ومرجع الوثيقة وتاريخها الصحيح إلزامية (المادة 257).');
        }
      },
      () => {
        this.db.run(
          `UPDATE sdc_deposits SET exemption_basis = ?, exemption_doc_ref = ?, exemption_doc_date = ? WHERE id = ?`,
          [params.exemptionBasis, params.exemptionDocRef.trim(), params.exemptionDocDate, params.depositId]
        );
      }
    );
  }

  public recordSdcCompanyCapitalMilestone(params: {
    depositId: number;
    companyRcRef?: string | null;
    companyRcDate?: string | null;
    subscribedAt?: string | null;
    operatorName: string;
  }): void {
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [params.depositId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'RECORD_COMPANY_CAPITAL_MILESTONE' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, { depositId: params.depositId }, 'الوديعة غير موجودة.');
        if (dep.deposit_kind !== 'company_capital') {
          throw new DomainComplianceError('ERR_NOT_COMPANY_CAPITAL_DEPOSIT', 'SDC', null, {}, 'هذا الإجراء خاص بوديعة رأس مال شركة (ش.ذ.م.م).');
        }
        if (params.companyRcDate && !isCalendarDate(params.companyRcDate)) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ السجل التجاري غير صالح.');
        }
        if (params.subscribedAt && !isCalendarDate(params.subscribedAt)) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ الاكتتاب غير صالح.');
        }
      },
      () => {
        this.db.run(
          `UPDATE sdc_deposits
           SET company_rc_ref = COALESCE(?, company_rc_ref),
               company_rc_date = COALESCE(?, company_rc_date),
               subscribed_at = COALESCE(?, subscribed_at)
           WHERE id = ?`,
          [
            params.companyRcRef?.trim() || null,
            params.companyRcDate ?? null,
            params.subscribedAt ?? null,
            params.depositId,
          ]
        );
      }
    );
  }

  public createDepositSlipAndDeposit(params: {
    accountCode: AccountCode;
    slipNumber: string;
    depositedAt: string;
    instrumentIds: number[];
    opnIntakeTarget?: OpnIntakeTarget;
    operatorName: string;
  }): number {
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: params.accountCode, dossierId: null, action: 'DEPOSIT_SLIP' },
      () => {
        if (!params.slipNumber.trim() || !isCalendarDate(params.depositedAt)) {
          throw new DomainComplianceError('ERR_DEPOSIT_SLIP_INCOMPLETE', params.accountCode, null, {}, 'رقم قسيمة الإيداع وتاريخها الصحيح إلزاميان.');
        }
        if (params.instrumentIds.length === 0) {
          throw new DomainComplianceError('ERR_EMPTY_DEPOSIT_SLIP', params.accountCode, null, {}, 'يجب اختيار صك أو وصل نقدي واحد على الأقل لقسيمة الإيداع.');
        }
        if (new Set(params.instrumentIds).size !== params.instrumentIds.length) {
          throw new DomainComplianceError('ERR_DUPLICATE_INSTRUMENT_IN_SLIP', params.accountCode, null, {}, 'لا يمكن إدراج الأداة نفسها مرتين في قسيمة واحدة.');
        }
        for (const id of params.instrumentIds) {
          const inst = this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [id]);
          if (!inst) throw new DomainComplianceError('ERR_INSTRUMENT_NOT_FOUND', params.accountCode, null, { id }, 'الأداة غير موجودة.');
          if (inst.account_code !== params.accountCode) {
            throw new DomainComplianceError(
              'ERR_DEPOSIT_SLIP_WRONG_ACCOUNT',
              params.accountCode,
              null,
              { instrumentAccount: inst.account_code, slipAccount: params.accountCode },
              `ممنوع إيداع أداة ${inst.account_code} بقسيمة حساب ${params.accountCode}.`
            );
          }
          if (!isCalendarDate(String(inst.issue_date)) || params.depositedAt < String(inst.issue_date)) {
            throw new DomainComplianceError('ERR_DEPOSIT_BEFORE_ISSUE', params.accountCode, inst.dossier_id ? Number(inst.dossier_id) : null,
              { instrumentId: id }, 'تاريخ الإيداع لا يمكن أن يسبق تاريخ إصدار الأداة الصحيح.');
          }
          validateInstrumentTransition({
            accountCode: params.accountCode,
            direction: 'in',
            kind: inst.kind as InstrumentKind,
            fromStatus: inst.status as InstrumentStatus,
            toStatus: 'deposited',
            depositSlipId: 1,
            depositSlipAccountCode: params.accountCode,
          });
        }
      },
      () => {
        const slipRes = this.db.run(
          `INSERT INTO deposit_slips (slip_number, account_code, deposited_at, operator_name) VALUES (?, ?, ?, ?)`,
          [params.slipNumber.trim(), params.accountCode, params.depositedAt, params.operatorName]
        );
        const slipId = slipRes.lastInsertRowid;

        for (const id of params.instrumentIds) {
          const inst = this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [id])!;
          const initialEvent =
            params.accountCode === 'OPN'
              ? this.db.get<{ action_note: string | null }>(
                  `SELECT action_note FROM instrument_events WHERE instrument_id = ? ORDER BY id ASC LIMIT 1`,
                  [id]
                )
              : undefined;
          const parsedOpnMeta = parseOpnIntakeNote(initialEvent?.action_note);
          const opnCreditAccount = parsedOpnMeta.opnIntakeTarget ?? params.opnIntakeTarget ?? 'OPN_TAX_PROVISIONS';
          const receiptSuffix = parsedOpnMeta.opnReceiptRef ? ` · وصل ${parsedOpnMeta.opnReceiptRef}` : '';

          const entryId = this.insertJournalEntryRaw({
            accountCode: params.accountCode,
            entryDate: params.depositedAt,
            entryType: params.accountCode === 'SDC' ? 'SDC_INCOMING_RECORDED' : 'OPN_INCOMING_RECORDED',
            debitAccount: params.accountCode === 'SDC' ? 'SDC_CHEQUES_IN_COLLECTION' : 'OPN_CHEQUES_IN_COLLECTION',
            creditAccount: params.accountCode === 'SDC' ? 'SDC_CLIENT_DEPOSITS' : opnCreditAccount,
            amountCentimes: Number(inst.amount_centimes),
            dossierId: inst.dossier_id ? Number(inst.dossier_id) : null,
            instrumentId: id,
            documentRef: params.slipNumber.trim(),
            description: `إيداع قيد التحصيل (${params.accountCode}) — ${inst.instrument_number}${receiptSuffix}`,
            operatorName: params.operatorName,
          });

          this.db.run(
            `UPDATE instruments SET status = 'deposited', deposit_slip_id = ?, deposit_date = ?, posted_entry_id = ? WHERE id = ?`,
            [slipId, params.depositedAt, entryId, id]
          );
          this.db.run(
            `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, ?, 'deposited', ?, ?)`,
            [id, String(inst.status), `قسيمة إيداع ${params.slipNumber}`, params.operatorName]
          );
        }
        return slipId;
      }
    );
  }

  public updateInstrumentLifecycle(params: {
    instrumentId: number;
    toStatus: 'in_hand' | 'clearing' | 'rejected' | 'cancelled' | 'opposed' | 'deposited';
    reason?: string;
    actionDate?: string;
    operatorName: string;
  }): void {
    const inst = this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [params.instrumentId]);
    runGuardedMutation(
      this.db,
      {
        operatorName: params.operatorName,
        accountCode: (inst?.account_code as AccountCode) ?? null,
        dossierId: inst?.dossier_id ? Number(inst.dossier_id) : null,
        action: `INSTRUMENT_TO_${params.toStatus.toUpperCase()}`,
      },
      () => {
        if (!inst) throw new DomainComplianceError('ERR_INSTRUMENT_NOT_FOUND', null, null, {}, 'الأداة غير موجودة.');
        validateInstrumentTransition({
          accountCode: inst.account_code as AccountCode,
          direction: inst.direction as InstrumentDirection,
          kind: inst.kind as InstrumentKind,
          fromStatus: inst.status as InstrumentStatus,
          toStatus: params.toStatus,
          depositSlipId: inst.deposit_slip_id ? Number(inst.deposit_slip_id) : null,
          reason: params.reason ?? null,
        });
      },
      () => {
        const accountCode = inst!.account_code as AccountCode;
        const direction = inst!.direction as InstrumentDirection;
        const postedEntryId = inst!.posted_entry_id ? Number(inst!.posted_entry_id) : null;
        const reversalDate =
          params.actionDate && isCalendarDate(params.actionDate)
            ? params.actionDate
            : new Date().toISOString().slice(0, 10);

        if ((params.toStatus === 'rejected' || params.toStatus === 'cancelled') && postedEntryId) {
          const alreadyReversed = this.db.get<{ id: number }>(
            `SELECT id FROM journal_entries WHERE reverses_entry_id = ?`,
            [postedEntryId]
          );
          if (!alreadyReversed) {
            const orig = this.getJournalEntries(accountCode).find((e) => e.id === postedEntryId);
            if (orig) {
              const rev = buildReversalEntry(
                orig,
                accountCode,
                params.reason?.trim() || `تغيير حالة الأداة #${params.instrumentId} إلى ${params.toStatus}`,
                params.operatorName,
                reversalDate
              );
              this.insertJournalEntryRaw(rev);
            }
          }
        }

        this.db.run(
          `UPDATE instruments
           SET status = ?,
               rejection_reason = CASE WHEN ? = 'rejected' THEN ? ELSE rejection_reason END,
               cancellation_reason = CASE WHEN ? = 'cancelled' THEN ? ELSE cancellation_reason END
           WHERE id = ?`,
          [params.toStatus, params.toStatus, params.reason ?? null, params.toStatus, params.reason ?? null, params.instrumentId]
        );
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, ?, ?, ?, ?)`,
          [params.instrumentId, String(inst!.status), params.toStatus, params.reason ?? null, params.operatorName]
        );

        // If an outgoing SDC settlement instrument is cancelled or rejected, reopen disbursed deposit(s) so a replacement can be issued
        if (
          accountCode === 'SDC' &&
          direction === 'out' &&
          inst!.sdc_deposit_id &&
          (params.toStatus === 'cancelled' || params.toStatus === 'rejected')
        ) {
          const depositId = Number(inst!.sdc_deposit_id);
          const dep = this.db.get<{ status: string }>(`SELECT status FROM sdc_deposits WHERE id = ?`, [depositId]);
          if (dep?.status === 'disbursed') {
            const hasTaxDoc = this.db.get<{ id: number }>(`SELECT id FROM tax_clearance_docs WHERE deposit_id = ?`, [depositId]);
            this.db.run(`UPDATE sdc_deposits SET status = ? WHERE id = ?`, [
              hasTaxDoc ? 'tax_verified' : 'suspended',
              depositId,
            ]);
          }
        } else if (
          accountCode === 'SDC' &&
          direction === 'out' &&
          inst!.sdc_role === 'PROMOTER_PAYOUT' &&
          inst!.promoter_batch_id &&
          (params.toStatus === 'cancelled' || params.toStatus === 'rejected')
        ) {
          const batchId = Number(inst!.promoter_batch_id);
          const batchDeposits = this.db.all<{ deposit_id: number }>(
            `SELECT deposit_id FROM promoter_payout_batch_items WHERE batch_id = ?`,
            [batchId]
          );
          for (const bd of batchDeposits) {
            const dep = this.db.get<{ status: string }>(`SELECT status FROM sdc_deposits WHERE id = ?`, [bd.deposit_id]);
            if (dep?.status === 'disbursed') {
              this.db.run(`UPDATE sdc_deposits SET status = 'suspended' WHERE id = ?`, [bd.deposit_id]);
            }
          }
          this.db.run(
            `UPDATE promoter_payout_batches
             SET status = 'cancelled', cancelled_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ? AND status = 'issued'`,
            [batchId]
          );
        }
      }
    );
  }

  public importTreasuryStatement(params: {
    accountCode: AccountCode;
    periodMonth: string;
    openingBalanceCentimes: Centimes;
    closingBalanceCentimes: Centimes;
    sourceFilename: string;
    fileHash: string;
    rows: RawStatementRow[];
    operatorName: string;
  }): { statementId: number; importedCount: number } {
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: params.accountCode, dossierId: null, action: 'IMPORT_STATEMENT' },
      () => {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(params.periodMonth) || params.periodMonth.startsWith('0000-') ||
            !Number.isSafeInteger(params.openingBalanceCentimes) || !Number.isSafeInteger(params.closingBalanceCentimes) ||
            !params.sourceFilename.trim() || !params.fileHash.trim()) {
          throw new DomainComplianceError('ERR_INVALID_STATEMENT_METADATA', params.accountCode, null, {},
            'فترة الكشف وأرصدته الصحيحة واسم المصدر وبصمته مطلوبة.');
        }
        const existingRefs = new Set(
          this.db
            .all<{ bank_reference: string }>(`SELECT bank_reference FROM treasury_statement_lines WHERE account_code = ?`, [
              params.accountCode,
            ])
            .map((r) => r.bank_reference)
        );
        normalizeStatementRows(params.accountCode, params.rows, existingRefs);
      },
      () => {
        const existingRefs = new Set(
          this.db
            .all<{ bank_reference: string }>(`SELECT bank_reference FROM treasury_statement_lines WHERE account_code = ?`, [
              params.accountCode,
            ])
            .map((r) => r.bank_reference)
        );
        const lines = normalizeStatementRows(params.accountCode, params.rows, existingRefs);

        const stRes = this.db.run(
          `INSERT INTO treasury_statements (account_code, period_month, opening_balance_centimes, closing_balance_centimes, source_filename, file_hash, operator_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            params.accountCode,
            params.periodMonth,
            params.openingBalanceCentimes,
            params.closingBalanceCentimes,
            params.sourceFilename,
            params.fileHash,
            params.operatorName,
          ]
        );
        const statementId = stRes.lastInsertRowid;

        for (const l of lines) {
          const lineRes = this.db.run(
            `INSERT INTO treasury_statement_lines (statement_id, account_code, line_date, value_date, direction, amount_centimes, bank_reference, label)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [statementId, params.accountCode, l.lineDate, l.valueDate, l.direction, l.amountCentimes, l.bankReference, l.label]
          );
          if (params.accountCode === 'SDC' && l.direction === 'credit') {
            this.db.run(
              `INSERT INTO unallocated_sdc_items (statement_line_id, amount_centimes, status) VALUES (?, ?, 'open')`,
              [lineRes.lastInsertRowid, l.amountCentimes]
            );
          }
        }

        // Compute & store reconciliation snapshot
        this.recordReconciliationSnapshot(params.accountCode, statementId, params.closingBalanceCentimes, params.operatorName);

        return { statementId, importedCount: lines.length };
      }
    );
  }

  public matchStatementLineToInstrument(params: {
    statementLineId: number;
    instrumentId: number;
    opnIntakeTarget?: 'OPN_TAX_PROVISIONS' | 'OPN_ART6_ADVANCES' | 'OPN_FEES_EARNED';
    operatorName: string;
  }): number {
    const lineRow = this.db.get<Record<string, unknown>>(`SELECT * FROM treasury_statement_lines WHERE id = ?`, [params.statementLineId]);
    const instRow = this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [params.instrumentId]);

    return runGuardedMutation(
      this.db,
      {
        operatorName: params.operatorName,
        accountCode: (lineRow?.account_code as AccountCode) ?? null,
        dossierId: instRow?.dossier_id ? Number(instRow.dossier_id) : null,
        action: 'MATCH_STATEMENT_LINE',
      },
      () => {
        if (!lineRow) throw new DomainComplianceError('ERR_STATEMENT_LINE_NOT_FOUND', null, null, {}, 'سطر الكشف غير موجود.');
        if (!instRow) throw new DomainComplianceError('ERR_INSTRUMENT_NOT_FOUND', lineRow.account_code as AccountCode, null, {}, 'الصك غير موجود.');

        const line: StatementLineRecord = {
          id: Number(lineRow.id),
          statementId: Number(lineRow.statement_id),
          accountCode: lineRow.account_code as AccountCode,
          lineDate: String(lineRow.line_date),
          direction: lineRow.direction as 'credit' | 'debit',
          amountCentimes: Number(lineRow.amount_centimes),
          bankReference: String(lineRow.bank_reference),
          label: String(lineRow.label),
          matchedJournalEntryId: lineRow.matched_journal_entry_id ? Number(lineRow.matched_journal_entry_id) : null,
        };

        if (line.accountCode !== instRow.account_code) {
          throw new DomainComplianceError(
            'ERR_STATEMENT_MATCH_WRONG_ACCOUNT',
            line.accountCode,
            null,
            { lineAccount: line.accountCode, instAccount: instRow.account_code },
            `ممنوع مطابقة سطر كشف ${line.accountCode} مع صك على حساب ${instRow.account_code}.`
          );
        }
        if (line.amountCentimes !== Number(instRow.amount_centimes)) {
          throw new DomainComplianceError(
            'ERR_STATEMENT_MATCH_AMOUNT_MISMATCH',
            line.accountCode,
            null,
            { lineAmount: line.amountCentimes, instAmount: instRow.amount_centimes },
            'مبلغ سطر الكشف لا يطابق مبلغ الصك.'
          );
        }
        if (line.matchedJournalEntryId !== null) {
          throw new DomainComplianceError('ERR_STATEMENT_LINE_ALREADY_MATCHED', line.accountCode, null, { lineId: line.id }, 'السطر مطابق مسبقاً.');
        }
        if (instRow.status === 'cleared') {
          throw new DomainComplianceError('ERR_INSTRUMENT_ALREADY_CLEARED', line.accountCode, null,
            { instrumentId: params.instrumentId }, 'الصك مطابق ومحصّل مسبقاً ولا يمكن مطابقته مرة أخرى.');
        }
        const issueDate = String(instRow.issue_date);
        const depositDate = instRow.deposit_date == null ? null : String(instRow.deposit_date);
        const directStatement = isDirectStatementKind(instRow.kind as InstrumentKind);
        if (
          !isCalendarDate(line.lineDate) ||
          !isCalendarDate(issueDate) ||
          line.lineDate < issueDate ||
          (instRow.direction === 'in' && !directStatement && (!depositDate || !isCalendarDate(depositDate) || line.lineDate < depositDate))
        ) {
          throw new DomainComplianceError('ERR_STATEMENT_MATCH_INVALID_CHRONOLOGY', line.accountCode, null,
            { instrumentId: params.instrumentId, lineDate: line.lineDate, issueDate, depositDate },
            'تاريخ كشف الحساب لا يمكن أن يسبق إصدار الأداة أو إيداع الصك/النقد الوارد.');
        }
        const slip = instRow.deposit_slip_id
          ? this.db.get<{ account_code: AccountCode }>('SELECT account_code FROM deposit_slips WHERE id = ?', [instRow.deposit_slip_id])
          : undefined;
        validateInstrumentTransition({
          accountCode: line.accountCode,
          direction: instRow.direction as InstrumentDirection,
          kind: instRow.kind as InstrumentKind,
          fromStatus: instRow.status as InstrumentStatus,
          toStatus: 'cleared',
          depositSlipId: instRow.deposit_slip_id ? Number(instRow.deposit_slip_id) : null,
          depositSlipAccountCode: slip?.account_code ?? null,
          postedEntryId: directStatement ? 1 : instRow.posted_entry_id ? Number(instRow.posted_entry_id) : null,
          matchedStatementLineAccountCode: line.accountCode,
          clearanceDate: line.lineDate,
        });
        if (instRow.direction === 'in' && line.direction !== 'credit') {
          throw new DomainComplianceError('ERR_STATEMENT_DIRECTION_MISMATCH', line.accountCode, null, {}, 'الأداة الواردة تطابق سطراً دائناً فقط.');
        }
        if (instRow.direction === 'out' && line.direction !== 'debit') {
          throw new DomainComplianceError('ERR_STATEMENT_DIRECTION_MISMATCH', line.accountCode, null, {}, 'الأداة الصادرة تطابق سطراً مديناً فقط.');
        }
      },
      () => {
        const accountCode = lineRow!.account_code as AccountCode;
        const direction = instRow!.direction as InstrumentDirection;
        const instKind = instRow!.kind as InstrumentKind;
        const directStatement = isDirectStatementKind(instKind);
        const amountCentimes = Number(instRow!.amount_centimes);
        const lineDate = String(lineRow!.line_date);
        const bankRef = String(lineRow!.bank_reference);
        const dossierId = instRow!.dossier_id ? Number(instRow!.dossier_id) : null;

        let entryId: number;
        if (direction === 'in') {
          if (directStatement) {
            const initialEvent =
              accountCode === 'OPN'
                ? this.db.get<{ action_note: string | null }>(
                    `SELECT action_note FROM instrument_events WHERE instrument_id = ? ORDER BY id ASC LIMIT 1`,
                    [params.instrumentId]
                  )
                : undefined;
            const parsedOpnMeta = parseOpnIntakeNote(initialEvent?.action_note);
            const opnCreditAccount = parsedOpnMeta.opnIntakeTarget ?? params.opnIntakeTarget ?? 'OPN_TAX_PROVISIONS';
            const receiptSuffix = parsedOpnMeta.opnReceiptRef ? ` · وصل ${parsedOpnMeta.opnReceiptRef}` : '';

            // §10 Line 150: Direct transfer/electronic posts both entries dated on statement line date
            this.insertJournalEntryRaw({
              accountCode,
              entryDate: lineDate,
              entryType: accountCode === 'SDC' ? 'SDC_INCOMING_RECORDED' : 'OPN_INCOMING_RECORDED',
              debitAccount: accountCode === 'SDC' ? 'SDC_CHEQUES_IN_COLLECTION' : 'OPN_CHEQUES_IN_COLLECTION',
              creditAccount: accountCode === 'SDC' ? 'SDC_CLIENT_DEPOSITS' : opnCreditAccount,
              amountCentimes,
              dossierId,
              instrumentId: params.instrumentId,
              documentRef: bankRef,
              description: `إثبات تحويل/دفع إلكتروني مباشر (${accountCode}) — ${bankRef}${receiptSuffix}`,
              operatorName: params.operatorName,
            });
          }

          entryId = this.insertJournalEntryRaw({
            accountCode,
            entryDate: lineDate,
            entryType: accountCode === 'SDC' ? 'SDC_INCOMING_CLEARED' : 'OPN_INCOMING_CLEARED',
            debitAccount: accountCode === 'SDC' ? 'SDC_TREASURY' : 'OPN_TREASURY',
            creditAccount:
              accountCode === 'SDC'
                ? 'SDC_CHEQUES_IN_COLLECTION'
                : 'OPN_CHEQUES_IN_COLLECTION',
            amountCentimes,
            dossierId,
            instrumentId: params.instrumentId,
            documentRef: bankRef,
            description: `تحصيل فعلي (${accountCode}) — مرجع الكشف ${bankRef}`,
            operatorName: params.operatorName,
          });
        } else {
          const existingEntryId = instRow!.posted_entry_id ? Number(instRow!.posted_entry_id) : null;
          if (!existingEntryId) {
            throw new DomainComplianceError('ERR_OUTGOING_MISSING_POSTED_ENTRY', accountCode, dossierId, {}, 'الأداة الصادرة بلا قيد مرحّل.');
          }
          entryId = existingEntryId;
        }

        this.db.run(
          `UPDATE treasury_statement_lines SET matched_journal_entry_id = ?, matched_by_operator = ?, matched_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
          [entryId, params.operatorName, params.statementLineId]
        );

        this.db.run(
          `UPDATE instruments SET status = 'cleared', posted_entry_id = ?, clearance_date = ? WHERE id = ?`,
          [entryId, lineDate, params.instrumentId]
        );
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, ?, 'cleared', ?, ?)`,
          [params.instrumentId, String(instRow!.status), `مطابقة سطر كشف ${bankRef}`, params.operatorName]
        );

        if (accountCode === 'SDC' && direction === 'in') {
          this.db.run(
            `UPDATE sdc_deposits SET status = 'suspended', matched_statement_line_id = ? WHERE incoming_instrument_id = ?`,
            [params.statementLineId, params.instrumentId]
          );
          const dep = this.db.get<{ id: number }>(`SELECT id FROM sdc_deposits WHERE incoming_instrument_id = ?`, [params.instrumentId]);
          if (dep) {
            this.db.run(
              `UPDATE unallocated_sdc_items SET status = 'attributed', attributed_deposit_id = ?, attributed_by_operator = ?, attributed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE statement_line_id = ? AND status = 'open'`,
              [dep.id, params.operatorName, params.statementLineId]
            );
          }
        }

        if (accountCode === 'SDC' && direction === 'out' && instRow!.sdc_deposit_id) {
          const depositId = Number(instRow!.sdc_deposit_id);
          const dep = this.db.get<{ status: string }>(`SELECT status FROM sdc_deposits WHERE id = ?`, [depositId]);
          if (dep?.status === 'disbursed' && this.areSettlementChequesConfirmed(depositId)) {
            this.db.run(`UPDATE sdc_deposits SET status = 'settled' WHERE id = ?`, [depositId]);
          }
        } else if (
          accountCode === 'SDC' &&
          direction === 'out' &&
          instRow!.sdc_role === 'PROMOTER_PAYOUT' &&
          instRow!.promoter_batch_id
        ) {
          const batchId = Number(instRow!.promoter_batch_id);
          this.db.run(
            `UPDATE promoter_payout_batches
             SET status = 'paid', paid_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ? AND status = 'issued'`,
            [batchId]
          );
          const batchDeposits = this.db.all<{ deposit_id: number }>(
            `SELECT deposit_id FROM promoter_payout_batch_items WHERE batch_id = ?`,
            [batchId]
          );
          for (const bd of batchDeposits) {
            this.db.run(`UPDATE sdc_deposits SET status = 'settled' WHERE id = ? AND status = 'disbursed'`, [
              bd.deposit_id,
            ]);
          }
        }

        const st = this.db.get<{ id: number; closing_balance_centimes: number }>(
          `SELECT id, closing_balance_centimes FROM treasury_statements WHERE id = ?`,
          [Number(lineRow!.statement_id)]
        );
        if (st) {
          this.recordReconciliationSnapshot(accountCode, st.id, st.closing_balance_centimes, params.operatorName);
        }

        return entryId;
      }
    );
  }

  public recordTaxClearanceDoc(depositId: number, input: TaxClearanceDocInput, operatorName: string): number {
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [depositId]);
    return runGuardedMutation(
      this.db,
      { operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'RECORD_TAX_CLEARANCE_DOC' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, { depositId }, 'الوديعة غير موجودة.');
        if (dep.status !== 'suspended') {
          throw new DomainComplianceError('ERR_TAX_DOC_REQUIRES_CLEARED_SUSPENDED_DEPOSIT', 'SDC', null, { status: dep.status }, 'لا تُسجّل وثيقة الضرائب إلا لوديعة محصّلة ومعلّقة.');
        }
        validateTaxClearanceDoc(input);
      },
      () => {
        const res = this.db.run(
          `INSERT INTO tax_clearance_docs (deposit_id, tax_office_name, document_ref, issued_date, has_debt, verified_debt_centimes, operator_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [depositId, input.taxOfficeName.trim(), input.documentRef.trim(), input.issuedDate, input.hasDebt ? 1 : 0, input.verifiedDebtCentimes, operatorName]
        );
        return res.lastInsertRowid;
      }
    );
  }

  public executeSdcSettlement(params: {
    depositId: number;
    sdcChequeBookId?: number | null;
    paymentMethod?: 'cheque' | 'transfer';
    externalRef?: string | null;
    issueDate: string;
    operatorName: string;
  }): { settlementId: number; computation: SdcSettlementComputation; taxChequeId: number | null; refundChequeId: number | null } {
    const paymentMethod = params.paymentMethod ?? 'cheque';
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [params.depositId]);
    const taxDoc = this.db.get<Record<string, unknown>>(`SELECT * FROM tax_clearance_docs WHERE deposit_id = ?`, [params.depositId]);
    const incoming = dep
      ? this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [Number(dep.incoming_instrument_id)])
      : undefined;
    const beneficiaryParty = dep
      ? this.db.get<{ full_name: string }>(`SELECT full_name FROM parties WHERE id = ?`, [Number(dep.beneficiary_party_id ?? dep.party_id)])
      : undefined;
    const payerParty = dep
      ? this.db.get<{ full_name: string }>(`SELECT full_name FROM parties WHERE id = ?`, [Number(dep.payer_party_id ?? dep.party_id)])
      : undefined;
    const book =
      paymentMethod === 'cheque' && params.sdcChequeBookId
        ? this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId)
        : undefined;

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'EXECUTE_SDC_SETTLEMENT' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, {}, 'الوديعة غير موجودة.');
        if (!isCalendarDate(params.issueDate)) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ إصدار أداة الصرف غير صالح.');
        }
        if (paymentMethod === 'transfer') {
          if (!params.externalRef?.trim()) {
            throw new DomainComplianceError('ERR_TRANSFER_REQUIRES_EXTERNAL_REF', 'SDC', null, {}, 'التحويل الصادر من SDC يتطلب مرجع أمر التحويل.');
          }
        } else {
          if (!book) throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', 'SDC', null, {}, 'دفتر صكوك SDC غير موجود.');
          if (book.accountCode !== 'SDC') {
            throw new DomainComplianceError('ERR_CHEQUE_BOOK_WRONG_ACCOUNT', 'SDC', null, { bookAccount: book.accountCode }, 'ممنوع استعمال دفتر OPN لتسوية وديعة SDC.');
          }
        }

        const calc = computeSdcSettlement({
          depositId: params.depositId,
          depositKind: dep.deposit_kind as SdcDepositKind,
          depositStatus: dep.status as 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled',
          incomingCleared: incoming?.status === 'cleared',
          hasPostedEntry: Boolean(incoming?.posted_entry_id),
          releaseConditionMet: Number(dep.release_condition_met) === 1,
          depositAmountCentimes: Number(dep.amount_centimes),
          issueDate: params.issueDate,
          taxDoc: taxDoc
            ? {
                taxOfficeName: String(taxDoc.tax_office_name),
                documentRef: String(taxDoc.document_ref),
                issuedDate: String(taxDoc.issued_date),
                hasDebt: Number(taxDoc.has_debt) === 1,
                verifiedDebtCentimes: Number(taxDoc.verified_debt_centimes),
              }
            : null,
          taxRequestFiledAt: dep.tax_request_filed_at ? String(dep.tax_request_filed_at) : null,
          taxResponseAt: dep.tax_response_at ? String(dep.tax_response_at) : null,
          exemptionBasis: (dep.exemption_basis as SdcExemptionBasis | null) ?? null,
          exemptionDocRef: dep.exemption_doc_ref ? String(dep.exemption_doc_ref) : null,
          exemptionDocDate: dep.exemption_doc_date ? String(dep.exemption_doc_date) : null,
          companyRcRef: dep.company_rc_ref ? String(dep.company_rc_ref) : null,
          companyRcDate: dep.company_rc_date ? String(dep.company_rc_date) : null,
          subscribedAt: dep.subscribed_at ? String(dep.subscribed_at) : null,
        });

        const existingActiveTax = this.db.get<{ id: number }>(
          `SELECT id FROM instruments WHERE sdc_deposit_id = ? AND sdc_role = 'TAX_DEBT' AND status NOT IN ('cancelled', 'rejected') LIMIT 1`,
          [params.depositId]
        );
        const existingActiveRefund = this.db.get<{ id: number }>(
          `SELECT id FROM instruments WHERE sdc_deposit_id = ? AND sdc_role = 'CLIENT_REFUND' AND status NOT IN ('cancelled', 'rejected') LIMIT 1`,
          [params.depositId]
        );

        if (paymentMethod === 'cheque' && book) {
          let expectedNext = book.nextExpectedNumber;
          if (calc.issueTaxCheque && !existingActiveTax) {
            validateOutgoingChequeFromBook({ ...book, nextExpectedNumber: expectedNext }, 'SDC', expectedNext);
            expectedNext += 1;
          }
          if (calc.issueRefundCheque && !existingActiveRefund) {
            validateOutgoingChequeFromBook({ ...book, nextExpectedNumber: expectedNext }, 'SDC', expectedNext);
          }
        }
      },
      () => {
        const calc = computeSdcSettlement({
          depositId: params.depositId,
          depositKind: dep!.deposit_kind as SdcDepositKind,
          depositStatus: dep!.status as 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled',
          incomingCleared: incoming?.status === 'cleared',
          hasPostedEntry: Boolean(incoming?.posted_entry_id),
          releaseConditionMet: Number(dep!.release_condition_met) === 1,
          depositAmountCentimes: Number(dep!.amount_centimes),
          issueDate: params.issueDate,
          taxDoc: taxDoc
            ? {
                taxOfficeName: String(taxDoc.tax_office_name),
                documentRef: String(taxDoc.document_ref),
                issuedDate: String(taxDoc.issued_date),
                hasDebt: Number(taxDoc.has_debt) === 1,
                verifiedDebtCentimes: Number(taxDoc.verified_debt_centimes),
              }
            : null,
          taxRequestFiledAt: dep!.tax_request_filed_at ? String(dep!.tax_request_filed_at) : null,
          taxResponseAt: dep!.tax_response_at ? String(dep!.tax_response_at) : null,
          exemptionBasis: (dep!.exemption_basis as SdcExemptionBasis | null) ?? null,
          exemptionDocRef: dep!.exemption_doc_ref ? String(dep!.exemption_doc_ref) : null,
          exemptionDocDate: dep!.exemption_doc_date ? String(dep!.exemption_doc_date) : null,
          companyRcRef: dep!.company_rc_ref ? String(dep!.company_rc_ref) : null,
          companyRcDate: dep!.company_rc_date ? String(dep!.company_rc_date) : null,
          subscribedAt: dep!.subscribed_at ? String(dep!.subscribed_at) : null,
        });

        const existingActiveTax = this.db.get<{ id: number }>(
          `SELECT id FROM instruments WHERE sdc_deposit_id = ? AND sdc_role = 'TAX_DEBT' AND status NOT IN ('cancelled', 'rejected') LIMIT 1`,
          [params.depositId]
        );
        const existingActiveRefund = this.db.get<{ id: number }>(
          `SELECT id FROM instruments WHERE sdc_deposit_id = ? AND sdc_role = 'CLIENT_REFUND' AND status NOT IN ('cancelled', 'rejected') LIMIT 1`,
          [params.depositId]
        );

        let taxChequeId: number | null = existingActiveTax?.id ?? null;
        let refundChequeId: number | null = existingActiveRefund?.id ?? null;
        const dossierId = dep!.dossier_id ? Number(dep!.dossier_id) : null;
        const recipientPartyId =
          calc.recipientRole === 'payer'
            ? Number(dep!.payer_party_id ?? dep!.party_id)
            : Number(dep!.beneficiary_party_id ?? dep!.party_id);
        const recipientPartyName =
          calc.recipientRole === 'payer' ? payerParty!.full_name : beneficiaryParty!.full_name;
        const taxDocId = taxDoc ? Number(taxDoc.id) : null;
        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';
        const basisLabel =
          calc.settlementBasis === 'TAX_DOC'
            ? `وثيقة ${taxDoc!.document_ref}`
            : calc.settlementBasis === 'ART256_30D_TIMEOUT'
            ? 'انقضاء 30 يوماً (م.256)'
            : calc.settlementBasis === 'ART257_EXEMPTION'
            ? `إعفاء م.257 (${dep!.exemption_doc_ref})`
            : calc.settlementBasis === 'COMPANY_CAPITAL_RC'
            ? `قيد السجل التجاري ${dep!.company_rc_ref}`
            : calc.settlementBasis === 'COMPANY_CAPITAL_6M_REFUND'
            ? 'انقضاء 6 أشهر دون تأسيس (م.567 ق.ت)'
            : `صرف قسط ترقية عقارية (${dep!.exemption_doc_ref ?? 'م.256'})`;

        if (calc.issueTaxCheque && !existingActiveTax) {
          if (paymentMethod === 'transfer') {
            const trRef = `${params.externalRef!.trim()}-TAX`;
            const chqRes = this.db.run(
              `INSERT INTO instruments (
                internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
                sdc_deposit_id, tax_clearance_doc_id, book_id, cheque_number_int, instrument_number, external_ref,
                drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
              ) VALUES (?, 'SDC', 'out', 'transfer', 'TAX_DEBT', ?, ?, ?, ?, NULL, NULL, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
              [
                `SDC-TAX-TR-${params.depositId}-${Date.now()}`,
                dossierId,
                Number(dep!.payer_party_id ?? dep!.party_id),
                params.depositId,
                taxDocId,
                trRef,
                trRef,
                officeName,
                String(taxDoc!.tax_office_name),
                calc.taxDebtPaidCentimes,
                params.issueDate,
                params.operatorName,
              ]
            );
            taxChequeId = chqRes.lastInsertRowid;
            const entryId = this.insertJournalEntryRaw({
              accountCode: 'SDC',
              entryDate: params.issueDate,
              entryType: 'SDC_TAX_DEBT_PAID',
              debitAccount: 'SDC_CLIENT_DEPOSITS',
              creditAccount: 'SDC_TREASURY',
              amountCentimes: calc.taxDebtPaidCentimes,
              dossierId,
              instrumentId: taxChequeId,
              documentRef: `VIR-SDC-${trRef}`,
              description: `تحويل دين جبائي لأمر ${taxDoc!.tax_office_name}`,
              operatorName: params.operatorName,
            });
            this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, taxChequeId]);
            this.db.run(
              `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
              [taxChequeId, `تحويل صادر لقباضة الضرائب — ${basisLabel}`, params.operatorName]
            );
          } else {
            const curBook = this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId)!;
            const num = curBook.nextExpectedNumber;
            const chqRes = this.db.run(
              `INSERT INTO instruments (
                internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
                sdc_deposit_id, tax_clearance_doc_id, book_id, cheque_number_int, instrument_number,
                drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
              ) VALUES (?, 'SDC', 'out', 'personal_cheque', 'TAX_DEBT', ?, ?, ?, ?, ?, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
              [
                `SDC-TAX-${params.depositId}-${num}`,
                dossierId,
                Number(dep!.payer_party_id ?? dep!.party_id),
                params.depositId,
                taxDocId,
                params.sdcChequeBookId,
                num,
                String(num),
                officeName,
                String(taxDoc!.tax_office_name),
                calc.taxDebtPaidCentimes,
                params.issueDate,
                params.operatorName,
              ]
            );
            taxChequeId = chqRes.lastInsertRowid;
            const entryId = this.insertJournalEntryRaw({
              accountCode: 'SDC',
              entryDate: params.issueDate,
              entryType: 'SDC_TAX_DEBT_PAID',
              debitAccount: 'SDC_CLIENT_DEPOSITS',
              creditAccount: 'SDC_TREASURY',
              amountCentimes: calc.taxDebtPaidCentimes,
              dossierId,
              instrumentId: taxChequeId,
              documentRef: `CHQ-SDC-${num}`,
              description: `صك دين جبائي لأمر ${taxDoc!.tax_office_name}`,
              operatorName: params.operatorName,
            });
            this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, taxChequeId]);
            this.db.run(
              `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
              [taxChequeId, `تسوية دين قباضة الضرائب — ${basisLabel}`, params.operatorName]
            );
          }
        }

        if (calc.issueRefundCheque && !existingActiveRefund) {
          if (paymentMethod === 'transfer') {
            const trRef = calc.issueTaxCheque ? `${params.externalRef!.trim()}-REF` : params.externalRef!.trim();
            const chqRes = this.db.run(
              `INSERT INTO instruments (
                internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
                sdc_deposit_id, tax_clearance_doc_id, book_id, cheque_number_int, instrument_number, external_ref,
                drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
              ) VALUES (?, 'SDC', 'out', 'transfer', 'CLIENT_REFUND', ?, ?, ?, ?, NULL, NULL, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
              [
                `SDC-REF-TR-${params.depositId}-${Date.now()}`,
                dossierId,
                recipientPartyId,
                params.depositId,
                taxDocId,
                trRef,
                trRef,
                officeName,
                recipientPartyName,
                calc.clientRefundCentimes,
                params.issueDate,
                params.operatorName,
              ]
            );
            refundChequeId = chqRes.lastInsertRowid;
            const entryId = this.insertJournalEntryRaw({
              accountCode: 'SDC',
              entryDate: params.issueDate,
              entryType: 'SDC_DEPOSIT_REFUND',
              debitAccount: 'SDC_CLIENT_DEPOSITS',
              creditAccount: 'SDC_TREASURY',
              amountCentimes: calc.clientRefundCentimes,
              dossierId,
              instrumentId: refundChequeId,
              documentRef: `VIR-SDC-${trRef}`,
              description: `تحويل صرف الوديعة لأمر ${recipientPartyName} (${basisLabel})`,
              operatorName: params.operatorName,
            });
            this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, refundChequeId]);
            this.db.run(
              `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
              [refundChequeId, `تحويل صرف مستحق الوديعة — ${basisLabel}`, params.operatorName]
            );
          } else {
            const curBook = this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId)!;
            const num = curBook.nextExpectedNumber;
            const chqRes = this.db.run(
              `INSERT INTO instruments (
                internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
                sdc_deposit_id, tax_clearance_doc_id, book_id, cheque_number_int, instrument_number,
                drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
              ) VALUES (?, 'SDC', 'out', 'personal_cheque', 'CLIENT_REFUND', ?, ?, ?, ?, ?, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
              [
                `SDC-REF-${params.depositId}-${num}`,
                dossierId,
                recipientPartyId,
                params.depositId,
                taxDocId,
                params.sdcChequeBookId,
                num,
                String(num),
                officeName,
                recipientPartyName,
                calc.clientRefundCentimes,
                params.issueDate,
                params.operatorName,
              ]
            );
            refundChequeId = chqRes.lastInsertRowid;
            const entryId = this.insertJournalEntryRaw({
              accountCode: 'SDC',
              entryDate: params.issueDate,
              entryType: 'SDC_DEPOSIT_REFUND',
              debitAccount: 'SDC_CLIENT_DEPOSITS',
              creditAccount: 'SDC_TREASURY',
              amountCentimes: calc.clientRefundCentimes,
              dossierId,
              instrumentId: refundChequeId,
              documentRef: `CHQ-SDC-${num}`,
              description: `صك صرف مستحق الوديعة لأمر ${recipientPartyName} (${basisLabel})`,
              operatorName: params.operatorName,
            });
            this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, refundChequeId]);
            this.db.run(
              `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
              [refundChequeId, `صرف مستحق الوديعة — ${basisLabel}`, params.operatorName]
            );
          }
        }

        // Reuse existing settlement row when replacing only a cancelled instrument, else insert a fresh settlement record
        const existingSettlement = this.db.get<{ id: number }>(
          `SELECT id FROM sdc_settlements WHERE deposit_id = ? ORDER BY id DESC LIMIT 1`,
          [params.depositId]
        );
        const alreadyLinked =
          existingSettlement &&
          ((taxChequeId &&
            this.db.get<{ id: number }>(`SELECT id FROM sdc_settlements WHERE tax_cheque_id = ?`, [taxChequeId])) ||
            (refundChequeId &&
              this.db.get<{ id: number }>(`SELECT id FROM sdc_settlements WHERE refund_cheque_id = ?`, [refundChequeId])));

        if (existingSettlement && alreadyLinked) {
          this.db.run(`UPDATE sdc_deposits SET status = 'disbursed' WHERE id = ?`, [params.depositId]);
          return { settlementId: existingSettlement.id, computation: calc, taxChequeId, refundChequeId };
        }

        const setRes = this.db.run(
          `INSERT INTO sdc_settlements (
            deposit_id, tax_clearance_doc_id, settlement_basis, deposit_amount_centimes, verified_debt_centimes,
            tax_debt_paid_centimes, client_refund_centimes, unpaid_client_debt_centimes,
            tax_cheque_id, refund_cheque_id, operator_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            params.depositId,
            taxDocId,
            calc.settlementBasis,
            calc.depositAmountCentimes,
            calc.verifiedDebtCentimes,
            calc.taxDebtPaidCentimes,
            calc.clientRefundCentimes,
            calc.unpaidClientDebtCentimes,
            taxChequeId,
            refundChequeId,
            params.operatorName,
          ]
        );

        return { settlementId: setRes.lastInsertRowid, computation: calc, taxChequeId, refundChequeId };
      }
    );
  }

  public issueOpnOutgoingCheque(params: {
    opnChequeBookId?: number | null;
    paymentMethod?: 'cheque' | 'transfer';
    externalRef?: string | null;
    opnRole: OpnOutgoingRole;
    dossierId?: number | null;
    partyId?: number | null;
    payeeName: string;
    amountCentimes: Centimes;
    issueDate: string;
    supportingDocRef: string;
    expenseCategory?: 'rent' | 'salary' | 'cnas' | 'g50_tva' | 'insurance' | 'supplies' | 'disbursement' | 'opn_provision_refund';
    operatorName: string;
  }): number {
    const paymentMethod = params.paymentMethod ?? 'cheque';
    const book =
      paymentMethod === 'cheque' && params.opnChequeBookId
        ? this.getChequeBooks().find((b) => b.id === params.opnChequeBookId)
        : undefined;
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'OPN', dossierId: params.dossierId ?? null, action: `ISSUE_OPN_${params.opnRole}` },
      () => {
        if (!isCalendarDate(params.issueDate) || !params.payeeName.trim() || !params.supportingDocRef.trim()) {
          throw new DomainComplianceError('ERR_OPN_OUTGOING_INCOMPLETE', 'OPN', params.dossierId ?? null, {}, 'اسم المستفيد والمرجع والتاريخ الصحيح إلزامية.');
        }
        if (paymentMethod === 'transfer') {
          if (!params.externalRef?.trim()) {
            throw new DomainComplianceError('ERR_TRANSFER_REQUIRES_EXTERNAL_REF', 'OPN', params.dossierId ?? null, {}, 'التحويل الصادر من OPN يتطلب مرجع العملية.');
          }
        } else {
          if (!book) throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', 'OPN', null, {}, 'دفتر صكوك OPN غير موجود.');
          validateOutgoingChequeFromBook(book, 'OPN', book.nextExpectedNumber);
        }
        if (params.opnRole === 'OPN_PROVISION_REFUND' && !params.dossierId) {
          throw new DomainComplianceError('ERR_OPN_REFUND_REQUIRES_DOSSIER', 'OPN', null, {}, 'استرداد OPN_PROVISION_REFUND يتطلب ربطه بالملف.');
        }
      },
      () => {
        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';
        let instrumentId: number;
        let docPrefix: string;

        if (paymentMethod === 'transfer') {
          const ext = params.externalRef!.trim();
          const chqRes = this.db.run(
            `INSERT INTO instruments (
              internal_ref, account_code, direction, kind, opn_role, dossier_id, party_id,
              book_id, cheque_number_int, instrument_number, external_ref, drawer_bank, drawer_name, payee_name,
              amount_centimes, issue_date, status, operator_name
            ) VALUES (?, 'OPN', 'out', 'transfer', ?, ?, ?, NULL, NULL, ?, ?, 'خزينة الولاية — OPN', ?, ?, ?, ?, 'clearing', ?)`,
            [
              `OPN-TR-OUT-${Date.now()}`,
              params.opnRole,
              params.dossierId ?? null,
              params.partyId ?? null,
              ext,
              ext,
              officeName,
              params.payeeName.trim(),
              params.amountCentimes,
              params.issueDate,
              params.operatorName,
            ]
          );
          instrumentId = chqRes.lastInsertRowid;
          docPrefix = `VIR-OPN-${ext}`;
        } else {
          const curBook = this.getChequeBooks().find((b) => b.id === params.opnChequeBookId)!;
          const num = curBook.nextExpectedNumber;
          const chqRes = this.db.run(
            `INSERT INTO instruments (
              internal_ref, account_code, direction, kind, opn_role, dossier_id, party_id,
              book_id, cheque_number_int, instrument_number, drawer_bank, drawer_name, payee_name,
              amount_centimes, issue_date, status, operator_name
            ) VALUES (?, 'OPN', 'out', 'personal_cheque', ?, ?, ?, ?, ?, ?, 'خزينة الولاية — OPN', ?, ?, ?, ?, 'clearing', ?)`,
            [
              `OPN-OUT-${num}-${Date.now()}`,
              params.opnRole,
              params.dossierId ?? null,
              params.partyId ?? null,
              params.opnChequeBookId,
              num,
              String(num),
              officeName,
              params.payeeName.trim(),
              params.amountCentimes,
              params.issueDate,
              params.operatorName,
            ]
          );
          instrumentId = chqRes.lastInsertRowid;
          docPrefix = `CHQ-OPN-${num}`;
        }

        const entryType =
          params.opnRole === 'OPN_PROVISION_REFUND'
            ? 'OPN_PROVISION_REFUND'
            : params.opnRole === 'OFFICE_EXPENSE'
            ? 'OPN_EXPENSE_PAID'
            : 'OPN_TAX_PAID';
        const debitAccount =
          params.opnRole === 'OPN_PROVISION_REFUND' || params.opnRole === 'REGISTRATION_TAX' || params.opnRole === 'PUBLICITY_FEE'
            ? 'OPN_TAX_PROVISIONS'
            : 'OPN_OFFICE_EXPENSES';

        const entryId = this.insertJournalEntryRaw({
          accountCode: 'OPN',
          entryDate: params.issueDate,
          entryType,
          debitAccount,
          creditAccount: 'OPN_TREASURY',
          amountCentimes: params.amountCentimes,
          dossierId: params.dossierId ?? null,
          instrumentId,
          documentRef: `${docPrefix} | ${params.supportingDocRef.trim()}`,
          description: `${params.opnRole} — ${params.payeeName}`,
          operatorName: params.operatorName,
        });

        this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, instrumentId]);
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
          [instrumentId, `${params.opnRole} (${docPrefix}) — ${params.supportingDocRef}`, params.operatorName]
        );

        if (params.opnRole === 'OFFICE_EXPENSE' || params.opnRole === 'OPN_PROVISION_REFUND') {
          this.db.run(
            `INSERT INTO opn_expenses (expense_category, payee_name, amount_centimes, supporting_doc_ref, opn_instrument_id, dossier_id, operator_name)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              params.opnRole === 'OPN_PROVISION_REFUND' ? 'opn_provision_refund' : params.expenseCategory ?? 'supplies',
              params.payeeName.trim(),
              params.amountCentimes,
              params.supportingDocRef,
              instrumentId,
              params.dossierId ?? null,
              params.operatorName,
            ]
          );
        }

        return instrumentId;
      }
    );
  }

  public createOpnReceipt(params: {
    receiptNumber: string;
    requestedStatus: ReceiptStatus;
    dossierId?: number | null;
    payerPartyId: number;
    actType: string;
    taxProfile: TaxProfile;
    prixDeclareCentimes: Centimes;
    valeurRetenueCentimes?: Centimes | null;
    fixedActId?: number | null;
    clientDisbursementsCentimes: Centimes;
    paidByCash: boolean;
    isArt6Advance: boolean;
    operatorName: string;
  }): { receiptId: number; receipt: ItemizedReceiptModel; quote: DossierQuoteResult } {
    const tariff = this.getTariffVersion();
    const office = this.getOfficeConfig();
    const assujettiTva = office?.assujettiTva ?? true;

    let built!: ItemizedReceiptModel;
    let quote!: DossierQuoteResult;

    const receiptId = runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'OPN', dossierId: params.dossierId ?? null, action: 'CREATE_OPN_RECEIPT' },
      () => {
        quote = calculateDossierQuote({
          tariff,
          officeAssujettiTva: assujettiTva,
          actType: params.actType,
          taxProfile: params.taxProfile,
          prixDeclareCentimes: params.prixDeclareCentimes,
          valeurRetenueCentimes: params.valeurRetenueCentimes,
          fixedActId: params.fixedActId,
          clientDisbursementsCentimes: params.clientDisbursementsCentimes,
          paidByCash: params.paidByCash,
        });
        built = buildItemizedReceipt({
          receiptNumber: params.receiptNumber,
          requestedStatus: params.requestedStatus,
          quote,
          tariffVersionCode: tariff.versionCode,
          actType: params.actType,
          officeAssujettiTva: assujettiTva,
          paidByCash: params.paidByCash,
          isArt6Advance: params.isArt6Advance,
          printCount: 0,
        });
      },
      () => {
        const res = this.db.run(
          `INSERT INTO opn_receipts (
            receipt_number, receipt_status, dossier_id, payer_party_id, tariff_version_id,
            uses_tva, uses_cash, used_fee_bracket_act_type, used_fixed_act_id,
            treasury_taxes_centimes, client_disbursements_centimes, fees_ht_centimes, tva_centimes,
            is_art6_advance, calculation_snapshot_json, print_count, operator_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [
            built.receiptNumber,
            built.receiptStatus,
            params.dossierId ?? null,
            params.payerPartyId,
            tariff.id,
            built.usesTva ? 1 : 0,
            built.usesCash ? 1 : 0,
            built.usedFeeBracketActType,
            built.usedFixedActId,
            quote.treasuryTaxesTotalCentimes,
            quote.clientDisbursementsCentimes,
            quote.feesHtCentimes,
            quote.tvaCentimes,
            params.isArt6Advance ? 1 : 0,
            JSON.stringify(built),
            params.operatorName,
          ]
        );
        const id = res.lastInsertRowid;
        for (const ruleId of built.usedTaxRuleIds) {
          this.db.run(`INSERT INTO opn_receipt_tax_rules (receipt_id, tax_rule_id) VALUES (?, ?)`, [id, ruleId]);
        }
        return id;
      }
    );

    return { receiptId, receipt: built, quote };
  }

  public promoteReceiptToFinal(receiptId: number, operatorName: string): void {
    runGuardedMutation(
      this.db,
      { operatorName, accountCode: 'OPN', dossierId: null, action: 'PROMOTE_RECEIPT_FINAL' },
      () => {},
      () => {
        this.db.run(`UPDATE opn_receipts SET receipt_status = 'final' WHERE id = ?`, [receiptId]);
      }
    );
  }

  public incrementReceiptPrintCount(receiptId: number): number {
    this.db.run(`UPDATE opn_receipts SET print_count = print_count + 1 WHERE id = ?`, [receiptId]);
    const row = this.db.get<{ print_count: number }>(`SELECT print_count FROM opn_receipts WHERE id = ?`, [receiptId]);
    return row?.print_count ?? 1;
  }

  public invokeStub(featureKey: DisabledFeatureKey, operatorName = 'الموثق'): never {
    return runGuardedMutation(
      this.db,
      { operatorName, accountCode: featureKey === 'FEE_BRIDGE' ? 'SDC' : null, dossierId: null, action: `INVOKE_STUB_${featureKey}` },
      () => {
        invokeDisabledStub(featureKey);
      },
      () => {
        throw new Error('Unreachable');
      }
    );
  }

  public computeCurrentReconciliation(accountCode: AccountCode, overrideStatementBalance?: Centimes): ReconciliationResult {
    const latestStatement = this.db.get<{ closing_balance_centimes: number }>(
      `SELECT closing_balance_centimes FROM treasury_statements WHERE account_code = ? ORDER BY id DESC LIMIT 1`,
      [accountCode]
    );
    const statementBalance = overrideStatementBalance ?? latestStatement?.closing_balance_centimes ?? 0;

    if (accountCode === 'SDC') {
      const suspended =
        this.db.get<{ s: number }>(`SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM sdc_deposits WHERE status = 'suspended'`)?.s ?? 0;
      const taxVerified =
        this.db.get<{ s: number }>(`SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM sdc_deposits WHERE status = 'tax_verified'`)?.s ?? 0;
      const unallocated =
        this.db.get<{ s: number }>(`SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM unallocated_sdc_items WHERE status = 'open'`)?.s ?? 0;
      const depNotCleared =
        this.db.get<{ s: number }>(
          `SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM instruments WHERE account_code = 'SDC' AND direction = 'in' AND status IN ('deposited', 'clearing')`
        )?.s ?? 0;
      const outUncashed =
        this.db.get<{ s: number }>(
          `SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM instruments WHERE account_code = 'SDC' AND direction = 'out' AND status IN ('recorded', 'in_hand', 'clearing')`
        )?.s ?? 0;
      return computeSdcReconciliation({
        statementBalanceCentimes: statementBalance,
        suspendedDepositsCentimes: suspended,
        taxVerifiedAwaitingRefundCentimes: taxVerified,
        unallocatedSdcCentimes: unallocated,
        depositedNotClearedIncomingCentimes: depNotCleared,
        uncashedOutgoingChequesCentimes: outUncashed,
      });
    }

    const opnLedgerCredits =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(CASE WHEN debit_account = 'OPN_TREASURY' THEN amount_centimes WHEN credit_account = 'OPN_TREASURY' THEN -amount_centimes ELSE 0 END), 0) AS s FROM journal_entries WHERE account_code = 'OPN'`
      )?.s ?? 0;
    const depNotCleared =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM instruments WHERE account_code = 'OPN' AND direction = 'in' AND status IN ('deposited', 'clearing')`
      )?.s ?? 0;
    const outUncashed =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(amount_centimes), 0) AS s FROM instruments WHERE account_code = 'OPN' AND direction = 'out' AND status IN ('recorded', 'in_hand', 'clearing')`
      )?.s ?? 0;

    return computeOpnReconciliation({
      statementBalanceCentimes: statementBalance,
      opnLedgerBalanceCentimes: opnLedgerCredits,
      depositedNotClearedIncomingCentimes: depNotCleared,
      uncashedOutgoingChequesCentimes: outUncashed,
    });
  }

  public attributeUnallocatedSdcItem(params: {
    unallocatedId: number;
    dossierId: number | null;
    partyId: number;
    beneficiaryPartyId?: number | null;
    promoterPartyId?: number | null;
    promoterProjectId?: number | null;
    depositKind: SdcDepositKind;
    contractSignedAt?: string | null;
    operatorName: string;
  }): number {
    const item = this.db.get<Record<string, unknown>>(`SELECT * FROM unallocated_sdc_items WHERE id = ?`, [params.unallocatedId]);
    const line = item
      ? this.db.get<Record<string, unknown>>(`SELECT * FROM treasury_statement_lines WHERE id = ?`, [Number(item.statement_line_id)])
      : undefined;
    const party = this.db.get<{ full_name: string }>(`SELECT full_name FROM parties WHERE id = ?`, [params.partyId]);
    const dossierRow = params.dossierId
      ? this.db.get<{ dossier_type: DossierType; signed_at: string | null }>(
          `SELECT dossier_type, signed_at FROM dossiers WHERE id = ?`,
          [params.dossierId]
        )
      : undefined;

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: params.dossierId, action: 'ATTRIBUTE_UNALLOCATED_SDC' },
      () => {
        assertSdcDepositKindAllowedInV1(params.depositKind);
        if (!item || !line) throw new DomainComplianceError('ERR_UNALLOCATED_NOT_FOUND', 'SDC', null, {}, 'البند غير المخصص غير موجود.');
        if (item.status !== 'open') throw new DomainComplianceError('ERR_UNALLOCATED_ALREADY_ATTRIBUTED', 'SDC', null, {}, 'البند مخصص مسبقاً.');
        if (!party) throw new DomainComplianceError('ERR_PARTY_NOT_FOUND', 'SDC', null, {}, 'الطرف غير موجود.');
        if (params.promoterPartyId != null || params.promoterProjectId != null) {
          if (dossierRow?.dossier_type === 'vente_ancien' || params.depositKind === 'price_fifth') {
            throw new DomainComplianceError(
              'ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN',
              'SDC',
              params.dossierId,
              {},
              'ممنوع ربط وديعة البيع العادي بالمرقي العقاري.'
            );
          }
          this.resolvePromoterAttribution({
            dossierId: params.dossierId,
            depositKind: params.depositKind,
            promoterPartyId: params.promoterPartyId,
            promoterProjectId: params.promoterProjectId,
          });
        }
      },
      () => {
        const lineId = Number(item!.statement_line_id);
        const amount = Number(item!.amount_centimes);
        const bankRef = String(line!.bank_reference);
        const lineDate = String(line!.line_date);
        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';

        // §9 & §10: Attribute direct transfer directly from statement line without synthetic deposit slip; post both entries dated lineDate
        const instRes = this.db.run(
          `INSERT INTO instruments (
            internal_ref, account_code, direction, kind, dossier_id, party_id,
            instrument_number, external_ref, drawer_name, payee_name, amount_centimes, issue_date,
            deposit_slip_id, deposit_date, status, operator_name
          ) VALUES (?, 'SDC', 'in', 'transfer', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'recorded', ?)`,
          [
            `SDC-ATTR-${lineId}-${Date.now()}`,
            params.dossierId,
            params.partyId,
            bankRef,
            bankRef,
            party!.full_name,
            officeName,
            amount,
            lineDate,
            params.operatorName,
          ]
        );
        const instrumentId = instRes.lastInsertRowid;

        this.insertJournalEntryRaw({
          accountCode: 'SDC',
          entryDate: lineDate,
          entryType: 'SDC_INCOMING_RECORDED',
          debitAccount: 'SDC_CHEQUES_IN_COLLECTION',
          creditAccount: 'SDC_CLIENT_DEPOSITS',
          amountCentimes: amount,
          dossierId: params.dossierId,
          instrumentId,
          documentRef: bankRef,
          description: `إثبات تحويل SDC غير منسوب (${bankRef})`,
          operatorName: params.operatorName,
        });

        const entryId = this.insertJournalEntryRaw({
          accountCode: 'SDC',
          entryDate: lineDate,
          entryType: 'SDC_INCOMING_CLEARED',
          debitAccount: 'SDC_TREASURY',
          creditAccount: 'SDC_CHEQUES_IN_COLLECTION',
          amountCentimes: amount,
          dossierId: params.dossierId,
          instrumentId,
          documentRef: bankRef,
          description: `رصد تحويل SDC مباشر من كشف الخزينة (${bankRef})`,
          operatorName: params.operatorName,
        });

        this.db.run(
          `UPDATE treasury_statement_lines SET matched_journal_entry_id = ?, matched_by_operator = ?, matched_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
          [entryId, params.operatorName, lineId]
        );
        this.db.run(
          `UPDATE instruments SET status = 'cleared', posted_entry_id = ?, clearance_date = ? WHERE id = ?`,
          [entryId, lineDate, instrumentId]
        );
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, 'recorded', 'cleared', ?, ?)`,
          [instrumentId, `نسبة تحويل مباشر من كشف SDC (${bankRef})`, params.operatorName]
        );

        const promoterAttrs =
          dossierRow?.dossier_type === 'vente_ancien' || params.depositKind === 'price_fifth'
            ? { promoterPartyId: null, promoterProjectId: null }
            : this.resolvePromoterAttribution({
                dossierId: params.dossierId,
                depositKind: params.depositKind,
                promoterPartyId: params.promoterPartyId,
                promoterProjectId: params.promoterProjectId,
              });
        const beneficiaryId =
          params.beneficiaryPartyId ??
          promoterAttrs.promoterPartyId ??
          this.resolveDefaultBeneficiaryPartyId(params.dossierId, params.depositKind, params.partyId);
        const unmet = params.dossierId
          ? this.db.get<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM dossier_release_conditions WHERE dossier_id = ? AND is_met = 0`,
              [params.dossierId]
            )?.cnt ?? 0
          : 0;

        const depRes = this.db.run(
          `INSERT INTO sdc_deposits (
             dossier_id, party_id, payer_party_id, beneficiary_party_id,
             promoter_party_id, promoter_project_id, deposit_kind,
             incoming_instrument_id, matched_statement_line_id, amount_centimes, status,
             release_condition_met, contract_signed_at, operator_name
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'suspended', ?, ?, ?)`,
          [
            params.dossierId,
            params.partyId,
            params.partyId,
            beneficiaryId,
            promoterAttrs.promoterPartyId,
            promoterAttrs.promoterProjectId,
            params.depositKind,
            instrumentId,
            lineId,
            amount,
            unmet === 0 ? 1 : 0,
            params.contractSignedAt ?? dossierRow?.signed_at ?? null,
            params.operatorName,
          ]
        );
        const depositId = depRes.lastInsertRowid;

        this.db.run(
          `UPDATE unallocated_sdc_items SET status = 'attributed', attributed_deposit_id = ?, attributed_by_operator = ?, attributed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
          [depositId, params.operatorName, params.unallocatedId]
        );

        return depositId;
      }
    );
  }

  private recordReconciliationSnapshot(
    accountCode: AccountCode,
    statementId: number,
    statementBalanceCentimes: Centimes,
    operatorName: string
  ): void {
    const calc = this.computeCurrentReconciliation(accountCode, statementBalanceCentimes);
    this.db.run(
      `INSERT INTO reconciliation_snapshots (account_code, statement_id, statement_balance_centimes, expected_balance_centimes, details_json, operator_name)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [accountCode, statementId, calc.statementBalanceCentimes, calc.expectedBalanceCentimes, JSON.stringify(calc), operatorName]
    );
    if (!calc.isBalanced) {
      this.db.run(
        `INSERT INTO compliance_attempts (event_type, rule_code, account_code, dossier_id, details_json, operator_name)
         VALUES ('RECONCILIATION_DISCREPANCY', ?, ?, NULL, ?, ?)`,
        [calc.isDeficit ? 'RECONCILIATION_DEFICIT' : 'RECONCILIATION_SURPLUS_UNEXPLAINED', accountCode, JSON.stringify(calc), operatorName]
      );
    }
  }

  public getTodayDashboard(todayIso: string): TodayDashboardData {
    const accounts = this.getTreasuryAccounts();
    const books = this.getChequeBooks();
    const officeReady = accounts.length === 2 && books.some((b) => b.accountCode === 'SDC') && books.some((b) => b.accountCode === 'OPN');

    const sdcReconciliation = this.computeCurrentReconciliation('SDC');
    const opnReconciliation = this.computeCurrentReconciliation('OPN');

    const instruments = this.db.all<Record<string, unknown>>(`SELECT * FROM instruments WHERE status NOT IN ('cleared', 'cancelled') ORDER BY id DESC`);
    const chequeDeadlines = instruments
      .filter((i) => i.kind === 'bank_cheque' || i.kind === 'personal_cheque')
      .map((i) => ({
        instrumentId: Number(i.id),
        internalRef: String(i.internal_ref),
        accountCode: i.account_code as AccountCode,
        instrumentNumber: String(i.instrument_number),
        drawerName: String(i.drawer_name),
        amountCentimes: Number(i.amount_centimes),
        status: i.status as InstrumentStatus,
        deadline: computeChequePresentationDeadline(
          String(i.issue_date),
          (i.origin_zone as OriginZone) ?? 'DZ',
          todayIso,
          i.status as InstrumentStatus,
          i.kind as InstrumentKind
        ),
      }))
      .filter((entry): entry is TodayDashboardData['chequeDeadlines'][number] => entry.deadline !== null);

    const stubGaps = books
      .map((b) => {
        const issued = this.db
          .all<{ cheque_number_int: number }>(`SELECT cheque_number_int FROM instruments WHERE book_id = ? AND cheque_number_int IS NOT NULL`, [b.id])
          .map((r) => r.cheque_number_int);
        return { bookId: b.id, accountCode: b.accountCode, bookLabel: b.bookLabel, missingNumbers: findStubGaps(b, issued) };
      })
      .filter((g) => g.missingNumbers.length > 0);

    const unallocatedSdcItems = this.db
      .all<Record<string, unknown>>(
        `SELECT u.id, u.statement_line_id, u.amount_centimes, l.bank_reference, l.line_date, l.label
         FROM unallocated_sdc_items u
         JOIN treasury_statement_lines l ON l.id = u.statement_line_id
         WHERE u.status = 'open'
         ORDER BY l.line_date DESC`
      )
      .map((r) => ({
        id: Number(r.id),
        statementLineId: Number(r.statement_line_id),
        amountCentimes: Number(r.amount_centimes),
        bankReference: String(r.bank_reference),
        lineDate: String(r.line_date),
        label: String(r.label),
      }));

    const tariff = this.getTariffVersion();
    const dossierAlerts: DossierDeadlineAlert[] = [];
    for (const d of this.getDossiers()) {
      dossierAlerts.push(
        ...evaluateDossierDeadlines({
          dossierId: d.id,
          dossierNumber: d.dossierNumber,
          status: d.status,
          signedAt: d.signedAt,
          registeredAt: d.registeredAt,
          publishedAt: d.publishedAt,
          todayIso,
          registrationDeadlineDays: tariff.registrationDeadlineDays,
          publicityAlertDays: tariff.publicityAlertDays,
        })
      );
    }

    for (const dep of this.getSdcDeposits()) {
      if (dep.dossierId && dep.dossierNumber) {
        dossierAlerts.push(
          ...evaluateArt256DepositMilestones({
            depositId: dep.id,
            dossierId: dep.dossierId,
            dossierNumber: dep.dossierNumber,
            depositKind: dep.depositKind,
            depositStatus: dep.status,
            contractSignedAt: dep.contractSignedAt,
            taxRequestFiledAt: dep.taxRequestFiledAt,
            taxResponseAt: dep.taxResponseAt,
            exemptionBasis: dep.exemptionBasis,
            todayIso,
          })
        );
      }
    }

    const fgcmpiAlerts = this.getPromoterProjects(undefined, todayIso)
      .filter((p) => p.fgcmpiAlert.status === 'expired' || p.fgcmpiAlert.status === 'expiring_soon')
      .map((p) => ({
        projectId: p.id,
        promoterPartyId: p.promoterPartyId,
        promoterName: p.promoterName,
        projectName: p.projectName,
        projectRef: p.projectRef,
        fgcmpiCertRef: p.fgcmpiCertRef,
        fgcmpiExpiresAt: p.fgcmpiExpiresAt,
        alert: p.fgcmpiAlert,
      }));

    const configTodoWarnings: string[] = [];
    if (tariff.tvaIsConfigTodo) configTodoWarnings.push('نسبة الرسم على القيمة المضافة (TVA 19%) تنتظر التأكيد من الجريدة الرسمية.');
    if (tariff.cashCeilingIsConfigTodo) configTodoWarnings.push('سقف الدفع النقدي (100,000 دج) استئناسي بتحذير ولا يجمّد الوصولات.');
    if (tariff.taxRules.some((r) => r.isConfigTodo)) configTodoWarnings.push('نسب رسوم التسجيل والإشهار تحمل علامة CONFIG_TODO (الوصولات تبقى مسودة فقط).');
    if (tariff.registrationDeadlineIsConfigTodo || tariff.publicityAlertIsConfigTodo || tariff.dormantDepositIsConfigTodo) {
      configTodoWarnings.push('بعض آجال التنبيه (التسجيل / الإشهار / الودائع النائمة) تحمل علامة CONFIG_TODO (تحذير فقط).');
    }

    const blockedCount =
      this.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM compliance_attempts WHERE event_type = 'RULE_VIOLATION_BLOCKED'`)?.cnt ?? 0;

    return {
      todayIso,
      officeReady,
      sdcReconciliation,
      opnReconciliation,
      chequeDeadlines,
      stubGaps,
      unallocatedSdcItems,
      dossierAlerts,
      fgcmpiAlerts,
      configTodoWarnings,
      recentBlockedAttemptsCount: blockedCount,
    };
  }

  public exportCtrfBundle(dossierId: number, suspicionReason: string, operatorName: string): string {
    const dossier = this.getDossiers().find((d) => d.id === dossierId);
    if (!dossier) throw new Error('Dossier not found');
    const parties = this.db.all<Record<string, unknown>>(
      `SELECT p.*, dp.role FROM parties p JOIN dossier_parties dp ON dp.party_id = p.id WHERE dp.dossier_id = ?`,
      [dossierId]
    );
    const instruments = this.db.all<Record<string, unknown>>(`SELECT * FROM instruments WHERE dossier_id = ?`, [dossierId]);

    const bundle = {
      exportedAt: new Date().toISOString(),
      manualDecisionBy: operatorName,
      ctrfGuidelinesRef: 'خطوط توجيهية للموثقين — خلية معالجة الاستعلام المالي (8 يوليو 2024) / القانون 05-01 المعدل',
      suspicionReason,
      dossier,
      parties,
      instruments,
      note: 'الإصدار الأول يجهّز الحزمة للتصدير اليدوي فقط ولا يرسلها آلياً للخلية.',
    };

    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO compliance_attempts (event_type, rule_code, account_code, dossier_id, details_json, operator_name)
         VALUES ('CTRF_EXPORT_DECISION', 'CTRF_MANUAL_BUNDLE', NULL, ?, ?, ?)`,
        [dossierId, JSON.stringify({ suspicionReason }), operatorName]
      );
    });

    return JSON.stringify(bundle, null, 2);
  }

  public getInstruments(accountCode?: AccountCode): Array<{
    id: number;
    internalRef: string;
    accountCode: AccountCode;
    direction: InstrumentDirection;
    kind: InstrumentKind;
    sdcRole: SdcOutgoingRole | null;
    opnRole: OpnOutgoingRole | null;
    dossierId: number | null;
    partyId: number | null;
    sdcDepositId: number | null;
    promoterBatchId: number | null;
    taxClearanceDocId: number | null;
    bookId: number | null;
    chequeNumberInt: number | null;
    instrumentNumber: string;
    externalRef: string | null;
    drawerBank: string | null;
    drawerName: string;
    payeeName: string;
    originZone: OriginZone;
    amountCentimes: Centimes;
    issueDate: string;
    depositSlipId: number | null;
    depositDate: string | null;
    clearanceDate: string | null;
    status: InstrumentStatus;
    amountLayer: AmountLayerBadge;
    rejectionReason: string | null;
    cancellationReason: string | null;
    postedEntryId: number | null;
    opnIntakeTarget: OpnIntakeTarget | null;
    opnReceiptRef: string | null;
    operatorName: string;
    createdAt: string;
  }> {
    const sql = accountCode
      ? `SELECT i.*, (SELECT e.action_note FROM instrument_events e WHERE e.instrument_id = i.id ORDER BY e.id ASC LIMIT 1) AS initial_note
         FROM instruments i WHERE i.account_code = ? ORDER BY i.id DESC`
      : `SELECT i.*, (SELECT e.action_note FROM instrument_events e WHERE e.instrument_id = i.id ORDER BY e.id ASC LIMIT 1) AS initial_note
         FROM instruments i ORDER BY i.id DESC`;
    const rows = accountCode
      ? this.db.all<Record<string, unknown>>(sql, [accountCode])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => {
      const parsedOpn =
        r.account_code === 'OPN' && r.direction === 'in'
          ? parseOpnIntakeNote(r.initial_note ? String(r.initial_note) : null)
          : { opnIntakeTarget: null, opnReceiptRef: null };
      const direction = r.direction as InstrumentDirection;
      const status = r.status as InstrumentStatus;
      return {
        id: Number(r.id),
        internalRef: String(r.internal_ref),
        accountCode: r.account_code as AccountCode,
        direction,
        kind: r.kind as InstrumentKind,
        sdcRole: r.sdc_role ? (r.sdc_role as SdcOutgoingRole) : null,
        opnRole: r.opn_role ? (r.opn_role as OpnOutgoingRole) : null,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        partyId: r.party_id ? Number(r.party_id) : null,
        sdcDepositId: r.sdc_deposit_id ? Number(r.sdc_deposit_id) : null,
        promoterBatchId: r.promoter_batch_id ? Number(r.promoter_batch_id) : null,
        taxClearanceDocId: r.tax_clearance_doc_id ? Number(r.tax_clearance_doc_id) : null,
        bookId: r.book_id ? Number(r.book_id) : null,
        chequeNumberInt: r.cheque_number_int ? Number(r.cheque_number_int) : null,
        instrumentNumber: String(r.instrument_number),
        externalRef: r.external_ref ? String(r.external_ref) : null,
        drawerBank: r.drawer_bank ? String(r.drawer_bank) : null,
        drawerName: String(r.drawer_name),
        payeeName: String(r.payee_name),
        originZone: (r.origin_zone as OriginZone) ?? 'DZ',
        amountCentimes: Number(r.amount_centimes),
        issueDate: String(r.issue_date),
        depositSlipId: r.deposit_slip_id ? Number(r.deposit_slip_id) : null,
        depositDate: r.deposit_date ? String(r.deposit_date) : null,
        clearanceDate: r.clearance_date ? String(r.clearance_date) : null,
        status,
        amountLayer: getInstrumentAmountLayerInfo(direction, status),
        rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
        cancellationReason: r.cancellation_reason ? String(r.cancellation_reason) : null,
        postedEntryId: r.posted_entry_id ? Number(r.posted_entry_id) : null,
        opnIntakeTarget: parsedOpn.opnIntakeTarget,
        opnReceiptRef: parsedOpn.opnReceiptRef,
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
      };
    });
  }

  public getInstrumentEvents(limit = 100): Array<{
    id: number;
    instrumentId: number;
    internalRef: string;
    accountCode: AccountCode;
    fromStatus: string | null;
    toStatus: string;
    actionNote: string | null;
    operatorName: string;
    createdAt: string;
  }> {
    return this.db
      .all<Record<string, unknown>>(
        `SELECT e.*, i.internal_ref, i.account_code
         FROM instrument_events e
         JOIN instruments i ON i.id = e.instrument_id
         ORDER BY e.id DESC
         LIMIT ?`,
        [limit]
      )
      .map((r) => ({
        id: Number(r.id),
        instrumentId: Number(r.instrument_id),
        internalRef: String(r.internal_ref),
        accountCode: r.account_code as AccountCode,
        fromStatus: r.from_status ? String(r.from_status) : null,
        toStatus: String(r.to_status),
        actionNote: r.action_note ? String(r.action_note) : null,
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
      }));
  }

  public getSdcDeposits(): Array<{
    id: number;
    dossierId: number | null;
    dossierNumber: string | null;
    partyId: number;
    partyName: string;
    payerPartyId: number;
    payerPartyName: string;
    beneficiaryPartyId: number;
    beneficiaryPartyName: string;
    promoterPartyId: number | null;
    promoterPartyName: string | null;
    promoterProjectId: number | null;
    projectName: string | null;
    projectRef: string | null;
    depositKind: SdcDepositKind;
    incomingInstrumentId: number;
    incomingStatus: InstrumentStatus;
    amountLayer: AmountLayerBadge;
    amountCentimes: Centimes;
    status: 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled';
    releaseConditionMet: boolean;
    contractSignedAt: string | null;
    taxRequestFiledAt: string | null;
    taxRequestReceiptRef: string | null;
    taxResponseAt: string | null;
    exemptionBasis: SdcExemptionBasis | null;
    exemptionDocRef: string | null;
    exemptionDocDate: string | null;
    companyRcRef: string | null;
    companyRcDate: string | null;
    subscribedAt: string | null;
    operatorName: string;
    createdAt: string;
    taxDoc: {
      id: number;
      taxOfficeName: string;
      documentRef: string;
      issuedDate: string;
      hasDebt: boolean;
      verifiedDebtCentimes: Centimes;
    } | null;
    settlement: {
      id: number;
      settlementBasis: SdcSettlementBasis;
      taxDebtPaidCentimes: Centimes;
      clientRefundCentimes: Centimes;
      unpaidClientDebtCentimes: Centimes;
      taxChequeId: number | null;
      refundChequeId: number | null;
      paymentConfirmed: boolean;
      settledAt: string;
    } | null;
  }> {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT d.*,
              p_payer.full_name AS payer_party_name,
              p_ben.full_name AS beneficiary_party_name,
              p_prom.full_name AS promoter_party_name,
              pp.project_name,
              pp.project_ref,
              dos.dossier_number,
              i.status AS incoming_status
       FROM sdc_deposits d
       JOIN parties p_payer ON p_payer.id = COALESCE(d.payer_party_id, d.party_id)
       JOIN parties p_ben ON p_ben.id = COALESCE(d.beneficiary_party_id, d.party_id)
       LEFT JOIN parties p_prom ON p_prom.id = d.promoter_party_id
       LEFT JOIN promoter_projects pp ON pp.id = d.promoter_project_id
       LEFT JOIN dossiers dos ON dos.id = d.dossier_id
       JOIN instruments i ON i.id = d.incoming_instrument_id
       ORDER BY d.id DESC`
    );
    return rows.map((r) => {
      const id = Number(r.id);
      const td = this.db.get<Record<string, unknown>>(`SELECT * FROM tax_clearance_docs WHERE deposit_id = ?`, [id]);
      const depositStatus = r.status as 'pending_clearance' | 'suspended' | 'tax_verified' | 'disbursed' | 'settled';
      const st =
        depositStatus === 'disbursed' || depositStatus === 'settled'
          ? this.db.get<Record<string, unknown>>(
              `SELECT * FROM sdc_settlements WHERE deposit_id = ? ORDER BY id DESC LIMIT 1`,
              [id]
            )
          : undefined;
      const incomingStatus = r.incoming_status as InstrumentStatus;
      return {
        id,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        dossierNumber: r.dossier_number ? String(r.dossier_number) : null,
        partyId: Number(r.party_id),
        partyName: String(r.payer_party_name),
        payerPartyId: Number(r.payer_party_id ?? r.party_id),
        payerPartyName: String(r.payer_party_name),
        beneficiaryPartyId: Number(r.beneficiary_party_id ?? r.party_id),
        beneficiaryPartyName: String(r.beneficiary_party_name),
        promoterPartyId: r.promoter_party_id ? Number(r.promoter_party_id) : null,
        promoterPartyName: r.promoter_party_name ? String(r.promoter_party_name) : null,
        promoterProjectId: r.promoter_project_id ? Number(r.promoter_project_id) : null,
        projectName: r.project_name ? String(r.project_name) : null,
        projectRef: r.project_ref ? String(r.project_ref) : null,
        depositKind: r.deposit_kind as SdcDepositKind,
        incomingInstrumentId: Number(r.incoming_instrument_id),
        incomingStatus,
        amountLayer: getInstrumentAmountLayerInfo('in', incomingStatus),
        amountCentimes: Number(r.amount_centimes),
        status: depositStatus,
        releaseConditionMet: Number(r.release_condition_met) === 1,
        contractSignedAt: r.contract_signed_at ? String(r.contract_signed_at) : null,
        taxRequestFiledAt: r.tax_request_filed_at ? String(r.tax_request_filed_at) : null,
        taxRequestReceiptRef: r.tax_request_receipt_ref ? String(r.tax_request_receipt_ref) : null,
        taxResponseAt: r.tax_response_at ? String(r.tax_response_at) : null,
        exemptionBasis: r.exemption_basis ? (String(r.exemption_basis) as SdcExemptionBasis) : null,
        exemptionDocRef: r.exemption_doc_ref ? String(r.exemption_doc_ref) : null,
        exemptionDocDate: r.exemption_doc_date ? String(r.exemption_doc_date) : null,
        companyRcRef: r.company_rc_ref ? String(r.company_rc_ref) : null,
        companyRcDate: r.company_rc_date ? String(r.company_rc_date) : null,
        subscribedAt: r.subscribed_at ? String(r.subscribed_at) : null,
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
        taxDoc: td
          ? {
              id: Number(td.id),
              taxOfficeName: String(td.tax_office_name),
              documentRef: String(td.document_ref),
              issuedDate: String(td.issued_date),
              hasDebt: Number(td.has_debt) === 1,
              verifiedDebtCentimes: Number(td.verified_debt_centimes),
            }
          : null,
        settlement: st
          ? {
              id: Number(st.id),
              settlementBasis: (st.settlement_basis as SdcSettlementBasis) ?? 'TAX_DOC',
              taxDebtPaidCentimes: Number(st.tax_debt_paid_centimes),
              clientRefundCentimes: Number(st.client_refund_centimes),
              unpaidClientDebtCentimes: Number(st.unpaid_client_debt_centimes),
              taxChequeId: st.tax_cheque_id ? Number(st.tax_cheque_id) : null,
              refundChequeId: st.refund_cheque_id ? Number(st.refund_cheque_id) : null,
              paymentConfirmed: this.areSettlementChequesConfirmed(id),
              settledAt: String(st.settled_at),
            }
          : null,
      };
    });
  }

  public getStatements(accountCode?: AccountCode): Array<{
    id: number;
    accountCode: AccountCode;
    periodMonth: string;
    openingBalanceCentimes: Centimes;
    closingBalanceCentimes: Centimes;
    sourceFilename: string;
    importedAt: string;
    operatorName: string;
  }> {
    const sql = accountCode
      ? `SELECT * FROM treasury_statements WHERE account_code = ? ORDER BY id DESC`
      : `SELECT * FROM treasury_statements ORDER BY id DESC`;
    const rows = accountCode
      ? this.db.all<Record<string, unknown>>(sql, [accountCode])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => ({
      id: Number(r.id),
      accountCode: r.account_code as AccountCode,
      periodMonth: String(r.period_month),
      openingBalanceCentimes: Number(r.opening_balance_centimes),
      closingBalanceCentimes: Number(r.closing_balance_centimes),
      sourceFilename: String(r.source_filename),
      importedAt: String(r.imported_at),
      operatorName: String(r.operator_name),
    }));
  }

  public getStatementLines(accountCode?: AccountCode): StatementLineRecord[] {
    const sql = accountCode
      ? `SELECT * FROM treasury_statement_lines WHERE account_code = ? ORDER BY id DESC`
      : `SELECT * FROM treasury_statement_lines ORDER BY id DESC`;
    const rows = accountCode
      ? this.db.all<Record<string, unknown>>(sql, [accountCode])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => ({
      id: Number(r.id),
      statementId: Number(r.statement_id),
      accountCode: r.account_code as AccountCode,
      lineDate: String(r.line_date),
      direction: r.direction as 'credit' | 'debit',
      amountCentimes: Number(r.amount_centimes),
      bankReference: String(r.bank_reference),
      label: String(r.label),
      matchedJournalEntryId: r.matched_journal_entry_id ? Number(r.matched_journal_entry_id) : null,
    }));
  }

  public getOpnReceipts(): Array<{
    id: number;
    receiptNumber: string;
    receiptStatus: ReceiptStatus;
    dossierId: number | null;
    dossierNumber: string | null;
    payerPartyId: number;
    payerName: string;
    totalCentimes: Centimes;
    printCount: number;
    isArt6Advance: boolean;
    issuedAt: string;
    operatorName: string;
    model: ItemizedReceiptModel;
  }> {
    return this.db
      .all<Record<string, unknown>>(
        `SELECT r.*, p.full_name AS payer_name, d.dossier_number
         FROM opn_receipts r
         JOIN parties p ON p.id = r.payer_party_id
         LEFT JOIN dossiers d ON d.id = r.dossier_id
         ORDER BY r.id DESC`
      )
      .map((r) => ({
        id: Number(r.id),
        receiptNumber: String(r.receipt_number),
        receiptStatus: r.receipt_status as ReceiptStatus,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        dossierNumber: r.dossier_number ? String(r.dossier_number) : null,
        payerPartyId: Number(r.payer_party_id),
        payerName: String(r.payer_name),
        totalCentimes: Number(r.total_centimes),
        printCount: Number(r.print_count),
        isArt6Advance: Number(r.is_art6_advance) === 1,
        issuedAt: String(r.issued_at),
        operatorName: String(r.operator_name),
        model: JSON.parse(String(r.calculation_snapshot_json)) as ItemizedReceiptModel,
      }));
  }

  public getOpnProvisionBalanceForDossier(dossierId: number): {
    collectedClearedCentimes: Centimes;
    refundedCentimes: Centimes;
    remainingRefundableCentimes: Centimes;
  } {
    const collected =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(j_rec.amount_centimes), 0) AS s
         FROM journal_entries j_rec
         JOIN instruments inst ON inst.id = j_rec.instrument_id
         WHERE j_rec.account_code = 'OPN'
           AND j_rec.dossier_id = ?
           AND j_rec.entry_type = 'OPN_INCOMING_RECORDED'
           AND j_rec.credit_account IN ('OPN_TAX_PROVISIONS', 'OPN_ART6_ADVANCES')
           AND inst.direction = 'in'
           AND inst.status = 'cleared'
           AND NOT EXISTS (SELECT 1 FROM journal_entries r1 WHERE r1.reverses_entry_id = j_rec.id)
           AND EXISTS (
             SELECT 1 FROM journal_entries j_clr
             WHERE j_clr.instrument_id = inst.id
               AND j_clr.account_code = 'OPN'
               AND j_clr.entry_type = 'OPN_INCOMING_CLEARED'
               AND NOT EXISTS (SELECT 1 FROM journal_entries r2 WHERE r2.reverses_entry_id = j_clr.id)
           )`,
        [dossierId]
      )?.s ?? 0;
    const refunded =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(amount_centimes), 0) AS s
         FROM instruments
         WHERE account_code = 'OPN'
           AND direction = 'out'
           AND opn_role = 'OPN_PROVISION_REFUND'
           AND dossier_id = ?
           AND status NOT IN ('cancelled', 'rejected')`,
        [dossierId]
      )?.s ?? 0;
    return {
      collectedClearedCentimes: collected,
      refundedCentimes: refunded,
      remainingRefundableCentimes: Math.max(0, collected - refunded),
    };
  }

  public getComplianceAttempts(limit = 150): Array<{
    id: number;
    eventType:
      | 'RULE_VIOLATION_BLOCKED'
      | 'RULE_WARNING_OVERRIDDEN'
      | 'CTRF_EXPORT_DECISION'
      | 'RECONCILIATION_DISCREPANCY'
      | 'TARIFF_CONFIG_VERIFIED';
    ruleCode: string;
    accountCode: AccountCode | null;
    dossierId: number | null;
    detailsJson: string;
    operatorName: string;
    createdAt: string;
  }> {
    return this.db
      .all<Record<string, unknown>>(`SELECT * FROM compliance_attempts ORDER BY id DESC LIMIT ?`, [limit])
      .map((r) => ({
        id: Number(r.id),
        eventType: r.event_type as
          | 'RULE_VIOLATION_BLOCKED'
          | 'RULE_WARNING_OVERRIDDEN'
          | 'CTRF_EXPORT_DECISION'
          | 'RECONCILIATION_DISCREPANCY'
          | 'TARIFF_CONFIG_VERIFIED',
        ruleCode: String(r.rule_code),
        accountCode: r.account_code ? (r.account_code as AccountCode) : null,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        detailsJson: String(r.details_json),
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
      }));
  }

  public getTariffVerifications(): Array<{
    id: number;
    targetTable: string;
    targetRowId: number;
    fieldOrCode: string;
    gazetteRef: string;
    verifiedBy: string;
    verifiedAt: string;
  }> {
    return this.db
      .all<Record<string, unknown>>(`SELECT * FROM tariff_verifications ORDER BY id DESC`)
      .map((r) => ({
        id: Number(r.id),
        targetTable: String(r.target_table),
        targetRowId: Number(r.target_row_id),
        fieldOrCode: String(r.field_or_code),
        gazetteRef: String(r.gazette_ref),
        verifiedBy: String(r.verified_by),
        verifiedAt: String(r.verified_at),
      }));
  }

  // =========================================================================
  // قسم المرقين العقاريين داخل SDC (Promoters Consolidated Cheque & Review)
  // =========================================================================

  public updatePromoterRegNumber(params: {
    partyId: number;
    promoterRegNumber: string;
    operatorName: string;
  }): void {
    const party = this.db.get<{ party_type: string }>(`SELECT party_type FROM parties WHERE id = ?`, [params.partyId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'UPDATE_PROMOTER_REG_NUMBER' },
      () => {
        if (!party || party.party_type !== 'legal') {
          throw new DomainComplianceError(
            'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY',
            'SDC',
            null,
            { partyId: params.partyId },
            'المرقي العقاري يجب أن يكون شخصاً معنوياً مسجلاً.'
          );
        }
        if (!params.promoterRegNumber.trim()) {
          throw new DomainComplianceError(
            'ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER',
            'SDC',
            null,
            { partyId: params.partyId },
            'رقم اعتماد المرقي العقاري إلزامي.'
          );
        }
      },
      () => {
        this.db.run(`UPDATE parties SET promoter_reg_number = ? WHERE id = ?`, [
          params.promoterRegNumber.trim(),
          params.partyId,
        ]);
      }
    );
  }

  public createPromoterProject(params: {
    promoterPartyId: number;
    projectName: string;
    projectRef: string;
    fgcmpiCertRef?: string | null;
    fgcmpiExpiresAt?: string | null;
    operatorName: string;
  }): number {
    const party = this.db.get<{ party_type: string }>(`SELECT party_type FROM parties WHERE id = ?`, [params.promoterPartyId]);
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'CREATE_PROMOTER_PROJECT' },
      () => {
        if (!party || party.party_type !== 'legal') {
          throw new DomainComplianceError(
            'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY',
            'SDC',
            null,
            { promoterPartyId: params.promoterPartyId },
            'مشروع الترقية يجب أن يُربط بشركة مرقي عقاري مسجلة.'
          );
        }
        if (!params.projectName.trim() || !params.projectRef.trim()) {
          throw new DomainComplianceError(
            'ERR_SDC_PROMOTER_PAYOUT_INVALID',
            'SDC',
            null,
            {},
            'اسم مشروع الترقية ومرجعه إلزاميان.'
          );
        }
        if (params.fgcmpiExpiresAt?.trim() && !isCalendarDate(params.fgcmpiExpiresAt.trim())) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ انتهاء شهادة FGCMPI غير صالح.');
        }
      },
      () => {
        const res = this.db.run(
          `INSERT INTO promoter_projects (
             promoter_party_id, project_name, project_ref, fgcmpi_cert_ref, fgcmpi_expires_at, operator_name
           ) VALUES (?, ?, ?, ?, ?, ?)`,
          [
            params.promoterPartyId,
            params.projectName.trim(),
            params.projectRef.trim(),
            params.fgcmpiCertRef?.trim() || null,
            params.fgcmpiExpiresAt?.trim() || null,
            params.operatorName,
          ]
        );
        return res.lastInsertRowid;
      }
    );
  }

  public updatePromoterProjectFgcmpi(params: {
    projectId: number;
    fgcmpiCertRef: string | null;
    fgcmpiExpiresAt: string | null;
    operatorName: string;
  }): void {
    const project = this.db.get<{ id: number }>(`SELECT id FROM promoter_projects WHERE id = ?`, [params.projectId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'UPDATE_PROMOTER_FGCMPI' },
      () => {
        if (!project) {
          throw new DomainComplianceError('ERR_SDC_PROMOTER_PAYOUT_INVALID', 'SDC', null, {}, 'المشروع غير موجود.');
        }
        if (params.fgcmpiExpiresAt?.trim() && !isCalendarDate(params.fgcmpiExpiresAt.trim())) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ انتهاء شهادة FGCMPI غير صالح.');
        }
      },
      () => {
        this.db.run(
          `UPDATE promoter_projects SET fgcmpi_cert_ref = ?, fgcmpi_expires_at = ? WHERE id = ?`,
          [params.fgcmpiCertRef?.trim() || null, params.fgcmpiExpiresAt?.trim() || null, params.projectId]
        );
      }
    );
  }

  public getPromoterProjects(
    promoterPartyId?: number,
    todayIso = new Date().toISOString().slice(0, 10)
  ): Array<{
    id: number;
    promoterPartyId: number;
    promoterName: string;
    projectName: string;
    projectRef: string;
    fgcmpiCertRef: string | null;
    fgcmpiExpiresAt: string | null;
    fgcmpiAlert: FgcmpiAlertInfo;
    operatorName: string;
    createdAt: string;
  }> {
    const tariff = this.getTariffVersion();
    const sql = promoterPartyId
      ? `SELECT pp.*, p.full_name AS promoter_name
         FROM promoter_projects pp
         JOIN parties p ON p.id = pp.promoter_party_id
         WHERE pp.promoter_party_id = ?
         ORDER BY pp.id DESC`
      : `SELECT pp.*, p.full_name AS promoter_name
         FROM promoter_projects pp
         JOIN parties p ON p.id = pp.promoter_party_id
         ORDER BY pp.id DESC`;
    const rows = promoterPartyId
      ? this.db.all<Record<string, unknown>>(sql, [promoterPartyId])
      : this.db.all<Record<string, unknown>>(sql);
    return rows.map((r) => {
      const fgcmpiCertRef = r.fgcmpi_cert_ref ? String(r.fgcmpi_cert_ref) : null;
      const fgcmpiExpiresAt = r.fgcmpi_expires_at ? String(r.fgcmpi_expires_at) : null;
      return {
        id: Number(r.id),
        promoterPartyId: Number(r.promoter_party_id),
        promoterName: String(r.promoter_name),
        projectName: String(r.project_name),
        projectRef: String(r.project_ref),
        fgcmpiCertRef,
        fgcmpiExpiresAt,
        fgcmpiAlert: evaluateFgcmpiAlert({
          fgcmpiCertRef,
          fgcmpiExpiresAt,
          todayIso,
          alertDays: tariff.fgcmpiExpiryAlertDays,
        }),
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
      };
    });
  }

  private queryRawPromoterCandidates(filters?: {
    promoterPartyId?: number;
    projectId?: number;
    periodMonth?: string;
    depositIds?: number[];
  }): Array<
    PromoterBatchCandidateDeposit & {
      slipNumber: string | null;
      slipDate: string | null;
      incomingPeriodMonth: string | null;
      incomingInstrumentNumber: string;
      incomingInstrumentKind: InstrumentKind;
      activeBatchRef: string | null;
      promoterName: string | null;
    }
  > {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT d.id AS deposit_id,
              d.dossier_id,
              COALESCE(dos.dossier_number, '—') AS dossier_number,
              COALESCE(dos.dossier_type, 'vefa') AS dossier_type,
              d.deposit_kind,
              d.status AS deposit_status,
              d.amount_centimes,
              d.promoter_party_id,
              p_prom.party_type AS promoter_party_type,
              p_prom.full_name AS promoter_name,
              d.promoter_project_id,
              pp.project_name,
              pp.project_ref,
              p_payer.full_name AS payer_name,
              inc.drawer_bank,
              inc.instrument_number AS incoming_instrument_number,
              inc.kind AS incoming_instrument_kind,
              inc.status AS incoming_instrument_status,
              inc.posted_entry_id AS incoming_posted_entry_id,
              inc.deposit_slip_id,
              ds.slip_number,
              ds.deposited_at AS slip_date,
              tsl.bank_reference AS incoming_statement_ref,
              tsl.line_date AS incoming_statement_date,
              ts.period_month AS incoming_period_month,
              (
                SELECT pb.id
                FROM promoter_payout_batch_items pbi
                JOIN promoter_payout_batches pb ON pb.id = pbi.batch_id
                WHERE pbi.deposit_id = d.id AND pb.status IN ('draft', 'issued', 'paid')
                ORDER BY pb.id DESC LIMIT 1
              ) AS active_batch_id,
              (
                SELECT pb.batch_ref
                FROM promoter_payout_batch_items pbi
                JOIN promoter_payout_batches pb ON pb.id = pbi.batch_id
                WHERE pbi.deposit_id = d.id AND pb.status IN ('draft', 'issued', 'paid')
                ORDER BY pb.id DESC LIMIT 1
              ) AS active_batch_ref,
              (
                SELECT pb.status
                FROM promoter_payout_batch_items pbi
                JOIN promoter_payout_batches pb ON pb.id = pbi.batch_id
                WHERE pbi.deposit_id = d.id AND pb.status IN ('draft', 'issued', 'paid')
                ORDER BY pb.id DESC LIMIT 1
              ) AS active_batch_status
       FROM sdc_deposits d
       JOIN parties p_payer ON p_payer.id = COALESCE(d.payer_party_id, d.party_id)
       LEFT JOIN parties p_prom ON p_prom.id = d.promoter_party_id
       LEFT JOIN promoter_projects pp ON pp.id = d.promoter_project_id
       LEFT JOIN dossiers dos ON dos.id = d.dossier_id
       JOIN instruments inc ON inc.id = d.incoming_instrument_id
       LEFT JOIN deposit_slips ds ON ds.id = inc.deposit_slip_id
       LEFT JOIN treasury_statement_lines tsl ON tsl.id = d.matched_statement_line_id
       LEFT JOIN treasury_statements ts ON ts.id = tsl.statement_id
       ORDER BY d.id DESC`
    );

    const idFilter = filters?.depositIds ? new Set(filters.depositIds) : null;
    return rows
      .filter((r) => {
        if (idFilter && !idFilter.has(Number(r.deposit_id))) return false;
        if (filters?.promoterPartyId && Number(r.promoter_party_id) !== filters.promoterPartyId) return false;
        if (filters?.projectId && Number(r.promoter_project_id) !== filters.projectId) return false;
        if (filters?.periodMonth && String(r.incoming_period_month ?? '') !== filters.periodMonth) return false;
        return !idFilter ? r.promoter_party_id != null : true;
      })
      .map((r) => ({
        depositId: Number(r.deposit_id),
        dossierId: r.dossier_id ? Number(r.dossier_id) : 0,
        dossierNumber: String(r.dossier_number),
        dossierType: String(r.dossier_type),
        depositKind: String(r.deposit_kind),
        depositStatus: r.deposit_status as PromoterBatchCandidateDeposit['depositStatus'],
        amountCentimes: Number(r.amount_centimes),
        promoterPartyId: r.promoter_party_id ? Number(r.promoter_party_id) : null,
        promoterPartyType: r.promoter_party_type ? (r.promoter_party_type as 'natural' | 'legal') : null,
        promoterName: r.promoter_name ? String(r.promoter_name) : null,
        promoterProjectId: r.promoter_project_id ? Number(r.promoter_project_id) : null,
        projectName: r.project_name ? String(r.project_name) : null,
        projectRef: r.project_ref ? String(r.project_ref) : null,
        payerName: String(r.payer_name),
        drawerBank: r.drawer_bank ? String(r.drawer_bank) : null,
        incomingInstrumentStatus: r.incoming_instrument_status as PromoterBatchCandidateDeposit['incomingInstrumentStatus'],
        incomingPostedEntryId: r.incoming_posted_entry_id ? Number(r.incoming_posted_entry_id) : null,
        incomingStatementRef: r.incoming_statement_ref ? String(r.incoming_statement_ref) : null,
        incomingStatementDate: r.incoming_statement_date ? String(r.incoming_statement_date) : null,
        incomingPeriodMonth: r.incoming_period_month ? String(r.incoming_period_month) : null,
        incomingInstrumentNumber: String(r.incoming_instrument_number),
        incomingInstrumentKind: r.incoming_instrument_kind as InstrumentKind,
        hasDepositSlip: r.deposit_slip_id !== null && r.deposit_slip_id !== undefined,
        slipNumber: r.slip_number ? String(r.slip_number) : null,
        slipDate: r.slip_date ? String(r.slip_date) : null,
        activeBatchId: r.active_batch_id ? Number(r.active_batch_id) : null,
        activeBatchRef: r.active_batch_ref ? String(r.active_batch_ref) : null,
        activeBatchStatus: r.active_batch_status
          ? (r.active_batch_status as PromoterBatchCandidateDeposit['activeBatchStatus'])
          : null,
      }));
  }

  public getPromoterLedgerRows(filters?: {
    promoterPartyId?: number;
    projectId?: number;
    periodMonth?: string;
  }): Array<{
    depositId: number;
    dossierId: number | null;
    dossierNumber: string;
    dossierType: string;
    depositKind: SdcDepositKind;
    depositStatus: string;
    amountCentimes: Centimes;
    layer: PromoterDepositLayer;
    promoterPartyId: number;
    promoterName: string;
    promoterProjectId: number | null;
    projectName: string | null;
    projectRef: string | null;
    payerName: string;
    drawerBank: string | null;
    incomingInstrumentNumber: string;
    incomingInstrumentKind: InstrumentKind;
    slipNumber: string | null;
    slipDate: string | null;
    incomingStatementRef: string | null;
    incomingStatementDate: string | null;
    incomingPeriodMonth: string | null;
    activeBatchId: number | null;
    activeBatchRef: string | null;
    activeBatchStatus: string | null;
  }> {
    return this.queryRawPromoterCandidates(filters).map((row) => ({
      depositId: row.depositId,
      dossierId: row.dossierId || null,
      dossierNumber: row.dossierNumber,
      dossierType: row.dossierType,
      depositKind: row.depositKind as SdcDepositKind,
      depositStatus: row.depositStatus,
      amountCentimes: row.amountCentimes,
      layer: classifyPromoterDepositLayer({
        depositStatus: row.depositStatus,
        incomingInstrumentStatus: row.incomingInstrumentStatus,
        hasDepositSlip: row.hasDepositSlip,
        activeBatchStatus: row.activeBatchStatus,
      }),
      promoterPartyId: row.promoterPartyId!,
      promoterName: row.promoterName ?? '—',
      promoterProjectId: row.promoterProjectId,
      projectName: row.projectName,
      projectRef: row.projectRef,
      payerName: row.payerName,
      drawerBank: row.drawerBank,
      incomingInstrumentNumber: row.incomingInstrumentNumber,
      incomingInstrumentKind: row.incomingInstrumentKind,
      slipNumber: row.slipNumber,
      slipDate: row.slipDate,
      incomingStatementRef: row.incomingStatementRef,
      incomingStatementDate: row.incomingStatementDate,
      incomingPeriodMonth: row.incomingPeriodMonth,
      activeBatchId: row.activeBatchId,
      activeBatchRef: row.activeBatchRef,
      activeBatchStatus: row.activeBatchStatus,
    }));
  }

  public getPromoterSummaries(todayIso = new Date().toISOString().slice(0, 10)): Array<{
    partyId: number;
    fullName: string;
    rcNumber: string | null;
    nif: string | null;
    promoterRegNumber: string | null;
    projectsCount: number;
    expiredFgcmpiCount: number;
    expiringSoonFgcmpiCount: number;
    inOfficeCentimes: Centimes;
    inTransitCentimes: Centimes;
    clearedGreenCentimes: Centimes;
    reservedBlueCentimes: Centimes;
    paidCentimes: Centimes;
    inOfficeCount: number;
    inTransitCount: number;
    clearedGreenCount: number;
    reservedBlueCount: number;
    paidCount: number;
  }> {
    const promoters = this.db.all<Record<string, unknown>>(
      `SELECT DISTINCT p.*
       FROM parties p
       WHERE p.party_type = 'legal'
         AND (
           (p.promoter_reg_number IS NOT NULL AND length(trim(p.promoter_reg_number)) > 0)
           OR EXISTS (SELECT 1 FROM promoter_projects pp WHERE pp.promoter_party_id = p.id)
           OR EXISTS (SELECT 1 FROM dossier_parties dp WHERE dp.party_id = p.id AND dp.role = 'promoter')
           OR EXISTS (SELECT 1 FROM sdc_deposits d WHERE d.promoter_party_id = p.id)
         )
       ORDER BY p.id DESC`
    );
    const allProjects = this.getPromoterProjects(undefined, todayIso);
    const allRows = this.getPromoterLedgerRows();

    return promoters.map((p) => {
      const partyId = Number(p.id);
      const projects = allProjects.filter((pr) => pr.promoterPartyId === partyId);
      const rows = allRows.filter((r) => r.promoterPartyId === partyId);

      let inOfficeCentimes = 0;
      let inTransitCentimes = 0;
      let clearedGreenCentimes = 0;
      let reservedBlueCentimes = 0;
      let paidCentimes = 0;
      let inOfficeCount = 0;
      let inTransitCount = 0;
      let clearedGreenCount = 0;
      let reservedBlueCount = 0;
      let paidCount = 0;

      for (const r of rows) {
        if (r.layer === 'in_office') {
          inOfficeCentimes += r.amountCentimes;
          inOfficeCount += 1;
        } else if (r.layer === 'in_transit') {
          inTransitCentimes += r.amountCentimes;
          inTransitCount += 1;
        } else if (r.layer === 'cleared_green') {
          clearedGreenCentimes += r.amountCentimes;
          clearedGreenCount += 1;
        } else if (r.layer === 'reserved_blue') {
          reservedBlueCentimes += r.amountCentimes;
          reservedBlueCount += 1;
        } else {
          paidCentimes += r.amountCentimes;
          paidCount += 1;
        }
      }

      return {
        partyId,
        fullName: String(p.full_name),
        rcNumber: p.rc_number ? String(p.rc_number) : null,
        nif: p.nif ? String(p.nif) : null,
        promoterRegNumber: p.promoter_reg_number ? String(p.promoter_reg_number) : null,
        projectsCount: projects.length,
        expiredFgcmpiCount: projects.filter((pr) => pr.fgcmpiAlert.status === 'expired').length,
        expiringSoonFgcmpiCount: projects.filter((pr) => pr.fgcmpiAlert.status === 'expiring_soon').length,
        inOfficeCentimes,
        inTransitCentimes,
        clearedGreenCentimes,
        reservedBlueCentimes,
        paidCentimes,
        inOfficeCount,
        inTransitCount,
        clearedGreenCount,
        reservedBlueCount,
        paidCount,
      };
    });
  }

  public getUnattributedPromoterCandidateDeposits(): Array<{
    depositId: number;
    dossierId: number | null;
    dossierNumber: string | null;
    dossierType: string | null;
    depositKind: SdcDepositKind;
    depositStatus: string;
    incomingStatus: InstrumentStatus;
    payerName: string;
    amountCentimes: Centimes;
    statementRef: string | null;
  }> {
    return this.db
      .all<Record<string, unknown>>(
        `SELECT d.id AS deposit_id, d.dossier_id, dos.dossier_number, dos.dossier_type,
                d.deposit_kind, d.status AS deposit_status, inc.status AS incoming_status,
                p.full_name AS payer_name, d.amount_centimes, tsl.bank_reference AS statement_ref
         FROM sdc_deposits d
         JOIN parties p ON p.id = COALESCE(d.payer_party_id, d.party_id)
         JOIN instruments inc ON inc.id = d.incoming_instrument_id
         LEFT JOIN dossiers dos ON dos.id = d.dossier_id
         LEFT JOIN treasury_statement_lines tsl ON tsl.id = d.matched_statement_line_id
         WHERE d.promoter_party_id IS NULL
           AND d.status = 'suspended'
           AND inc.status = 'cleared'
           AND COALESCE(dos.dossier_type, '') != 'vente_ancien'
           AND d.deposit_kind IN ('vefa_installment', 'contract_deposit', 'loan_deposit')
         ORDER BY d.id DESC`
      )
      .map((r) => ({
        depositId: Number(r.deposit_id),
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        dossierNumber: r.dossier_number ? String(r.dossier_number) : null,
        dossierType: r.dossier_type ? String(r.dossier_type) : null,
        depositKind: r.deposit_kind as SdcDepositKind,
        depositStatus: String(r.deposit_status),
        incomingStatus: r.incoming_status as InstrumentStatus,
        payerName: String(r.payer_name),
        amountCentimes: Number(r.amount_centimes),
        statementRef: r.statement_ref ? String(r.statement_ref) : null,
      }));
  }

  public attributeClearedSdcDepositToPromoter(params: {
    depositId: number;
    promoterPartyId: number;
    promoterProjectId?: number | null;
    operatorName: string;
  }): void {
    const dep = this.db.get<Record<string, unknown>>(
      `SELECT d.*, dos.dossier_type, inc.status AS inc_status
       FROM sdc_deposits d
       LEFT JOIN dossiers dos ON dos.id = d.dossier_id
       JOIN instruments inc ON inc.id = d.incoming_instrument_id
       WHERE d.id = ?`,
      [params.depositId]
    );
    const activeReservation = this.db.get<{ id: number }>(
      `SELECT pb.id
       FROM promoter_payout_batch_items pbi
       JOIN promoter_payout_batches pb ON pb.id = pbi.batch_id
       WHERE pbi.deposit_id = ? AND pb.status IN ('draft', 'issued', 'paid')
       LIMIT 1`,
      [params.depositId]
    );

    runGuardedMutation(
      this.db,
      {
        operatorName: params.operatorName,
        accountCode: 'SDC',
        dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null,
        action: 'ATTRIBUTE_CLEARED_DEPOSIT_TO_PROMOTER',
      },
      () => {
        if (!dep) {
          throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, { depositId: params.depositId }, 'الوديعة غير موجودة.');
        }
        if (dep.status !== 'suspended' || dep.inc_status !== 'cleared' || !dep.matched_statement_line_id) {
          throw new DomainComplianceError(
            'ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT',
            'SDC',
            dep.dossier_id ? Number(dep.dossier_id) : null,
            { depositId: params.depositId, status: dep.status, incStatus: dep.inc_status },
            'لا يمكن نسبة وديعة أو قرض للمرقي إلا بعد رصده فعلياً في كشف خزينة SDC.'
          );
        }
        if (activeReservation) {
          throw new DomainComplianceError(
            'ERR_PROMOTER_DEPOSIT_ALREADY_RESERVED',
            'SDC',
            dep.dossier_id ? Number(dep.dossier_id) : null,
            { depositId: params.depositId },
            'الوديعة محجوزة بالفعل في دفعة مرقي قائمة.'
          );
        }
        if (dep.dossier_type === 'vente_ancien' || dep.deposit_kind === 'price_fifth') {
          throw new DomainComplianceError(
            'ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN',
            'SDC',
            dep.dossier_id ? Number(dep.dossier_id) : null,
            { dossierType: dep.dossier_type },
            'ممنوع نسبة ودائع البيع العادي (خُمس الثمن) إلى مرقٍ عقاري.'
          );
        }
        if (dep.deposit_kind === 'arrhes') {
          throw new DomainComplianceError(
            'ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT',
            'SDC',
            dep.dossier_id ? Number(dep.dossier_id) : null,
            { depositKind: dep.deposit_kind },
            'ودائع العربون لا تدخل دفعة المرقي.'
          );
        }
        if (dep.deposit_kind === 'loan_deposit' && dep.dossier_type !== 'vefa' && dep.dossier_type !== 'reservation') {
          throw new DomainComplianceError(
            'ERR_SDC_LOAN_DEPOSIT_LOCKED',
            'SDC',
            dep.dossier_id ? Number(dep.dossier_id) : null,
            { dossierType: dep.dossier_type },
            'قرض الترقية المرصود يُنسب للمرقي فقط على ملف بيع على التصاميم (VEFA) أو حفظ حق.'
          );
        }
        this.resolvePromoterAttribution({
          dossierId: dep.dossier_id ? Number(dep.dossier_id) : null,
          depositKind: dep.deposit_kind === 'loan_deposit' ? 'vefa_installment' : String(dep.deposit_kind),
          promoterPartyId: params.promoterPartyId,
          promoterProjectId: params.promoterProjectId ?? null,
        });
      },
      () => {
        const resolved = this.resolvePromoterAttribution({
          dossierId: dep!.dossier_id ? Number(dep!.dossier_id) : null,
          depositKind: dep!.deposit_kind === 'loan_deposit' ? 'vefa_installment' : String(dep!.deposit_kind),
          promoterPartyId: params.promoterPartyId,
          promoterProjectId: params.promoterProjectId ?? null,
        });
        const nextKind = dep!.deposit_kind === 'loan_deposit' ? 'vefa_installment' : String(dep!.deposit_kind);
        this.db.run(
          `UPDATE sdc_deposits
           SET promoter_party_id = ?,
               promoter_project_id = ?,
               beneficiary_party_id = ?,
               deposit_kind = ?
           WHERE id = ?`,
          [resolved.promoterPartyId, resolved.promoterProjectId, resolved.promoterPartyId, nextKind, params.depositId]
        );
      }
    );
  }

  public createPromoterBatchDraft(params: {
    batchRef?: string;
    promoterPartyId: number;
    depositIds: number[];
    notes?: string | null;
    operatorName: string;
  }): { batchId: number; batchRef: string; totalAmountCentimes: Centimes; annexRows: PromoterBatchAnnexRow[] } {
    const promoter = this.db.get<{ party_type: string | null }>(`SELECT party_type FROM parties WHERE id = ?`, [
      params.promoterPartyId,
    ]);
    let validated!: ReturnType<typeof validatePromoterBatchSelection>;

    const result = runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'CREATE_PROMOTER_BATCH_DRAFT' },
      () => {
        const rawCandidates = this.queryRawPromoterCandidates({ depositIds: params.depositIds });
        if (rawCandidates.length !== new Set(params.depositIds).size) {
          throw new DomainComplianceError(
            'ERR_DEPOSIT_NOT_FOUND',
            'SDC',
            null,
            { depositIds: params.depositIds },
            'إحدى الودائع المختارة غير موجودة.'
          );
        }
        validated = validatePromoterBatchSelection({
          promoterPartyId: params.promoterPartyId,
          promoterPartyType: (promoter?.party_type as 'natural' | 'legal' | null) ?? null,
          deposits: rawCandidates,
        });
      },
      () => {
        const batchRef = params.batchRef?.trim() || `PROM-LOT-${params.promoterPartyId}-${Date.now()}`;
        const batchRes = this.db.run(
          `INSERT INTO promoter_payout_batches (
             batch_ref, promoter_party_id, total_amount_centimes, status, notes, operator_name
           ) VALUES (?, ?, ?, 'draft', ?, ?)`,
          [batchRef, params.promoterPartyId, validated.totalAmountCentimes, params.notes?.trim() || null, params.operatorName]
        );
        const batchId = batchRes.lastInsertRowid;

        for (const row of validated.annexRows) {
          this.db.run(
            `INSERT INTO promoter_payout_batch_items (batch_id, deposit_id, dossier_id, project_id, amount_centimes)
             VALUES (?, ?, ?, ?, ?)`,
            [batchId, row.depositId, row.dossierId || null, row.projectId, row.amountCentimes]
          );
        }

        return {
          batchId,
          batchRef,
          totalAmountCentimes: validated.totalAmountCentimes,
          annexRows: validated.annexRows,
        };
      }
    );

    return result;
  }

  public cancelPromoterBatchDraft(params: { batchId: number; operatorName: string }): void {
    const batch = this.db.get<{ status: string }>(`SELECT status FROM promoter_payout_batches WHERE id = ?`, [params.batchId]);
    runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'CANCEL_PROMOTER_BATCH_DRAFT' },
      () => {
        if (!batch) {
          throw new DomainComplianceError('ERR_SDC_PROMOTER_PAYOUT_INVALID', 'SDC', null, {}, 'دفعة المرقي غير موجودة.');
        }
        if (batch.status !== 'draft') {
          throw new DomainComplianceError(
            'ERR_PROMOTER_BATCH_LOCKED',
            'SDC',
            null,
            { batchId: params.batchId, status: batch.status },
            'لا يمكن إلغاء مسودة إلا إذا كانت قيد المراجعة؛ لإلغاء شيك صادر استعمل إلغاء الصك في قائمة الصكوك.'
          );
        }
      },
      () => {
        this.db.run(
          `UPDATE promoter_payout_batches
           SET status = 'cancelled', cancelled_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`,
          [params.batchId]
        );
      }
    );
  }

  public issuePromoterBatchPayout(params: {
    batchId?: number | null;
    promoterPartyId?: number;
    depositIds?: number[];
    batchRef?: string;
    paymentMethod?: 'cheque' | 'transfer';
    sdcChequeBookId?: number | null;
    externalRef?: string | null;
    issueDate: string;
    notes?: string | null;
    operatorName: string;
  }): {
    batchId: number;
    instrumentId: number;
    entryId: number;
    totalAmountCentimes: Centimes;
    annexRows: PromoterBatchAnnexRow[];
  } {
    const paymentMethod = params.paymentMethod ?? 'cheque';
    const existingBatch = params.batchId
      ? this.db.get<Record<string, unknown>>(`SELECT * FROM promoter_payout_batches WHERE id = ?`, [params.batchId])
      : undefined;
    const effectivePromoterPartyId = existingBatch
      ? Number(existingBatch.promoter_party_id)
      : params.promoterPartyId ?? 0;
    const promoter = this.db.get<{ full_name: string; party_type: string }>(
      `SELECT full_name, party_type FROM parties WHERE id = ?`,
      [effectivePromoterPartyId]
    );
    const book =
      paymentMethod === 'cheque' && params.sdcChequeBookId
        ? this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId)
        : undefined;

    let validated!: ReturnType<typeof validatePromoterBatchSelection>;

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: null, action: 'ISSUE_PROMOTER_PAYOUT' },
      () => {
        if (!isCalendarDate(params.issueDate)) {
          throw new DomainComplianceError('ERR_INVALID_DATE', 'SDC', null, {}, 'تاريخ إصدار أداة صرف المرقي غير صالح.');
        }

        const recon = this.computeCurrentReconciliation('SDC');
        if (recon.isDeficit) {
          throw new DomainComplianceError(
            'ERR_SDC_DEFICIT_DISBURSEMENT_FROZEN',
            'SDC',
            null,
            { discrepancyCentimes: recon.discrepancyCentimes },
            'حساب SDC في حالة عجز غير مفسَّر؛ يُجمّد صرف شيك المرقي حتى مطابقة الخزينة.'
          );
        }

        if (paymentMethod === 'transfer') {
          if (!params.externalRef?.trim()) {
            throw new DomainComplianceError(
              'ERR_TRANSFER_REQUIRES_EXTERNAL_REF',
              'SDC',
              null,
              {},
              'التحويل الصادر للمرقي من SDC يتطلب رقم/مرجع أمر التحويل.'
            );
          }
        } else {
          if (!book) {
            throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', 'SDC', null, {}, 'دفتر صكوك SDC غير موجود.');
          }
          if (book.accountCode !== 'SDC') {
            throw new DomainComplianceError(
              'ERR_CHEQUE_BOOK_WRONG_ACCOUNT',
              'SDC',
              null,
              { bookAccount: book.accountCode },
              'ممنوع استعمال دفتر OPN لصرف مستحق مرقٍ من ودائع SDC.'
            );
          }
          validateOutgoingChequeFromBook(book, 'SDC', book.nextExpectedNumber);
        }

        let targetDepositIds: number[] = [];
        if (params.batchId) {
          if (!existingBatch) {
            throw new DomainComplianceError('ERR_SDC_PROMOTER_PAYOUT_INVALID', 'SDC', null, {}, 'دفعة المرقي غير موجودة.');
          }
          if (existingBatch.status !== 'draft') {
            throw new DomainComplianceError(
              'ERR_PROMOTER_BATCH_LOCKED',
              'SDC',
              null,
              { batchId: params.batchId, status: existingBatch.status },
              'هذه الدفعة لم تعد مسودة ولا يمكن إعادة تحرير شيك لها.'
            );
          }
          targetDepositIds = this.db
            .all<{ deposit_id: number }>(`SELECT deposit_id FROM promoter_payout_batch_items WHERE batch_id = ? ORDER BY id`, [
              params.batchId,
            ])
            .map((r) => r.deposit_id);
        } else {
          targetDepositIds = params.depositIds ?? [];
        }

        const rawCandidates = this.queryRawPromoterCandidates({ depositIds: targetDepositIds });
        if (rawCandidates.length !== new Set(targetDepositIds).size) {
          throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, {}, 'إحدى الودائع غير موجودة.');
        }

        validated = validatePromoterBatchSelection({
          promoterPartyId: effectivePromoterPartyId,
          promoterPartyType: (promoter?.party_type as 'natural' | 'legal' | null) ?? null,
          deposits: rawCandidates,
          currentBatchId: params.batchId ?? null,
        });
      },
      () => {
        let activeBatchId = params.batchId ?? null;
        let batchRef = existingBatch ? String(existingBatch.batch_ref) : '';

        if (!activeBatchId) {
          batchRef = params.batchRef?.trim() || `PROM-LOT-${effectivePromoterPartyId}-${Date.now()}`;
          const bRes = this.db.run(
            `INSERT INTO promoter_payout_batches (
               batch_ref, promoter_party_id, total_amount_centimes, status, notes, operator_name
             ) VALUES (?, ?, ?, 'draft', ?, ?)`,
            [batchRef, effectivePromoterPartyId, validated.totalAmountCentimes, params.notes?.trim() || null, params.operatorName]
          );
          activeBatchId = bRes.lastInsertRowid;
          for (const row of validated.annexRows) {
            this.db.run(
              `INSERT INTO promoter_payout_batch_items (batch_id, deposit_id, dossier_id, project_id, amount_centimes)
               VALUES (?, ?, ?, ?, ?)`,
              [activeBatchId, row.depositId, row.dossierId || null, row.projectId, row.amountCentimes]
            );
          }
        }

        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';
        const promoterName = promoter!.full_name;
        let instrumentId: number;
        let docRef: string;

        if (paymentMethod === 'transfer') {
          const trRef = params.externalRef!.trim();
          const instRes = this.db.run(
            `INSERT INTO instruments (
              internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
              sdc_deposit_id, promoter_batch_id, book_id, cheque_number_int, instrument_number, external_ref,
              drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
            ) VALUES (?, 'SDC', 'out', 'transfer', 'PROMOTER_PAYOUT', NULL, ?, NULL, ?, NULL, NULL, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
            [
              `SDC-PROM-TR-${activeBatchId}-${Date.now()}`,
              effectivePromoterPartyId,
              activeBatchId,
              trRef,
              trRef,
              officeName,
              promoterName,
              validated.totalAmountCentimes,
              params.issueDate,
              params.operatorName,
            ]
          );
          instrumentId = instRes.lastInsertRowid;
          docRef = `VIR-SDC-PROM-${trRef}`;
        } else {
          const curBook = this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId)!;
          const num = curBook.nextExpectedNumber;
          const instRes = this.db.run(
            `INSERT INTO instruments (
              internal_ref, account_code, direction, kind, sdc_role, dossier_id, party_id,
              sdc_deposit_id, promoter_batch_id, book_id, cheque_number_int, instrument_number,
              drawer_bank, drawer_name, payee_name, amount_centimes, issue_date, status, operator_name
            ) VALUES (?, 'SDC', 'out', 'personal_cheque', 'PROMOTER_PAYOUT', NULL, ?, NULL, ?, ?, ?, ?, 'خزينة الولاية — SDC', ?, ?, ?, ?, 'clearing', ?)`,
            [
              `SDC-PROM-${activeBatchId}-${num}`,
              effectivePromoterPartyId,
              activeBatchId,
              params.sdcChequeBookId,
              num,
              String(num),
              officeName,
              promoterName,
              validated.totalAmountCentimes,
              params.issueDate,
              params.operatorName,
            ]
          );
          instrumentId = instRes.lastInsertRowid;
          docRef = `CHQ-SDC-${num}`;
        }

        const entryId = this.insertJournalEntryRaw({
          accountCode: 'SDC',
          entryDate: params.issueDate,
          entryType: 'SDC_PROMOTER_PAYOUT',
          debitAccount: 'SDC_CLIENT_DEPOSITS',
          creditAccount: 'SDC_TREASURY',
          amountCentimes: validated.totalAmountCentimes,
          dossierId: null,
          instrumentId,
          documentRef: `${docRef} | ${batchRef}`,
          description: `صرف شيك/تحويل مرقي موحّد لأمر ${promoterName} (${validated.annexRows.length} وديعة مرصودة)`,
          operatorName: params.operatorName,
        });

        this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, instrumentId]);
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
          [instrumentId, `دفعة مرقي موحدة ${batchRef} (${validated.annexRows.length} ودائع)`, params.operatorName]
        );

        this.db.run(
          `UPDATE promoter_payout_batches
           SET status = 'issued',
               payment_method = ?,
               instrument_id = ?,
               external_ref = ?,
               issue_date = ?,
               issued_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`,
          [paymentMethod, instrumentId, params.externalRef?.trim() || null, params.issueDate, activeBatchId]
        );

        for (const row of validated.annexRows) {
          this.db.run(`UPDATE sdc_deposits SET status = 'disbursed' WHERE id = ?`, [row.depositId]);
        }

        return {
          batchId: activeBatchId,
          instrumentId,
          entryId,
          totalAmountCentimes: validated.totalAmountCentimes,
          annexRows: validated.annexRows,
        };
      }
    );
  }

  public getPromoterBatches(promoterPartyId?: number): Array<{
    id: number;
    batchRef: string;
    promoterPartyId: number;
    promoterName: string;
    rcNumber: string | null;
    nif: string | null;
    promoterRegNumber: string | null;
    totalAmountCentimes: Centimes;
    status: 'draft' | 'issued' | 'paid' | 'cancelled';
    paymentMethod: 'cheque' | 'transfer' | null;
    instrumentId: number | null;
    instrumentNumber: string | null;
    instrumentStatus: InstrumentStatus | null;
    externalRef: string | null;
    issueDate: string | null;
    clearanceDate: string | null;
    notes: string | null;
    operatorName: string;
    createdAt: string;
    issuedAt: string | null;
    paidAt: string | null;
    cancelledAt: string | null;
    annexRows: PromoterBatchAnnexRow[];
  }> {
    const sql = promoterPartyId
      ? `SELECT pb.*, p.full_name AS promoter_name, p.rc_number, p.nif, p.promoter_reg_number,
                inst.instrument_number, inst.status AS instrument_status, inst.clearance_date
         FROM promoter_payout_batches pb
         JOIN parties p ON p.id = pb.promoter_party_id
         LEFT JOIN instruments inst ON inst.id = pb.instrument_id
         WHERE pb.promoter_party_id = ?
         ORDER BY pb.id DESC`
      : `SELECT pb.*, p.full_name AS promoter_name, p.rc_number, p.nif, p.promoter_reg_number,
                inst.instrument_number, inst.status AS instrument_status, inst.clearance_date
         FROM promoter_payout_batches pb
         JOIN parties p ON p.id = pb.promoter_party_id
         LEFT JOIN instruments inst ON inst.id = pb.instrument_id
         ORDER BY pb.id DESC`;
    const rows = promoterPartyId
      ? this.db.all<Record<string, unknown>>(sql, [promoterPartyId])
      : this.db.all<Record<string, unknown>>(sql);

    return rows.map((r) => {
      const batchId = Number(r.id);
      const annexRows = this.db
        .all<Record<string, unknown>>(
          `SELECT pbi.deposit_id, pbi.dossier_id, pbi.project_id, pbi.amount_centimes,
                  COALESCE(dos.dossier_number, '—') AS dossier_number,
                  p_payer.full_name AS payer_name,
                  inc.drawer_bank,
                  pp.project_name, pp.project_ref,
                  tsl.bank_reference AS incoming_statement_ref,
                  tsl.line_date AS incoming_statement_date
           FROM promoter_payout_batch_items pbi
           JOIN sdc_deposits d ON d.id = pbi.deposit_id
           JOIN parties p_payer ON p_payer.id = COALESCE(d.payer_party_id, d.party_id)
           JOIN instruments inc ON inc.id = d.incoming_instrument_id
           LEFT JOIN dossiers dos ON dos.id = pbi.dossier_id
           LEFT JOIN promoter_projects pp ON pp.id = pbi.project_id
           LEFT JOIN treasury_statement_lines tsl ON tsl.id = d.matched_statement_line_id
           WHERE pbi.batch_id = ?
           ORDER BY pbi.id ASC`,
          [batchId]
        )
        .map((item) => ({
          depositId: Number(item.deposit_id),
          dossierId: item.dossier_id ? Number(item.dossier_id) : 0,
          dossierNumber: String(item.dossier_number),
          payerName: String(item.payer_name),
          drawerBank: item.drawer_bank ? String(item.drawer_bank) : null,
          projectId: item.project_id ? Number(item.project_id) : null,
          projectName: item.project_name ? String(item.project_name) : null,
          projectRef: item.project_ref ? String(item.project_ref) : null,
          incomingStatementRef: item.incoming_statement_ref ? String(item.incoming_statement_ref) : null,
          incomingStatementDate: item.incoming_statement_date ? String(item.incoming_statement_date) : null,
          amountCentimes: Number(item.amount_centimes),
        }));

      return {
        id: batchId,
        batchRef: String(r.batch_ref),
        promoterPartyId: Number(r.promoter_party_id),
        promoterName: String(r.promoter_name),
        rcNumber: r.rc_number ? String(r.rc_number) : null,
        nif: r.nif ? String(r.nif) : null,
        promoterRegNumber: r.promoter_reg_number ? String(r.promoter_reg_number) : null,
        totalAmountCentimes: Number(r.total_amount_centimes),
        status: r.status as 'draft' | 'issued' | 'paid' | 'cancelled',
        paymentMethod: r.payment_method ? (r.payment_method as 'cheque' | 'transfer') : null,
        instrumentId: r.instrument_id ? Number(r.instrument_id) : null,
        instrumentNumber: r.instrument_number ? String(r.instrument_number) : null,
        instrumentStatus: r.instrument_status ? (r.instrument_status as InstrumentStatus) : null,
        externalRef: r.external_ref ? String(r.external_ref) : null,
        issueDate: r.issue_date ? String(r.issue_date) : null,
        clearanceDate: r.clearance_date ? String(r.clearance_date) : null,
        notes: r.notes ? String(r.notes) : null,
        operatorName: String(r.operator_name),
        createdAt: String(r.created_at),
        issuedAt: r.issued_at ? String(r.issued_at) : null,
        paidAt: r.paid_at ? String(r.paid_at) : null,
        cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null,
        annexRows,
      };
    });
  }
}
