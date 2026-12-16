import { isCalendarDate } from '../../domain/date';
import { ChequeBookRecord, findStubGaps, validateNewChequeBook, validateOutgoingChequeFromBook } from '../../domain/chequeBook';
import {
  assertDossierCanClose,
  DossierDeadlineAlert,
  DossierStatus,
  DossierType,
  evaluateDossierDeadlines,
  PartyInput,
  validatePartyInput,
} from '../../domain/dossiers';
import { AccountCode, DomainComplianceError } from '../../domain/errors';
import {
  ChequeDeadlineInfo,
  computeChequePresentationDeadline,
  formatOpnIntakeNote,
  InstrumentDirection,
  InstrumentKind,
  InstrumentStatus,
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
  SdcSettlementComputation,
  TaxClearanceDocInput,
} from '../../domain/sdcSettlement';
import { normalizeStatementRows, RawStatementRow, StatementLineRecord, validateStatementLineMatch } from '../../domain/statements';
import { DisabledFeatureKey, invokeDisabledStub } from '../../domain/stubs';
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
          `INSERT INTO parties (party_type, is_resident, full_name, birth_date, address, nin, passport_or_foreign_id, rc_number, nif, beneficial_owner_name, beneficial_owner_declared_at, id_doc_ref)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

  /** The legacy deposit status is set on issuance; it is not proof of payment. */
  private areSettlementChequesConfirmed(depositId: number): boolean {
    const settlement = this.db.get<{ tax_cheque_id: number | null; refund_cheque_id: number | null;
      tax_debt_paid_centimes: number; client_refund_centimes: number }>(
      `SELECT tax_cheque_id, refund_cheque_id, tax_debt_paid_centimes, client_refund_centimes
       FROM sdc_settlements WHERE deposit_id = ?`, [depositId]
    );
    if (!settlement) return false;
    const checks = [
      { id: settlement.tax_cheque_id, amount: settlement.tax_debt_paid_centimes, role: 'TAX_DEBT' },
      { id: settlement.refund_cheque_id, amount: settlement.client_refund_centimes, role: 'CLIENT_REFUND' },
    ];
    if (checks.some((c) => !Number.isSafeInteger(c.amount) || c.amount < 0 ||
      (c.amount === 0 ? c.id !== null : c.id === null))) return false;
    const active = checks.filter((c) => c.amount > 0);
    if (active.length === 0 || new Set(active.map((c) => c.id)).size !== active.length) return false;
    return active.every((c) => Boolean(this.db.get(
      `SELECT i.id FROM instruments i
       JOIN journal_entries j ON j.id = i.posted_entry_id AND j.instrument_id = i.id
         AND j.account_code = i.account_code AND j.amount_centimes = i.amount_centimes
       WHERE i.id = ? AND i.sdc_deposit_id = ? AND i.account_code = 'SDC'
         AND i.sdc_role = ? AND i.amount_centimes = ?
         AND i.direction = 'out' AND i.status = 'cleared' AND i.clearance_date IS NOT NULL
         AND EXISTS (SELECT 1 FROM treasury_statement_lines l
           WHERE l.account_code = i.account_code AND l.direction = 'debit'
             AND l.amount_centimes = i.amount_centimes AND l.line_date = i.clearance_date
             AND l.matched_journal_entry_id = i.posted_entry_id)`, [c.id, depositId, c.role, c.amount]
    )));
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

  public recordIncomingInstrument(params: {
    accountCode: AccountCode;
    kind: InstrumentKind;
    dossierId?: number | null;
    partyId: number;
    sdcDepositKind?: string;
    opnIntakeTarget?: OpnIntakeTarget;
    opnReceiptRef?: string | null;
    instrumentNumber: string;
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
    operatorName: string;
  }): { instrumentId: number; sdcDepositId: number | null } {
    const tariff = this.getTariffVersion();
    const dossier = params.dossierId
      ? this.db.get<{ dossier_type: DossierType }>(`SELECT dossier_type FROM dossiers WHERE id = ?`, [params.dossierId])
      : undefined;

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: params.accountCode, dossierId: params.dossierId ?? null, action: 'RECORD_INCOMING_INSTRUMENT' },
      () => {
        if (!params.instrumentNumber.trim() || !params.drawerName.trim() || !params.payeeName.trim() || !isCalendarDate(params.issueDate)) {
          throw new DomainComplianceError('ERR_INCOMING_INSTRUMENT_INCOMPLETE', params.accountCode, params.dossierId ?? null, {}, 'رقم وسيلة الدفع والدافع والمستفيد وتاريخ الإصدار الصحيح إلزامية.');
        }
        assertDualAccountsAndBooksReady(
          this.getTreasuryAccounts(),
          this.getChequeBooks().map((b) => b.accountCode)
        );
        validateIncomingInstrument({
          accountCode: params.accountCode,
          kind: params.kind,
          dossierId: params.dossierId ?? null,
          dossierType: dossier?.dossier_type ?? null,
          amountCentimes: params.amountCentimes,
          isMixedDepositAndFee: params.isMixedDepositAndFee,
          isForeignCurrency: params.isForeignCurrency,
          isEndorsedToThirdParty: params.isEndorsedToThirdParty,
          cashCeilingCentimes: tariff.cashCeilingCentimes,
        });
        if (params.accountCode === 'SDC') {
          assertSdcDepositKindAllowedInV1(params.sdcDepositKind ?? 'contract_deposit');
        }
      },
      () => {
        const internalRef = `${params.accountCode}-IN-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        const initialStatus: InstrumentStatus = params.markInHandImmediately ? 'in_hand' : 'recorded';
        const res = this.db.run(
          `INSERT INTO instruments (
            internal_ref, account_code, direction, kind, dossier_id, party_id,
            instrument_number, drawer_bank, drawer_name, payee_name, origin_zone,
            amount_centimes, issue_date, receipt_date, status, operator_name
          ) VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            internalRef,
            params.accountCode,
            params.kind,
            params.dossierId ?? null,
            params.partyId,
            params.instrumentNumber.trim(),
            params.drawerBank?.trim() || null,
            params.drawerName.trim(),
            params.payeeName.trim(),
            params.originZone ?? 'DZ',
            params.amountCentimes,
            params.issueDate,
            params.markInHandImmediately ? params.issueDate : null,
            initialStatus,
            params.operatorName,
          ]
        );
        const instrumentId = res.lastInsertRowid;
        const initialActionNote =
          params.accountCode === 'OPN'
            ? formatOpnIntakeNote(params.opnIntakeTarget ?? 'OPN_TAX_PROVISIONS', params.opnReceiptRef)
            : 'تسجيل وسيلة دفع واردة';
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, ?, ?, ?)`,
          [instrumentId, initialStatus, initialActionNote, params.operatorName]
        );

        let sdcDepositId: number | null = null;
        if (params.accountCode === 'SDC') {
          const unmet = params.dossierId
            ? this.db.get<{ cnt: number }>(
                `SELECT COUNT(*) AS cnt FROM dossier_release_conditions WHERE dossier_id = ? AND is_met = 0`,
                [params.dossierId]
              )?.cnt ?? 0
            : 0;
          const depRes = this.db.run(
            `INSERT INTO sdc_deposits (dossier_id, party_id, deposit_kind, incoming_instrument_id, amount_centimes, status, release_condition_met, operator_name)
             VALUES (?, ?, ?, ?, ?, 'pending_clearance', ?, ?)`,
            [
              params.dossierId ?? null,
              params.partyId,
              params.sdcDepositKind ?? 'contract_deposit',
              instrumentId,
              params.amountCentimes,
              unmet === 0 ? 1 : 0,
              params.operatorName,
            ]
          );
          sdcDepositId = depRes.lastInsertRowid;
        }
        return { instrumentId, sdcDepositId };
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
          throw new DomainComplianceError('ERR_EMPTY_DEPOSIT_SLIP', params.accountCode, null, {}, 'يجب اختيار صك واحد على الأقل لقسيمة الإيداع.');
        }
        if (new Set(params.instrumentIds).size !== params.instrumentIds.length) {
          throw new DomainComplianceError('ERR_DUPLICATE_INSTRUMENT_IN_SLIP', params.accountCode, null, {}, 'لا يمكن إدراج الصك نفسه مرتين في قسيمة واحدة.');
        }
        for (const id of params.instrumentIds) {
          const inst = this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [id]);
          if (!inst) throw new DomainComplianceError('ERR_INSTRUMENT_NOT_FOUND', params.accountCode, null, { id }, 'الصك غير موجود.');
          if (inst.account_code !== params.accountCode) {
            throw new DomainComplianceError(
              'ERR_DEPOSIT_SLIP_WRONG_ACCOUNT',
              params.accountCode,
              null,
              { instrumentAccount: inst.account_code, slipAccount: params.accountCode },
              `ممنوع إيداع صك ${inst.account_code} بقسيمة حساب ${params.accountCode}.`
            );
          }
          if (!isCalendarDate(String(inst.issue_date)) || params.depositedAt < String(inst.issue_date)) {
            throw new DomainComplianceError('ERR_DEPOSIT_BEFORE_ISSUE', params.accountCode, inst.dossier_id ? Number(inst.dossier_id) : null,
              { instrumentId: id }, 'تاريخ الإيداع لا يمكن أن يسبق تاريخ إصدار الصك الصحيح.');
          }
          validateInstrumentTransition({
            accountCode: params.accountCode,
            direction: 'in',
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
            description: `إيداع قيد التحصيل (${params.accountCode}) — صك ${inst.instrument_number}${receiptSuffix}`,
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
        if (!inst) throw new DomainComplianceError('ERR_INSTRUMENT_NOT_FOUND', null, null, {}, 'الصك غير موجود.');
        validateInstrumentTransition({
          accountCode: inst.account_code as AccountCode,
          direction: inst.direction as InstrumentDirection,
          fromStatus: inst.status as InstrumentStatus,
          toStatus: params.toStatus,
          depositSlipId: inst.deposit_slip_id ? Number(inst.deposit_slip_id) : null,
          reason: params.reason ?? null,
        });
      },
      () => {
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
        if (!isCalendarDate(line.lineDate) || !isCalendarDate(issueDate) || line.lineDate < issueDate ||
            (instRow.direction === 'in' && (!depositDate || !isCalendarDate(depositDate) || line.lineDate < depositDate))) {
          throw new DomainComplianceError('ERR_STATEMENT_MATCH_INVALID_CHRONOLOGY', line.accountCode, null,
            { instrumentId: params.instrumentId, lineDate: line.lineDate, issueDate, depositDate },
            'تاريخ كشف الحساب لا يمكن أن يسبق إصدار الصك أو إيداع الصك الوارد.');
        }
        const slip = instRow.deposit_slip_id
          ? this.db.get<{ account_code: AccountCode }>('SELECT account_code FROM deposit_slips WHERE id = ?', [instRow.deposit_slip_id])
          : undefined;
        validateInstrumentTransition({
          accountCode: line.accountCode,
          direction: instRow.direction as InstrumentDirection,
          fromStatus: instRow.status as InstrumentStatus,
          toStatus: 'cleared',
          depositSlipId: instRow.deposit_slip_id ? Number(instRow.deposit_slip_id) : null,
          depositSlipAccountCode: slip?.account_code ?? null,
          postedEntryId: instRow.posted_entry_id ? Number(instRow.posted_entry_id) : null,
          matchedStatementLineAccountCode: line.accountCode,
          clearanceDate: line.lineDate,
        });
        if (instRow.direction === 'in' && line.direction !== 'credit') {
          throw new DomainComplianceError('ERR_STATEMENT_DIRECTION_MISMATCH', line.accountCode, null, {}, 'الصك الوارد يطابق سطراً دائناً فقط.');
        }
        if (instRow.direction === 'out' && line.direction !== 'debit') {
          throw new DomainComplianceError('ERR_STATEMENT_DIRECTION_MISMATCH', line.accountCode, null, {}, 'الصك الصادر يطابق سطراً مديناً فقط.');
        }
      },
      () => {
        const accountCode = lineRow!.account_code as AccountCode;
        const direction = instRow!.direction as InstrumentDirection;
        const amountCentimes = Number(instRow!.amount_centimes);
        const lineDate = String(lineRow!.line_date);
        const bankRef = String(lineRow!.bank_reference);
        const dossierId = instRow!.dossier_id ? Number(instRow!.dossier_id) : null;

        let entryId: number;
        if (direction === 'in') {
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
            throw new DomainComplianceError('ERR_OUTGOING_MISSING_POSTED_ENTRY', accountCode, dossierId, {}, 'الصك الصادر بلا قيد مرحّل.');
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
    sdcChequeBookId: number;
    issueDate: string;
    operatorName: string;
  }): { settlementId: number; computation: SdcSettlementComputation; taxChequeId: number | null; refundChequeId: number | null } {
    const dep = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_deposits WHERE id = ?`, [params.depositId]);
    const taxDoc = this.db.get<Record<string, unknown>>(`SELECT * FROM tax_clearance_docs WHERE deposit_id = ?`, [params.depositId]);
    const incoming = dep
      ? this.db.get<Record<string, unknown>>(`SELECT * FROM instruments WHERE id = ?`, [Number(dep.incoming_instrument_id)])
      : undefined;
    const party = dep ? this.db.get<{ full_name: string }>(`SELECT full_name FROM parties WHERE id = ?`, [Number(dep.party_id)]) : undefined;
    const book = this.getChequeBooks().find((b) => b.id === params.sdcChequeBookId);

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: dep?.dossier_id ? Number(dep.dossier_id) : null, action: 'EXECUTE_SDC_SETTLEMENT' },
      () => {
        if (!dep) throw new DomainComplianceError('ERR_DEPOSIT_NOT_FOUND', 'SDC', null, {}, 'الوديعة غير موجودة.');
        if (!book) throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', 'SDC', null, {}, 'دفتر صكوك SDC غير موجود.');
        if (book.accountCode !== 'SDC') {
          throw new DomainComplianceError('ERR_CHEQUE_BOOK_WRONG_ACCOUNT', 'SDC', null, { bookAccount: book.accountCode }, 'ممنوع استعمال دفتر OPN لتسوية وديعة SDC.');
        }

        const calc = computeSdcSettlement({
          depositId: params.depositId,
          depositStatus: dep.status as 'pending_clearance' | 'suspended' | 'tax_verified' | 'settled',
          incomingCleared: incoming?.status === 'cleared',
          hasPostedEntry: Boolean(incoming?.posted_entry_id),
          releaseConditionMet: Number(dep.release_condition_met) === 1,
          depositAmountCentimes: Number(dep.amount_centimes),
          taxDoc: taxDoc
            ? {
                taxOfficeName: String(taxDoc.tax_office_name),
                documentRef: String(taxDoc.document_ref),
                issuedDate: String(taxDoc.issued_date),
                hasDebt: Number(taxDoc.has_debt) === 1,
                verifiedDebtCentimes: Number(taxDoc.verified_debt_centimes),
              }
            : null,
        });

        let expectedNext = book.nextExpectedNumber;
        if (calc.issueTaxCheque) {
          validateOutgoingChequeFromBook({ ...book, nextExpectedNumber: expectedNext }, 'SDC', expectedNext);
          expectedNext += 1;
        }
        if (calc.issueRefundCheque) {
          validateOutgoingChequeFromBook({ ...book, nextExpectedNumber: expectedNext }, 'SDC', expectedNext);
        }
      },
      () => {
        const calc = computeSdcSettlement({
          depositId: params.depositId,
          depositStatus: dep!.status as 'tax_verified',
          incomingCleared: true,
          hasPostedEntry: true,
          releaseConditionMet: true,
          depositAmountCentimes: Number(dep!.amount_centimes),
          taxDoc: {
            taxOfficeName: String(taxDoc!.tax_office_name),
            documentRef: String(taxDoc!.document_ref),
            issuedDate: String(taxDoc!.issued_date),
            hasDebt: Number(taxDoc!.has_debt) === 1,
            verifiedDebtCentimes: Number(taxDoc!.verified_debt_centimes),
          },
        });

        let taxChequeId: number | null = null;
        let refundChequeId: number | null = null;
        const dossierId = dep!.dossier_id ? Number(dep!.dossier_id) : null;
        const partyId = Number(dep!.party_id);
        const taxDocId = Number(taxDoc!.id);

        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';

        if (calc.issueTaxCheque) {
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
              partyId,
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
            [taxChequeId, `تسوية دين قباضة الضرائب — وثيقة ${taxDoc!.document_ref}`, params.operatorName]
          );
        }

        if (calc.issueRefundCheque) {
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
              partyId,
              params.depositId,
              taxDocId,
              params.sdcChequeBookId,
              num,
              String(num),
              officeName,
              party!.full_name,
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
            description: `صك رد باقي الوديعة للزبون ${party!.full_name}`,
            operatorName: params.operatorName,
          });
          this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, refundChequeId]);
          this.db.run(
            `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
            [refundChequeId, `رد باقي الوديعة للزبون`, params.operatorName]
          );
        }

        const setRes = this.db.run(
          `INSERT INTO sdc_settlements (
            deposit_id, tax_clearance_doc_id, deposit_amount_centimes, verified_debt_centimes,
            tax_debt_paid_centimes, client_refund_centimes, unpaid_client_debt_centimes,
            tax_cheque_id, refund_cheque_id, operator_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            params.depositId,
            taxDocId,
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
    opnChequeBookId: number;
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
    const book = this.getChequeBooks().find((b) => b.id === params.opnChequeBookId);
    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'OPN', dossierId: params.dossierId ?? null, action: `ISSUE_OPN_${params.opnRole}` },
      () => {
        if (!book) throw new DomainComplianceError('ERR_CHEQUE_BOOK_NOT_FOUND', 'OPN', null, {}, 'دفتر صكوك OPN غير موجود.');
        validateOutgoingChequeFromBook(book, 'OPN', book.nextExpectedNumber);
        if (params.opnRole === 'OPN_PROVISION_REFUND' && !params.dossierId) {
          throw new DomainComplianceError('ERR_OPN_REFUND_REQUIRES_DOSSIER', 'OPN', null, {}, 'استرداد OPN_PROVISION_REFUND يتطلب ربطه بالملف.');
        }
      },
      () => {
        const curBook = this.getChequeBooks().find((b) => b.id === params.opnChequeBookId)!;
        const num = curBook.nextExpectedNumber;
        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';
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
        const instrumentId = chqRes.lastInsertRowid;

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
          documentRef: params.supportingDocRef,
          description: `${params.opnRole} — ${params.payeeName}`,
          operatorName: params.operatorName,
        });

        this.db.run(`UPDATE instruments SET posted_entry_id = ? WHERE id = ?`, [entryId, instrumentId]);
        this.db.run(
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, NULL, 'clearing', ?, ?)`,
          [instrumentId, `${params.opnRole} — ${params.supportingDocRef}`, params.operatorName]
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
    depositKind: SdcDepositKind;
    operatorName: string;
  }): number {
    const item = this.db.get<Record<string, unknown>>(`SELECT * FROM unallocated_sdc_items WHERE id = ?`, [params.unallocatedId]);
    const line = item
      ? this.db.get<Record<string, unknown>>(`SELECT * FROM treasury_statement_lines WHERE id = ?`, [Number(item.statement_line_id)])
      : undefined;
    const party = this.db.get<{ full_name: string }>(`SELECT full_name FROM parties WHERE id = ?`, [params.partyId]);

    return runGuardedMutation(
      this.db,
      { operatorName: params.operatorName, accountCode: 'SDC', dossierId: params.dossierId, action: 'ATTRIBUTE_UNALLOCATED_SDC' },
      () => {
        assertSdcDepositKindAllowedInV1(params.depositKind);
        if (!item || !line) throw new DomainComplianceError('ERR_UNALLOCATED_NOT_FOUND', 'SDC', null, {}, 'البند غير المخصص غير موجود.');
        if (item.status !== 'open') throw new DomainComplianceError('ERR_UNALLOCATED_ALREADY_ATTRIBUTED', 'SDC', null, {}, 'البند مخصص مسبقاً.');
        if (!party) throw new DomainComplianceError('ERR_PARTY_NOT_FOUND', 'SDC', null, {}, 'الطرف غير موجود.');
      },
      () => {
        const lineId = Number(item!.statement_line_id);
        const amount = Number(item!.amount_centimes);
        const bankRef = String(line!.bank_reference);
        const lineDate = String(line!.line_date);
        const officeName = this.getOfficeConfig()?.notaryName ?? 'الموثق';

        const slipRes = this.db.run(
          `INSERT INTO deposit_slips (slip_number, account_code, deposited_at, operator_name, notes) VALUES (?, 'SDC', ?, ?, ?)`,
          [`ATTR-${bankRef}`, lineDate, params.operatorName, 'تخصيص وديعة غير منسوبة في كشف SDC']
        );

        const instRes = this.db.run(
          `INSERT INTO instruments (
            internal_ref, account_code, direction, kind, dossier_id, party_id,
            instrument_number, drawer_name, payee_name, amount_centimes, issue_date,
            deposit_slip_id, deposit_date, status, operator_name
          ) VALUES (?, 'SDC', 'in', 'transfer', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'deposited', ?)`,
          [
            `SDC-ATTR-${lineId}-${Date.now()}`,
            params.dossierId,
            params.partyId,
            bankRef,
            party!.full_name,
            officeName,
            amount,
            lineDate,
            slipRes.lastInsertRowid,
            lineDate,
            params.operatorName,
          ]
        );
        const instrumentId = instRes.lastInsertRowid;

        const entryId = this.insertJournalEntryRaw({
          accountCode: 'SDC',
          entryDate: lineDate,
          entryType: 'SDC_INCOMING_CLEARED',
          debitAccount: 'SDC_TREASURY',
          creditAccount: 'SDC_CLIENT_DEPOSITS',
          amountCentimes: amount,
          dossierId: params.dossierId,
          instrumentId,
          documentRef: bankRef,
          description: `تخصيص تحويل SDC غير منسوب (${bankRef})`,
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
          `INSERT INTO instrument_events (instrument_id, from_status, to_status, action_note, operator_name) VALUES (?, 'deposited', 'cleared', ?, ?)`,
          [instrumentId, `نسبة وديعة من كشف SDC (${bankRef})`, params.operatorName]
        );

        const depRes = this.db.run(
          `INSERT INTO sdc_deposits (dossier_id, party_id, deposit_kind, incoming_instrument_id, matched_statement_line_id, amount_centimes, status, release_condition_met, operator_name)
           VALUES (?, ?, ?, ?, ?, ?, 'suspended', 1, ?)`,
          [params.dossierId, params.partyId, params.depositKind, instrumentId, lineId, amount, params.operatorName]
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
          i.status as InstrumentStatus
        ),
      }));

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

    const configTodoWarnings: string[] = [];
    if (tariff.tvaIsConfigTodo) configTodoWarnings.push('نسبة الرسم على القيمة المضافة (TVA 19%) تنتظر التأكيد من الجريدة الرسمية.');
    if (tariff.cashCeilingIsConfigTodo) configTodoWarnings.push('سقف الدفع النقدي على OPN ينتظر التأكيد من قانون المالية.');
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
    taxClearanceDocId: number | null;
    bookId: number | null;
    chequeNumberInt: number | null;
    instrumentNumber: string;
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
      return {
        id: Number(r.id),
        internalRef: String(r.internal_ref),
        accountCode: r.account_code as AccountCode,
        direction: r.direction as InstrumentDirection,
        kind: r.kind as InstrumentKind,
        sdcRole: r.sdc_role ? (r.sdc_role as SdcOutgoingRole) : null,
        opnRole: r.opn_role ? (r.opn_role as OpnOutgoingRole) : null,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        partyId: r.party_id ? Number(r.party_id) : null,
        sdcDepositId: r.sdc_deposit_id ? Number(r.sdc_deposit_id) : null,
        taxClearanceDocId: r.tax_clearance_doc_id ? Number(r.tax_clearance_doc_id) : null,
        bookId: r.book_id ? Number(r.book_id) : null,
        chequeNumberInt: r.cheque_number_int ? Number(r.cheque_number_int) : null,
        instrumentNumber: String(r.instrument_number),
        drawerBank: r.drawer_bank ? String(r.drawer_bank) : null,
        drawerName: String(r.drawer_name),
        payeeName: String(r.payee_name),
        originZone: (r.origin_zone as OriginZone) ?? 'DZ',
        amountCentimes: Number(r.amount_centimes),
        issueDate: String(r.issue_date),
        depositSlipId: r.deposit_slip_id ? Number(r.deposit_slip_id) : null,
        depositDate: r.deposit_date ? String(r.deposit_date) : null,
        clearanceDate: r.clearance_date ? String(r.clearance_date) : null,
        status: r.status as InstrumentStatus,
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
    depositKind: SdcDepositKind;
    incomingInstrumentId: number;
    incomingStatus: InstrumentStatus;
    amountCentimes: Centimes;
    status: 'pending_clearance' | 'suspended' | 'tax_verified' | 'settled';
    releaseConditionMet: boolean;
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
      `SELECT d.*, p.full_name AS party_name, dos.dossier_number, i.status AS incoming_status
       FROM sdc_deposits d
       JOIN parties p ON p.id = d.party_id
       LEFT JOIN dossiers dos ON dos.id = d.dossier_id
       JOIN instruments i ON i.id = d.incoming_instrument_id
       ORDER BY d.id DESC`
    );
    return rows.map((r) => {
      const id = Number(r.id);
      const td = this.db.get<Record<string, unknown>>(`SELECT * FROM tax_clearance_docs WHERE deposit_id = ?`, [id]);
      const st = this.db.get<Record<string, unknown>>(`SELECT * FROM sdc_settlements WHERE deposit_id = ?`, [id]);
      return {
        id,
        dossierId: r.dossier_id ? Number(r.dossier_id) : null,
        dossierNumber: r.dossier_number ? String(r.dossier_number) : null,
        partyId: Number(r.party_id),
        partyName: String(r.party_name),
        depositKind: r.deposit_kind as SdcDepositKind,
        incomingInstrumentId: Number(r.incoming_instrument_id),
        incomingStatus: r.incoming_status as InstrumentStatus,
        amountCentimes: Number(r.amount_centimes),
        status: r.status as 'pending_clearance' | 'suspended' | 'tax_verified' | 'settled',
        releaseConditionMet: Number(r.release_condition_met) === 1,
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
        `SELECT COALESCE(SUM(amount_centimes), 0) AS s
         FROM journal_entries
         WHERE account_code = 'OPN' AND entry_type = 'OPN_INCOMING_CLEARED' AND dossier_id = ?`,
        [dossierId]
      )?.s ?? 0;
    const refunded =
      this.db.get<{ s: number }>(
        `SELECT COALESCE(SUM(amount_centimes), 0) AS s
         FROM journal_entries
         WHERE account_code = 'OPN' AND entry_type = 'OPN_PROVISION_REFUND' AND dossier_id = ?`,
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
    eventType: 'RULE_VIOLATION_BLOCKED' | 'CTRF_EXPORT_DECISION' | 'RECONCILIATION_DISCREPANCY' | 'TARIFF_CONFIG_VERIFIED';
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
}
