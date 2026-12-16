-- ============================================================================
-- 0002_triggers.sql — SQLite Enforcement Triggers
-- ============================================================================

-- Rule: Append-only journal (Law 06-02 art. 39, Sec. 10, 12.2 #12)
CREATE TRIGGER IF NOT EXISTS trg_journal_no_update
BEFORE UPDATE ON journal_entries
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_JOURNAL_UPDATE');
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_no_delete
BEFORE DELETE ON journal_entries
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_JOURNAL_DELETE');
END;

-- Rule: Immutable cheque lifecycle audit log (Decision 8, Sec. 6.6)
CREATE TRIGGER IF NOT EXISTS trg_instrument_events_no_update
BEFORE UPDATE ON instrument_events
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_INSTRUMENT_EVENTS');
END;

CREATE TRIGGER IF NOT EXISTS trg_instrument_events_no_delete
BEFORE DELETE ON instrument_events
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_INSTRUMENT_EVENTS');
END;

-- Rule: Immutable violation & compliance log (Law 06-02 art. 42, Sec. 11)
CREATE TRIGGER IF NOT EXISTS trg_compliance_no_update
BEFORE UPDATE ON compliance_attempts
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_COMPLIANCE_LOG');
END;

CREATE TRIGGER IF NOT EXISTS trg_compliance_no_delete
BEFORE DELETE ON compliance_attempts
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_COMPLIANCE_LOG');
END;

-- Rule: Immutable Gazette verification records (Decision 6)
CREATE TRIGGER IF NOT EXISTS trg_tariff_verif_no_update
BEFORE UPDATE ON tariff_verifications
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_TARIFF_VERIFICATION');
END;

CREATE TRIGGER IF NOT EXISTS trg_tariff_verif_no_delete
BEFORE DELETE ON tariff_verifications
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_TARIFF_VERIFICATION');
END;

-- Rule: Rejected/cancelled instruments are never deleted (Sec. 6.3, Sec. 11, Unified Study §3 #6)
CREATE TRIGGER IF NOT EXISTS trg_instruments_no_delete
BEFORE DELETE ON instruments
BEGIN
  SELECT RAISE(ABORT, 'ERR_INSTRUMENT_DELETE_FORBIDDEN');
END;

-- Rule: Immutable tax-status verification documents (Sec. 3.2)
CREATE TRIGGER IF NOT EXISTS trg_tax_clearance_no_update
BEFORE UPDATE ON tax_clearance_docs
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_TAX_CLEARANCE_DOC');
END;

CREATE TRIGGER IF NOT EXISTS trg_tax_clearance_no_delete
BEFORE DELETE ON tax_clearance_docs
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_TAX_CLEARANCE_DOC');
END;

-- Rule: Immutable SDC settlements (Sec. 3.2, 6.5)
CREATE TRIGGER IF NOT EXISTS trg_sdc_settlements_no_update
BEFORE UPDATE ON sdc_settlements
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_SDC_SETTLEMENT');
END;

CREATE TRIGGER IF NOT EXISTS trg_sdc_settlements_no_delete
BEFORE DELETE ON sdc_settlements
BEGIN
  SELECT RAISE(ABORT, 'ERR_IMMUTABLE_SDC_SETTLEMENT');
END;

-- Rule: Both SDC & OPN certificates + cheque books required; entry_type isolated per account
CREATE TRIGGER IF NOT EXISTS trg_journal_insert_guard
BEFORE INSERT ON journal_entries
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM treasury_accounts WHERE code IN ('SDC', 'OPN')) < 2
      THEN RAISE(ABORT, 'ERR_BOTH_ACCOUNTS_MUST_BE_OPENED')
  END;
  SELECT CASE
    WHEN (SELECT COUNT(DISTINCT account_code) FROM cheque_books WHERE account_code IN ('SDC', 'OPN')) < 2
      THEN RAISE(ABORT, 'ERR_BOTH_CHEQUE_BOOKS_REQUIRED')
  END;
  SELECT CASE
    WHEN NEW.account_code = 'SDC'
     AND NEW.entry_type NOT IN ('SDC_INCOMING_RECORDED', 'SDC_INCOMING_CLEARED', 'SDC_INCOMING_REJECTED', 'SDC_TAX_DEBT_PAID', 'SDC_DEPOSIT_REFUND', 'SDC_PROMOTER_PAYOUT', 'REVERSAL')
      THEN RAISE(ABORT, 'ERR_INVALID_ENTRY_TYPE_FOR_SDC')
    WHEN NEW.account_code = 'OPN'
     AND NEW.entry_type NOT IN ('OPN_INCOMING_RECORDED', 'OPN_INCOMING_CLEARED', 'OPN_INCOMING_REJECTED', 'OPN_TAX_PAID', 'OPN_EXPENSE_PAID', 'OPN_PROVISION_REFUND', 'REVERSAL')
      THEN RAISE(ABORT, 'ERR_INVALID_ENTRY_TYPE_FOR_OPN')
  END;
END;

-- Rule: Cheque book serial ranges cannot overlap within the same account
CREATE TRIGGER IF NOT EXISTS trg_cheque_book_no_overlap
BEFORE INSERT ON cheque_books
BEGIN
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM cheque_books
      WHERE account_code = NEW.account_code
        AND NEW.series_from <= series_to
        AND NEW.series_to >= series_from
    ) THEN RAISE(ABORT, 'ERR_CHEQUE_BOOK_SAME_ACCOUNT_OVERLAP')
  END;
END;

-- Rule: Cheque book series and account are immutable once registered
CREATE TRIGGER IF NOT EXISTS trg_cheque_book_no_edit_series
BEFORE UPDATE OF account_code, series_from, series_to ON cheque_books
BEGIN
  SELECT RAISE(ABORT, 'ERR_CHEQUE_BOOK_SERIES_IMMUTABLE');
END;

-- Rule: Instruments setup, Art. 207 cash bans, gap-free stubs, deficit freeze, cleared-only OPN refund cap, SDC gate
CREATE TRIGGER IF NOT EXISTS trg_instrument_insert_guard
BEFORE INSERT ON instruments
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM treasury_accounts WHERE code IN ('SDC', 'OPN')) < 2
      THEN RAISE(ABORT, 'ERR_BOTH_ACCOUNTS_MUST_BE_OPENED')
    WHEN (SELECT COUNT(DISTINCT account_code) FROM cheque_books WHERE account_code IN ('SDC', 'OPN')) < 2
      THEN RAISE(ABORT, 'ERR_BOTH_CHEQUE_BOOKS_REQUIRED')
  END;

  -- Finance Law 2025 Art. 207 + Treasury Instruction 1 (Jan 7, 2025): zero-ceiling hard ban on cash in real estate & vehicle sales
  SELECT CASE
    WHEN NEW.kind = 'cash'
     AND NEW.dossier_id IS NOT NULL
     AND (SELECT dossier_type FROM dossiers WHERE id = NEW.dossier_id) IN ('vente_ancien', 'vente_vehicule', 'vefa')
      THEN RAISE(ABORT, 'ERR_CASH_BANNED_ON_DOSSIER_TYPE')
  END;

  SELECT CASE
    WHEN NEW.direction = 'out' AND NEW.book_id IS NOT NULL AND (
      NEW.cheque_number_int IS NULL
      OR (SELECT status FROM cheque_books WHERE id = NEW.book_id) != 'active'
      OR NEW.cheque_number_int != (SELECT next_expected_number FROM cheque_books WHERE id = NEW.book_id)
      OR NEW.cheque_number_int > (SELECT series_to FROM cheque_books WHERE id = NEW.book_id)
    ) THEN RAISE(ABORT, 'ERR_INVALID_OR_GAPPED_CHEQUE_NUMBER')
  END;

  SELECT CASE
    WHEN NEW.direction = 'out' AND NEW.account_code = 'SDC'
     AND COALESCE((SELECT is_deficit FROM reconciliation_snapshots WHERE account_code = 'SDC' ORDER BY id DESC LIMIT 1), 0) = 1
      THEN RAISE(ABORT, 'ERR_SDC_DEFICIT_DISBURSEMENT_FROZEN')
    WHEN NEW.direction = 'out' AND NEW.account_code = 'OPN'
     AND NEW.opn_role = 'OFFICE_EXPENSE'
     AND COALESCE((SELECT is_deficit FROM reconciliation_snapshots WHERE account_code = 'OPN' ORDER BY id DESC LIMIT 1), 0) = 1
      THEN RAISE(ABORT, 'ERR_OPN_DEFICIT_EXPENSE_FROZEN')
  END;

  -- Critical Bug Fix (§1 #2): OPN_PROVISION_REFUND capped strictly at CLEARED & NON-REVERSED OPN provisions collected for that dossier
  SELECT CASE
    WHEN NEW.account_code = 'OPN' AND NEW.direction = 'out' AND NEW.opn_role = 'OPN_PROVISION_REFUND' AND (
      COALESCE((
        SELECT SUM(amount_centimes) FROM instruments
        WHERE account_code = 'OPN' AND direction = 'out' AND opn_role = 'OPN_PROVISION_REFUND'
          AND dossier_id = NEW.dossier_id AND status NOT IN ('cancelled', 'rejected')
      ), 0) + NEW.amount_centimes
      >
      COALESCE((
        SELECT SUM(j_rec.amount_centimes)
        FROM journal_entries j_rec
        JOIN instruments inst ON inst.id = j_rec.instrument_id
        WHERE j_rec.account_code = 'OPN'
          AND j_rec.dossier_id = NEW.dossier_id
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
          )
      ), 0)
    ) THEN RAISE(ABORT, 'ERR_OPN_REFUND_EXCEEDS_CLEARED_DOSSIER_PROVISIONS')
  END;

  -- SDC single-deposit outgoing disbursement gates (§5 & §6; exempted for consolidated PROMOTER_PAYOUT batches)
  SELECT CASE
    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role != 'PROMOTER_PAYOUT' AND (
      (SELECT deposit_kind FROM sdc_deposits WHERE id = NEW.sdc_deposit_id) = 'arrhes'
    ) THEN RAISE(ABORT, 'ERR_SDC_ARRHES_DISBURSEMENT_DISABLED')
    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role != 'PROMOTER_PAYOUT' AND (
      (SELECT deposit_kind FROM sdc_deposits WHERE id = NEW.sdc_deposit_id) = 'loan_deposit'
    ) THEN RAISE(ABORT, 'ERR_SDC_LOAN_DEPOSIT_LOCKED')
    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role != 'PROMOTER_PAYOUT' AND (
      (SELECT status FROM sdc_deposits WHERE id = NEW.sdc_deposit_id) NOT IN ('tax_verified', 'suspended')
      OR (SELECT release_condition_met FROM sdc_deposits WHERE id = NEW.sdc_deposit_id) != 1
      OR (SELECT status FROM instruments WHERE id = (SELECT incoming_instrument_id FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)) != 'cleared'
      OR (SELECT posted_entry_id FROM instruments WHERE id = (SELECT incoming_instrument_id FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)) IS NULL
    ) THEN RAISE(ABORT, 'ERR_SDC_OUTGOING_REQUIRES_CLEARED_FUNDS_AND_TAX_DOC')
  END;

  -- Consolidated PROMOTER_PAYOUT gates: single legal promoter, cleared green unreserved deposits only, exact sum
  SELECT CASE
    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role = 'PROMOTER_PAYOUT' AND (
      NEW.promoter_batch_id IS NULL
      OR (SELECT status FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id) != 'draft'
      OR (SELECT instrument_id FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id) IS NOT NULL
      OR (SELECT party_type FROM parties WHERE id = (SELECT promoter_party_id FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id)) != 'legal'
      OR NEW.payee_name != (SELECT full_name FROM parties WHERE id = (SELECT promoter_party_id FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id))
      OR (SELECT COUNT(*) FROM promoter_payout_batch_items WHERE batch_id = NEW.promoter_batch_id) = 0
      OR NEW.amount_centimes != (SELECT total_amount_centimes FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id)
      OR NEW.amount_centimes != (SELECT COALESCE(SUM(amount_centimes), 0) FROM promoter_payout_batch_items WHERE batch_id = NEW.promoter_batch_id)
      OR EXISTS (
        SELECT 1 FROM instruments
        WHERE promoter_batch_id = NEW.promoter_batch_id AND status NOT IN ('cancelled', 'rejected')
      )
      OR EXISTS (
        SELECT 1
        FROM promoter_payout_batch_items bi
        JOIN sdc_deposits d ON d.id = bi.deposit_id
        JOIN instruments inc ON inc.id = d.incoming_instrument_id
        LEFT JOIN dossiers dos ON dos.id = d.dossier_id
        WHERE bi.batch_id = NEW.promoter_batch_id
          AND (
            d.status != 'suspended'
            OR d.deposit_kind IN ('arrhes', 'loan_deposit')
            OR d.promoter_party_id IS NULL
            OR d.promoter_party_id != (SELECT promoter_party_id FROM promoter_payout_batches WHERE id = NEW.promoter_batch_id)
            OR d.matched_statement_line_id IS NULL
            OR inc.status != 'cleared'
            OR inc.posted_entry_id IS NULL
            OR dos.dossier_type = 'vente_ancien'
          )
      )
    ) THEN RAISE(ABORT, 'ERR_SDC_PROMOTER_PAYOUT_INVALID')
  END;

  SELECT CASE
    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role = 'TAX_DEBT' AND (
      NEW.tax_clearance_doc_id IS NULL
      OR (SELECT has_debt FROM tax_clearance_docs WHERE id = NEW.tax_clearance_doc_id) != 1
      OR NEW.payee_name != (SELECT tax_office_name FROM tax_clearance_docs WHERE id = NEW.tax_clearance_doc_id)
      OR NEW.amount_centimes != MIN(
           (SELECT amount_centimes FROM sdc_deposits WHERE id = NEW.sdc_deposit_id),
           (SELECT verified_debt_centimes FROM tax_clearance_docs WHERE id = NEW.tax_clearance_doc_id)
         )
      OR EXISTS (
        SELECT 1 FROM instruments
        WHERE sdc_deposit_id = NEW.sdc_deposit_id AND sdc_role = 'TAX_DEBT' AND status NOT IN ('cancelled', 'rejected')
      )
    ) THEN RAISE(ABORT, 'ERR_SDC_TAX_CHEQUE_INVALID')

    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role = 'CLIENT_REFUND' AND NEW.tax_clearance_doc_id IS NOT NULL AND (
      (SELECT amount_centimes FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)
        <= (SELECT verified_debt_centimes FROM tax_clearance_docs WHERE id = NEW.tax_clearance_doc_id)
      OR NEW.payee_name != (SELECT full_name FROM parties WHERE id = (SELECT beneficiary_party_id FROM sdc_deposits WHERE id = NEW.sdc_deposit_id))
      OR NEW.amount_centimes != (
           (SELECT amount_centimes FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)
           - (SELECT verified_debt_centimes FROM tax_clearance_docs WHERE id = NEW.tax_clearance_doc_id)
         )
      OR EXISTS (
        SELECT 1 FROM instruments
        WHERE sdc_deposit_id = NEW.sdc_deposit_id AND sdc_role = 'CLIENT_REFUND' AND status NOT IN ('cancelled', 'rejected')
      )
    ) THEN RAISE(ABORT, 'ERR_SDC_REFUND_CHEQUE_INVALID')

    WHEN NEW.account_code = 'SDC' AND NEW.direction = 'out' AND NEW.sdc_role = 'CLIENT_REFUND' AND NEW.tax_clearance_doc_id IS NULL AND (
      NEW.amount_centimes != (SELECT amount_centimes FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)
      OR NEW.payee_name NOT IN (
           (SELECT full_name FROM parties WHERE id = (SELECT beneficiary_party_id FROM sdc_deposits WHERE id = NEW.sdc_deposit_id)),
           (SELECT full_name FROM parties WHERE id = (SELECT payer_party_id FROM sdc_deposits WHERE id = NEW.sdc_deposit_id))
         )
      OR EXISTS (
        SELECT 1 FROM instruments
        WHERE sdc_deposit_id = NEW.sdc_deposit_id AND sdc_role = 'CLIENT_REFUND' AND status NOT IN ('cancelled', 'rejected')
      )
    ) THEN RAISE(ABORT, 'ERR_SDC_REFUND_CHEQUE_INVALID')
  END;
END;

-- Rule: Advance cheque book stub cursor & auto-mark exhausted
CREATE TRIGGER IF NOT EXISTS trg_instrument_advance_book
AFTER INSERT ON instruments
WHEN NEW.direction = 'out' AND NEW.book_id IS NOT NULL
BEGIN
  UPDATE cheque_books
  SET next_expected_number = next_expected_number + 1,
      status = CASE WHEN next_expected_number + 1 > series_to THEN 'exhausted' ELSE status END
  WHERE id = NEW.book_id;
END;

-- Rule: Instrument core fields immutable; terminal states locked; cleared requires statement match + posted entry
CREATE TRIGGER IF NOT EXISTS trg_instrument_update_guard
BEFORE UPDATE ON instruments
BEGIN
  SELECT CASE
    WHEN NEW.account_code != OLD.account_code
      OR NEW.direction != OLD.direction
      OR NEW.kind != OLD.kind
      OR NEW.amount_centimes != OLD.amount_centimes
      OR COALESCE(NEW.book_id, -1) != COALESCE(OLD.book_id, -1)
      OR COALESCE(NEW.cheque_number_int, -1) != COALESCE(OLD.cheque_number_int, -1)
      OR (
        OLD.posted_entry_id IS NOT NULL
        AND NEW.posted_entry_id != OLD.posted_entry_id
        AND NOT (OLD.direction = 'in' AND OLD.status != 'cleared' AND NEW.status IN ('cleared', 'deposited'))
      )
      THEN RAISE(ABORT, 'ERR_INSTRUMENT_CORE_FIELDS_IMMUTABLE')
    WHEN OLD.status IN ('cleared', 'cancelled')
      THEN RAISE(ABORT, 'ERR_INSTRUMENT_TERMINAL_STATUS_IMMUTABLE')
    WHEN NEW.status = 'cleared' AND NOT EXISTS (
      SELECT 1 FROM treasury_statement_lines
      WHERE matched_journal_entry_id = NEW.posted_entry_id
        AND account_code = NEW.account_code
    )
      THEN RAISE(ABORT, 'ERR_INSTRUMENT_CLEARED_REQUIRES_STATEMENT_MATCH')
    WHEN NEW.status = 'cancelled' AND (NEW.cancellation_reason IS NULL OR length(trim(NEW.cancellation_reason)) = 0)
      THEN RAISE(ABORT, 'ERR_INSTRUMENT_CANCELLATION_REQUIRES_REASON')
    WHEN NEW.status = 'rejected' AND (NEW.rejection_reason IS NULL OR length(trim(NEW.rejection_reason)) = 0)
      THEN RAISE(ABORT, 'ERR_INSTRUMENT_REJECTION_REQUIRES_REASON')
  END;
END;

-- Rule: SDC deposit must bind to an incoming SDC instrument of equal amount
CREATE TRIGGER IF NOT EXISTS trg_sdc_deposit_insert_guard
BEFORE INSERT ON sdc_deposits
BEGIN
  SELECT CASE
    WHEN (SELECT account_code FROM instruments WHERE id = NEW.incoming_instrument_id) != 'SDC'
      OR (SELECT direction FROM instruments WHERE id = NEW.incoming_instrument_id) != 'in'
      THEN RAISE(ABORT, 'ERR_DEPOSIT_REQUIRES_SDC_INCOMING_INSTRUMENT')
    WHEN NEW.amount_centimes != (SELECT amount_centimes FROM instruments WHERE id = NEW.incoming_instrument_id)
      THEN RAISE(ABORT, 'ERR_DEPOSIT_AMOUNT_MISMATCH')
  END;
END;

-- Rule: SDC deposit state guard (cannot suspend before statement match; cannot settle before outgoing clearing)
CREATE TRIGGER IF NOT EXISTS trg_sdc_deposit_update_guard
BEFORE UPDATE OF status ON sdc_deposits
BEGIN
  SELECT CASE
    WHEN NEW.status = 'suspended' AND (
      NEW.matched_statement_line_id IS NULL
      OR (SELECT status FROM instruments WHERE id = NEW.incoming_instrument_id) != 'cleared'
    ) THEN RAISE(ABORT, 'ERR_DEPOSIT_SUSPENDED_REQUIRES_CLEARED_STATEMENT_MATCH')
    WHEN NEW.status = 'settled' AND NOT (
      (
        EXISTS (SELECT 1 FROM sdc_settlements WHERE deposit_id = NEW.id)
        AND NOT EXISTS (
          SELECT 1 FROM instruments
          WHERE sdc_deposit_id = NEW.id AND direction = 'out' AND status NOT IN ('cleared', 'cancelled')
        )
      )
      OR EXISTS (
        SELECT 1
        FROM promoter_payout_batch_items bi
        JOIN promoter_payout_batches b ON b.id = bi.batch_id
        JOIN instruments inst ON inst.id = b.instrument_id
        WHERE bi.deposit_id = NEW.id
          AND b.status = 'paid'
          AND inst.account_code = 'SDC'
          AND inst.sdc_role = 'PROMOTER_PAYOUT'
          AND inst.status = 'cleared'
          AND inst.clearance_date IS NOT NULL
      )
    ) THEN RAISE(ABORT, 'ERR_DEPOSIT_SETTLED_REQUIRES_CLEARED_OUTGOING')
  END;
END;

-- Rule: Promoter projects require a legal entity
CREATE TRIGGER IF NOT EXISTS trg_promoter_project_legal_only
BEFORE INSERT ON promoter_projects
BEGIN
  SELECT CASE
    WHEN (SELECT party_type FROM parties WHERE id = NEW.promoter_party_id) != 'legal'
      THEN RAISE(ABORT, 'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY')
  END;
END;

-- Rule: Promoter batch items only accept cleared green unreserved deposits for the same legal promoter (never arrhes/loan_deposit/vente_ancien)
CREATE TRIGGER IF NOT EXISTS trg_promoter_batch_item_insert_guard
BEFORE INSERT ON promoter_payout_batch_items
BEGIN
  SELECT CASE
    WHEN (SELECT status FROM promoter_payout_batches WHERE id = NEW.batch_id) != 'draft'
      THEN RAISE(ABORT, 'ERR_PROMOTER_BATCH_LOCKED')
    WHEN (SELECT party_type FROM parties WHERE id = (SELECT promoter_party_id FROM promoter_payout_batches WHERE id = NEW.batch_id)) != 'legal'
      THEN RAISE(ABORT, 'ERR_PROMOTER_MUST_BE_LEGAL_ENTITY')
    WHEN (SELECT deposit_kind FROM sdc_deposits WHERE id = NEW.deposit_id) = 'arrhes'
      THEN RAISE(ABORT, 'ERR_SDC_ARRHES_DISBURSEMENT_DISABLED')
    WHEN (SELECT deposit_kind FROM sdc_deposits WHERE id = NEW.deposit_id) = 'loan_deposit'
      THEN RAISE(ABORT, 'ERR_SDC_LOAN_DEPOSIT_LOCKED')
    WHEN (SELECT status FROM sdc_deposits WHERE id = NEW.deposit_id) != 'suspended'
      OR (SELECT matched_statement_line_id FROM sdc_deposits WHERE id = NEW.deposit_id) IS NULL
      OR (SELECT status FROM instruments WHERE id = (SELECT incoming_instrument_id FROM sdc_deposits WHERE id = NEW.deposit_id)) != 'cleared'
      THEN RAISE(ABORT, 'ERR_PROMOTER_REQUIRES_CLEARED_GREEN_DEPOSIT')
    WHEN (SELECT promoter_party_id FROM sdc_deposits WHERE id = NEW.deposit_id) IS NULL
      OR (SELECT promoter_party_id FROM sdc_deposits WHERE id = NEW.deposit_id) != (SELECT promoter_party_id FROM promoter_payout_batches WHERE id = NEW.batch_id)
      THEN RAISE(ABORT, 'ERR_PROMOTER_MIXED_OR_MISSING_PROMOTER')
    WHEN (SELECT dossier_type FROM dossiers WHERE id = (SELECT dossier_id FROM sdc_deposits WHERE id = NEW.deposit_id)) = 'vente_ancien'
      THEN RAISE(ABORT, 'ERR_PROMOTER_FORBIDDEN_ON_VENTE_ANCIEN')
    WHEN EXISTS (
      SELECT 1
      FROM promoter_payout_batch_items bi
      JOIN promoter_payout_batches b ON b.id = bi.batch_id
      WHERE bi.deposit_id = NEW.deposit_id
        AND b.status IN ('draft', 'issued', 'paid')
    ) THEN RAISE(ABORT, 'ERR_PROMOTER_DEPOSIT_ALREADY_RESERVED')
  END;
END;

-- Rule: Tax-status document requires a cleared, suspended SDC deposit
CREATE TRIGGER IF NOT EXISTS trg_tax_clearance_insert_guard
BEFORE INSERT ON tax_clearance_docs
BEGIN
  SELECT CASE
    WHEN (SELECT status FROM sdc_deposits WHERE id = NEW.deposit_id) != 'suspended'
      THEN RAISE(ABORT, 'ERR_TAX_DOC_REQUIRES_CLEARED_SUSPENDED_DEPOSIT')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_tax_clearance_mark_verified
AFTER INSERT ON tax_clearance_docs
BEGIN
  UPDATE sdc_deposits SET status = 'tax_verified', tax_response_at = NEW.issued_date WHERE id = NEW.deposit_id;
END;

-- Rule: SDC settlement requires disburseable deposit and matching SDC cheques/transfers
CREATE TRIGGER IF NOT EXISTS trg_sdc_settlement_insert_guard
BEFORE INSERT ON sdc_settlements
BEGIN
  SELECT CASE
    WHEN (SELECT status FROM sdc_deposits WHERE id = NEW.deposit_id) NOT IN ('tax_verified', 'suspended')
      THEN RAISE(ABORT, 'ERR_SETTLEMENT_DEPOSIT_NOT_TAX_VERIFIED')
    WHEN NEW.tax_cheque_id IS NOT NULL AND (
      (SELECT account_code FROM instruments WHERE id = NEW.tax_cheque_id) != 'SDC'
      OR (SELECT sdc_role FROM instruments WHERE id = NEW.tax_cheque_id) != 'TAX_DEBT'
      OR (SELECT sdc_deposit_id FROM instruments WHERE id = NEW.tax_cheque_id) != NEW.deposit_id
    ) THEN RAISE(ABORT, 'ERR_SETTLEMENT_TAX_CHEQUE_MISMATCH')
    WHEN NEW.refund_cheque_id IS NOT NULL AND (
      (SELECT account_code FROM instruments WHERE id = NEW.refund_cheque_id) != 'SDC'
      OR (SELECT sdc_role FROM instruments WHERE id = NEW.refund_cheque_id) != 'CLIENT_REFUND'
      OR (SELECT sdc_deposit_id FROM instruments WHERE id = NEW.refund_cheque_id) != NEW.deposit_id
    ) THEN RAISE(ABORT, 'ERR_SETTLEMENT_REFUND_CHEQUE_MISMATCH')
  END;
END;

-- Unified Study §10 (Line 156): Move deposit to 'disbursed' on issuance; 'settled' only after debit clearance!
CREATE TRIGGER IF NOT EXISTS trg_sdc_settlement_close_deposit
AFTER INSERT ON sdc_settlements
BEGIN
  UPDATE sdc_deposits SET status = 'disbursed' WHERE id = NEW.deposit_id;
END;

-- Rule: Statement line matches at most once
CREATE TRIGGER IF NOT EXISTS trg_statement_line_match_guard
BEFORE UPDATE OF matched_journal_entry_id ON treasury_statement_lines
BEGIN
  SELECT CASE
    WHEN OLD.matched_journal_entry_id IS NOT NULL
      THEN RAISE(ABORT, 'ERR_STATEMENT_LINE_ALREADY_MATCHED')
  END;
END;

-- Rule: Unallocated SDC pool accepts only unmatched SDC credits
CREATE TRIGGER IF NOT EXISTS trg_unallocated_sdc_guard
BEFORE INSERT ON unallocated_sdc_items
BEGIN
  SELECT CASE
    WHEN (SELECT direction FROM treasury_statement_lines WHERE id = NEW.statement_line_id) != 'credit'
      THEN RAISE(ABORT, 'ERR_UNALLOCATED_MUST_BE_SDC_CREDIT')
    WHEN EXISTS (SELECT 1 FROM sdc_deposits WHERE matched_statement_line_id = NEW.statement_line_id)
      THEN RAISE(ABORT, 'ERR_STATEMENT_LINE_ALREADY_ALLOCATED_TO_DEPOSIT')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_unallocated_sdc_attribution_guard
BEFORE UPDATE ON unallocated_sdc_items
BEGIN
  SELECT CASE
    WHEN OLD.status = 'attributed'
      THEN RAISE(ABORT, 'ERR_UNALLOCATED_ALREADY_ATTRIBUTED')
    WHEN NEW.status = 'attributed' AND NEW.attributed_deposit_id IS NULL
      THEN RAISE(ABORT, 'ERR_UNALLOCATED_ATTRIBUTION_REQUIRES_DEPOSIT')
  END;
END;

-- Rule: Clearing any CONFIG_TODO flag requires Gazette ref, verifier, timestamp & TARIFF_CONFIG_VERIFIED log
CREATE TRIGGER IF NOT EXISTS trg_tariff_versions_verify_todo
BEFORE UPDATE ON tariff_versions
BEGIN
  SELECT CASE
    WHEN OLD.tva_is_config_todo = 1 AND NEW.tva_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'tva_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.fee_brackets_is_config_todo = 1 AND NEW.fee_brackets_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'fee_brackets_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.cash_ceiling_is_config_todo = 1 AND NEW.cash_ceiling_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'cash_ceiling_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.registration_deadline_is_config_todo = 1 AND NEW.registration_deadline_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'registration_deadline_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.publicity_alert_is_config_todo = 1 AND NEW.publicity_alert_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'publicity_alert_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.dormant_deposit_is_config_todo = 1 AND NEW.dormant_deposit_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'dormant_deposit_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
    WHEN OLD.fgcmpi_alert_is_config_todo = 1 AND NEW.fgcmpi_alert_is_config_todo = 0 AND NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.id AND target_table = 'tariff_versions'
        AND target_row_id = NEW.id AND field_or_code = 'fgcmpi_alert_is_config_todo'
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_tariff_brackets_verify_todo
BEFORE UPDATE OF is_config_todo ON tariff_fee_brackets
WHEN OLD.is_config_todo = 1 AND NEW.is_config_todo = 0
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.tariff_version_id AND target_table = 'tariff_fee_brackets' AND target_row_id = NEW.id
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_tariff_fixed_acts_verify_todo
BEFORE UPDATE OF is_config_todo ON tariff_fixed_acts
WHEN OLD.is_config_todo = 1 AND NEW.is_config_todo = 0
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.tariff_version_id AND target_table = 'tariff_fixed_acts' AND target_row_id = NEW.id
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_tariff_tax_rules_verify_todo
BEFORE UPDATE OF is_config_todo ON tariff_tax_rules
WHEN OLD.is_config_todo = 1 AND NEW.is_config_todo = 0
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM tariff_verifications
      WHERE tariff_version_id = NEW.tariff_version_id AND target_table = 'tariff_tax_rules' AND target_row_id = NEW.id
    ) THEN RAISE(ABORT, 'ERR_CONFIG_TODO_CLEAR_REQUIRES_GAZETTE_VERIFICATION')
  END;
END;

-- Rule: Final receipts blocked only when rates/brackets/TVA used by receipt have CONFIG_TODO=1
-- Per Unified Study §7 [قرار]: cash_ceiling_is_config_todo is warning-only and does NOT freeze final receipts!
CREATE TRIGGER IF NOT EXISTS trg_opn_receipt_insert_guard
BEFORE INSERT ON opn_receipts
WHEN NEW.receipt_status = 'final'
BEGIN
  SELECT CASE
    WHEN NEW.uses_tva = 1
     AND (SELECT tva_is_config_todo FROM tariff_versions WHERE id = NEW.tariff_version_id) = 1
      THEN RAISE(ABORT, 'ERR_RECEIPT_FINAL_BLOCKED_BY_TVA_CONFIG_TODO')
    WHEN NEW.used_fee_bracket_act_type IS NOT NULL AND (
      (SELECT fee_brackets_is_config_todo FROM tariff_versions WHERE id = NEW.tariff_version_id) = 1
      OR EXISTS (
        SELECT 1 FROM tariff_fee_brackets
        WHERE tariff_version_id = NEW.tariff_version_id
          AND act_type = NEW.used_fee_bracket_act_type AND is_config_todo = 1
      )
    ) THEN RAISE(ABORT, 'ERR_RECEIPT_FINAL_BLOCKED_BY_BRACKET_CONFIG_TODO')
    WHEN NEW.used_fixed_act_id IS NOT NULL
     AND (SELECT is_config_todo FROM tariff_fixed_acts WHERE id = NEW.used_fixed_act_id) = 1
      THEN RAISE(ABORT, 'ERR_RECEIPT_FINAL_BLOCKED_BY_FIXED_ACT_CONFIG_TODO')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_opn_receipt_update_guard
BEFORE UPDATE ON opn_receipts
BEGIN
  SELECT CASE
    WHEN NEW.receipt_status = 'final' AND (
      (NEW.uses_tva = 1 AND (SELECT tva_is_config_todo FROM tariff_versions WHERE id = NEW.tariff_version_id) = 1)
      OR (NEW.used_fee_bracket_act_type IS NOT NULL AND (
           (SELECT fee_brackets_is_config_todo FROM tariff_versions WHERE id = NEW.tariff_version_id) = 1
           OR EXISTS (
             SELECT 1 FROM tariff_fee_brackets
             WHERE tariff_version_id = NEW.tariff_version_id
               AND act_type = NEW.used_fee_bracket_act_type AND is_config_todo = 1
           )
         ))
      OR (NEW.used_fixed_act_id IS NOT NULL AND (SELECT is_config_todo FROM tariff_fixed_acts WHERE id = NEW.used_fixed_act_id) = 1)
      OR EXISTS (
        SELECT 1 FROM opn_receipt_tax_rules r
        JOIN tariff_tax_rules t ON t.id = r.tax_rule_id
        WHERE r.receipt_id = NEW.id AND t.is_config_todo = 1
      )
    ) THEN RAISE(ABORT, 'ERR_RECEIPT_FINAL_BLOCKED_BY_CONFIG_TODO')
    WHEN OLD.receipt_status = 'final' AND (
      NEW.receipt_status != 'final'
      OR NEW.treasury_taxes_centimes != OLD.treasury_taxes_centimes
      OR NEW.client_disbursements_centimes != OLD.client_disbursements_centimes
      OR NEW.fees_ht_centimes != OLD.fees_ht_centimes
      OR NEW.tva_centimes != OLD.tva_centimes
      OR NEW.tariff_version_id != OLD.tariff_version_id
    ) THEN RAISE(ABORT, 'ERR_FINAL_RECEIPT_AMOUNTS_IMMUTABLE')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_receipt_tax_rule_guard
BEFORE INSERT ON opn_receipt_tax_rules
BEGIN
  SELECT CASE
    WHEN (SELECT receipt_status FROM opn_receipts WHERE id = NEW.receipt_id) = 'final'
     AND (SELECT is_config_todo FROM tariff_tax_rules WHERE id = NEW.tax_rule_id) = 1
      THEN RAISE(ABORT, 'ERR_RECEIPT_FINAL_BLOCKED_BY_TAX_RULE_CONFIG_TODO')
  END;
END;

-- Rule: Dossier cannot close while any SDC deposit is unsettled or any release condition is unmet
CREATE TRIGGER IF NOT EXISTS trg_dossier_close_guard
BEFORE UPDATE OF status ON dossiers
WHEN NEW.status = 'closed'
BEGIN
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM sdc_deposits WHERE dossier_id = NEW.id AND status != 'settled'
    ) THEN RAISE(ABORT, 'ERR_CANNOT_CLOSE_DOSSIER_UNSETTLED_SDC')
    WHEN EXISTS (
      SELECT 1 FROM dossier_release_conditions WHERE dossier_id = NEW.id AND is_met = 0
    ) THEN RAISE(ABORT, 'ERR_CANNOT_CLOSE_DOSSIER_UNMET_RELEASE_CONDITIONS')
  END;
END;
