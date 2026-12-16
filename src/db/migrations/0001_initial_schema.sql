PRAGMA foreign_keys = ON;

-- 1. OFFICE, DUAL TREASURY ACCOUNTS & LEDGER ACCOUNTS
CREATE TABLE IF NOT EXISTS treasury_accounts (
  code TEXT PRIMARY KEY CHECK (code IN ('SDC', 'OPN')),
  account_number TEXT NOT NULL UNIQUE,
  certificate_title TEXT NOT NULL,
  certificate_ref TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  authorized_signatory TEXT NOT NULL,
  certificate_scan_path TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  code TEXT PRIMARY KEY,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  label_ar TEXT NOT NULL,
  label_fr TEXT NOT NULL,
  normal_side TEXT NOT NULL CHECK (normal_side IN ('debit', 'credit')),
  UNIQUE (code, account_code)
);

CREATE TABLE IF NOT EXISTS cheque_books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  book_label TEXT NOT NULL,
  series_from INTEGER NOT NULL CHECK (series_from >= 1),
  series_to INTEGER NOT NULL CHECK (series_to >= series_from),
  next_expected_number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'exhausted', 'opposed')),
  issued_at TEXT NOT NULL,
  closed_at TEXT,
  closure_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (next_expected_number >= series_from AND next_expected_number <= series_to + 1),
  UNIQUE (id, account_code)
);

-- 2. DATED TARIFF TABLES & GAZETTE VERIFICATION AUDIT
CREATE TABLE IF NOT EXISTS tariff_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_code TEXT NOT NULL UNIQUE,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  finance_law_ref TEXT NOT NULL,
  tva_rate_bps INTEGER NOT NULL CHECK (tva_rate_bps >= 0),
  tva_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (tva_is_config_todo IN (0, 1)),
  fee_brackets_is_config_todo INTEGER NOT NULL DEFAULT 0 CHECK (fee_brackets_is_config_todo IN (0, 1)),
  cash_ceiling_centimes INTEGER NOT NULL CHECK (cash_ceiling_centimes >= 0),
  cash_ceiling_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (cash_ceiling_is_config_todo IN (0, 1)),
  cheque_present_domestic_days INTEGER NOT NULL DEFAULT 20 CHECK (cheque_present_domestic_days = 20),
  cheque_present_med_days INTEGER NOT NULL DEFAULT 30 CHECK (cheque_present_med_days = 30),
  cheque_present_other_days INTEGER NOT NULL DEFAULT 70 CHECK (cheque_present_other_days = 70),
  registration_deadline_days INTEGER NOT NULL CHECK (registration_deadline_days > 0),
  registration_deadline_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (registration_deadline_is_config_todo IN (0, 1)),
  publicity_alert_days INTEGER NOT NULL CHECK (publicity_alert_days > 0),
  publicity_alert_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (publicity_alert_is_config_todo IN (0, 1)),
  dormant_deposit_days INTEGER NOT NULL CHECK (dormant_deposit_days > 0),
  dormant_deposit_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (dormant_deposit_is_config_todo IN (0, 1)),
  fgcmpi_expiry_alert_days INTEGER NOT NULL CHECK (fgcmpi_expiry_alert_days > 0),
  fgcmpi_alert_is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (fgcmpi_alert_is_config_todo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tariff_fee_brackets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  act_type TEXT NOT NULL,
  min_centimes INTEGER NOT NULL CHECK (min_centimes >= 0),
  max_centimes INTEGER CHECK (max_centimes IS NULL OR max_centimes > min_centimes),
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0),
  sort_order INTEGER NOT NULL,
  is_config_todo INTEGER NOT NULL DEFAULT 0 CHECK (is_config_todo IN (0, 1))
);

CREATE TABLE IF NOT EXISTS tariff_fixed_acts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  act_code TEXT NOT NULL,
  label_ar TEXT NOT NULL,
  label_fr TEXT NOT NULL,
  fixed_amount_centimes INTEGER NOT NULL CHECK (fixed_amount_centimes >= 0),
  legal_ref TEXT NOT NULL,
  is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (is_config_todo IN (0, 1))
);

CREATE TABLE IF NOT EXISTS tariff_tax_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  tax_profile TEXT NOT NULL CHECK (tax_profile IN ('ancien', 'vefa', 'social', 'public_program', 'promesse')),
  tax_code TEXT NOT NULL CHECK (tax_code IN ('ENREGISTREMENT', 'PUBLICITE', 'TIMBRE', 'PROMESSE')),
  label_ar TEXT NOT NULL,
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0),
  legal_ref TEXT NOT NULL,
  is_config_todo INTEGER NOT NULL DEFAULT 1 CHECK (is_config_todo IN (0, 1))
);

CREATE TABLE IF NOT EXISTS office_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  notary_name TEXT NOT NULL,
  office_address TEXT NOT NULL,
  wilaya_treasury TEXT NOT NULL,
  assujetti_tva INTEGER NOT NULL CHECK (assujetti_tva IN (0, 1)),
  active_tariff_version_id INTEGER REFERENCES tariff_versions(id),
  db_cipher_mode TEXT NOT NULL DEFAULT 'sqlcipher' CHECK (db_cipher_mode IN ('sqlcipher', 'wasm_preview')),
  last_encrypted_backup_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 3. PARTIES & DOSSIERS
CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party_type TEXT NOT NULL CHECK (party_type IN ('natural', 'legal')),
  is_resident INTEGER NOT NULL DEFAULT 1 CHECK (is_resident IN (0, 1)),
  full_name TEXT NOT NULL,
  birth_date TEXT,
  address TEXT NOT NULL,
  nin TEXT,
  passport_or_foreign_id TEXT,
  rc_number TEXT,
  nif TEXT,
  promoter_reg_number TEXT,
  beneficial_owner_name TEXT,
  beneficial_owner_declared_at TEXT,
  id_doc_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (party_type = 'natural' AND (
      (is_resident = 1 AND nin IS NOT NULL AND length(trim(nin)) > 0)
      OR (is_resident = 0 AND (
        (nin IS NOT NULL AND length(trim(nin)) > 0)
        OR (passport_or_foreign_id IS NOT NULL AND length(trim(passport_or_foreign_id)) > 0)
      ))
    ))
    OR (party_type = 'legal' AND rc_number IS NOT NULL AND length(trim(rc_number)) > 0 AND nif IS NOT NULL AND length(trim(nif)) > 0)
  )
);

CREATE TABLE IF NOT EXISTS dossiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_number TEXT NOT NULL UNIQUE,
  dossier_type TEXT NOT NULL CHECK (dossier_type IN (
    'vente_ancien', 'vente_vehicule', 'promesse', 'vefa', 'reservation',
    'hypotheque', 'mainlevee', 'societe', 'succession', 'donation', 'autre'
  )),
  tax_profile TEXT NOT NULL CHECK (tax_profile IN ('ancien', 'vefa', 'social', 'public_program', 'promesse')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'funded', 'signed', 'registered', 'published', 'closed')),
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  prix_declare_centimes INTEGER NOT NULL DEFAULT 0 CHECK (prix_declare_centimes >= 0),
  valeur_retenue_centimes INTEGER CHECK (valeur_retenue_centimes IS NULL OR valeur_retenue_centimes >= 0),
  fee_base_centimes INTEGER GENERATED ALWAYS AS (
    MAX(prix_declare_centimes, COALESCE(valeur_retenue_centimes, 0))
  ) STORED,
  property_ref TEXT,
  conservation_fonciere TEXT,
  fee_payer_party_id INTEGER REFERENCES parties(id),
  signed_at TEXT,
  registered_at TEXT,
  published_at TEXT,
  closed_at TEXT,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS dossier_parties (
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  role TEXT NOT NULL CHECK (role IN ('buyer', 'seller', 'borrower', 'depositor', 'representative', 'promoter', 'manager', 'other')),
  proxy_ref TEXT,
  proxy_allows_price_receipt INTEGER NOT NULL DEFAULT 0 CHECK (proxy_allows_price_receipt IN (0, 1)),
  PRIMARY KEY (dossier_id, party_id, role)
);

CREATE TABLE IF NOT EXISTS dossier_release_conditions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id),
  condition_type TEXT NOT NULL,
  description TEXT NOT NULL,
  is_met INTEGER NOT NULL DEFAULT 0 CHECK (is_met IN (0, 1)),
  evidence_doc_ref TEXT,
  met_at TEXT,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 4. DEPOSIT SLIPS, INSTRUMENTS & IMMUTABLE CHEQUE ACTIONS
CREATE TABLE IF NOT EXISTS deposit_slips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slip_number TEXT NOT NULL UNIQUE,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  deposited_at TEXT NOT NULL,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (id, account_code)
);

CREATE TABLE IF NOT EXISTS instruments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  internal_ref TEXT NOT NULL UNIQUE,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  kind TEXT NOT NULL CHECK (kind IN ('bank_cheque', 'personal_cheque', 'transfer', 'electronic', 'cash')),
  sdc_role TEXT CHECK (sdc_role IN ('TAX_DEBT', 'CLIENT_REFUND', 'PROMOTER_PAYOUT')),
  opn_role TEXT CHECK (opn_role IN ('REGISTRATION_TAX', 'PUBLICITY_FEE', 'OFFICE_EXPENSE', 'OPN_PROVISION_REFUND')),
  dossier_id INTEGER REFERENCES dossiers(id),
  party_id INTEGER REFERENCES parties(id),
  sdc_deposit_id INTEGER REFERENCES sdc_deposits(id),
  tax_clearance_doc_id INTEGER REFERENCES tax_clearance_docs(id),
  promoter_batch_id INTEGER REFERENCES promoter_payout_batches(id),
  book_id INTEGER,
  cheque_number_int INTEGER,
  instrument_number TEXT NOT NULL,
  external_ref TEXT,
  drawer_bank TEXT,
  drawer_name TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  origin_zone TEXT NOT NULL DEFAULT 'DZ' CHECK (origin_zone IN ('DZ', 'MED_EU', 'OTHER')),
  is_crossed INTEGER NOT NULL DEFAULT 1 CHECK (is_crossed IN (0, 1)),
  is_non_endorsable INTEGER NOT NULL DEFAULT 1 CHECK (is_non_endorsable IN (0, 1)),
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  issue_date TEXT NOT NULL,
  receipt_date TEXT,
  deposit_slip_id INTEGER,
  deposit_date TEXT,
  clearance_date TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'recorded', 'in_hand', 'deposited', 'clearing', 'cleared', 'rejected', 'cancelled', 'opposed'
  )),
  rejection_reason TEXT,
  cancellation_reason TEXT,
  scan_path TEXT,
  posted_entry_id INTEGER,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (NOT (
    account_code = 'SDC' AND direction = 'out' AND (
      sdc_role IS NULL
      OR opn_role IS NOT NULL
      OR (sdc_role != 'PROMOTER_PAYOUT' AND (sdc_deposit_id IS NULL OR promoter_batch_id IS NOT NULL))
      OR (sdc_role = 'PROMOTER_PAYOUT' AND (promoter_batch_id IS NULL OR sdc_deposit_id IS NOT NULL))
    )
  )),
  CHECK (NOT (account_code = 'OPN' AND direction = 'out' AND (opn_role IS NULL OR sdc_role IS NOT NULL OR promoter_batch_id IS NOT NULL))),
  CHECK (NOT (direction = 'in' AND (sdc_role IS NOT NULL OR opn_role IS NOT NULL OR promoter_batch_id IS NOT NULL))),
  CHECK (NOT (opn_role = 'OPN_PROVISION_REFUND' AND (sdc_deposit_id IS NOT NULL OR dossier_id IS NULL))),
  CHECK (direction = 'in' OR kind = 'transfer' OR (book_id IS NOT NULL AND cheque_number_int IS NOT NULL)),
  CHECK (status NOT IN ('deposited', 'clearing') OR direction = 'out' OR deposit_slip_id IS NOT NULL),
  CHECK (
    status != 'cleared'
    OR (
      posted_entry_id IS NOT NULL
      AND clearance_date IS NOT NULL
      AND (direction != 'in' OR kind IN ('transfer', 'electronic') OR deposit_slip_id IS NOT NULL)
    )
  ),
  FOREIGN KEY (book_id, account_code) REFERENCES cheque_books(id, account_code),
  FOREIGN KEY (deposit_slip_id, account_code) REFERENCES deposit_slips(id, account_code),
  FOREIGN KEY (posted_entry_id, account_code) REFERENCES journal_entries(id, account_code),
  FOREIGN KEY (tax_clearance_doc_id, sdc_deposit_id) REFERENCES tax_clearance_docs(id, deposit_id),
  UNIQUE (book_id, cheque_number_int),
  UNIQUE (id, account_code)
);

CREATE TABLE IF NOT EXISTS instrument_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instrument_id INTEGER NOT NULL REFERENCES instruments(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  action_note TEXT,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 5. APPEND-ONLY JOURNAL
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  entry_date TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN (
    'SDC_INCOMING_RECORDED', 'SDC_INCOMING_CLEARED', 'SDC_INCOMING_REJECTED',
    'SDC_TAX_DEBT_PAID', 'SDC_DEPOSIT_REFUND', 'SDC_PROMOTER_PAYOUT',
    'OPN_INCOMING_RECORDED', 'OPN_INCOMING_CLEARED', 'OPN_INCOMING_REJECTED',
    'OPN_TAX_PAID', 'OPN_EXPENSE_PAID', 'OPN_PROVISION_REFUND',
    'REVERSAL'
  )),
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  dossier_id INTEGER REFERENCES dossiers(id),
  instrument_id INTEGER,
  document_ref TEXT NOT NULL,
  description TEXT NOT NULL,
  reverses_entry_id INTEGER UNIQUE,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (debit_account != credit_account),
  CHECK (
    (entry_type = 'REVERSAL' AND reverses_entry_id IS NOT NULL)
    OR (entry_type != 'REVERSAL' AND reverses_entry_id IS NULL)
  ),
  FOREIGN KEY (debit_account, account_code) REFERENCES ledger_accounts(code, account_code),
  FOREIGN KEY (credit_account, account_code) REFERENCES ledger_accounts(code, account_code),
  FOREIGN KEY (instrument_id, account_code) REFERENCES instruments(id, account_code),
  FOREIGN KEY (reverses_entry_id, account_code) REFERENCES journal_entries(id, account_code),
  UNIQUE (id, account_code),
  UNIQUE (id, account_code, amount_centimes)
);

-- 6. TREASURY STATEMENTS, 1-TO-1 MATCHING & RECONCILIATION
CREATE TABLE IF NOT EXISTS treasury_statements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  period_month TEXT NOT NULL,
  opening_balance_centimes INTEGER NOT NULL,
  closing_balance_centimes INTEGER NOT NULL,
  source_filename TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (id, account_code),
  UNIQUE (account_code, file_hash)
);

CREATE TABLE IF NOT EXISTS treasury_statement_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id INTEGER NOT NULL,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN')),
  line_date TEXT NOT NULL,
  value_date TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  bank_reference TEXT NOT NULL CHECK (length(trim(bank_reference)) > 0),
  label TEXT NOT NULL,
  matched_journal_entry_id INTEGER UNIQUE,
  matched_by_operator TEXT,
  matched_at TEXT,
  FOREIGN KEY (statement_id, account_code) REFERENCES treasury_statements(id, account_code),
  FOREIGN KEY (matched_journal_entry_id, account_code, amount_centimes)
    REFERENCES journal_entries(id, account_code, amount_centimes),
  UNIQUE (id, account_code),
  UNIQUE (account_code, bank_reference)
);

CREATE TABLE IF NOT EXISTS reconciliation_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL CHECK (account_code IN ('SDC', 'OPN'))
    REFERENCES treasury_accounts(code),
  statement_id INTEGER NOT NULL,
  reconciled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  statement_balance_centimes INTEGER NOT NULL,
  expected_balance_centimes INTEGER NOT NULL,
  discrepancy_centimes INTEGER GENERATED ALWAYS AS (
    statement_balance_centimes - expected_balance_centimes
  ) STORED,
  is_deficit INTEGER GENERATED ALWAYS AS (
    CASE WHEN statement_balance_centimes < expected_balance_centimes THEN 1 ELSE 0 END
  ) STORED,
  details_json TEXT NOT NULL,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  FOREIGN KEY (statement_id, account_code) REFERENCES treasury_statements(id, account_code)
);

-- 7. SDC DEPOSITS, TAX CLEARANCE, 2-CHEQUE SETTLEMENT & UNALLOCATED POOL
CREATE TABLE IF NOT EXISTS sdc_deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER REFERENCES dossiers(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  payer_party_id INTEGER NOT NULL REFERENCES parties(id),
  beneficiary_party_id INTEGER NOT NULL REFERENCES parties(id),
  deposit_kind TEXT NOT NULL CHECK (deposit_kind IN (
    'price_fifth', 'contract_deposit', 'company_capital', 'vefa_installment', 'arrhes', 'loan_deposit'
  )),
  incoming_instrument_id INTEGER NOT NULL UNIQUE REFERENCES instruments(id),
  sdc_account_code TEXT NOT NULL DEFAULT 'SDC' CHECK (sdc_account_code = 'SDC'),
  matched_statement_line_id INTEGER UNIQUE,
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  status TEXT NOT NULL CHECK (status IN ('pending_clearance', 'suspended', 'tax_verified', 'disbursed', 'settled')),
  release_condition_met INTEGER NOT NULL DEFAULT 0 CHECK (release_condition_met IN (0, 1)),
  contract_signed_at TEXT,
  tax_request_filed_at TEXT,
  tax_request_receipt_ref TEXT,
  tax_response_at TEXT,
  exemption_basis TEXT CHECK (exemption_basis IS NULL OR exemption_basis IN (
    'VEFA_CLEAN_TAX_EXTRACT_3M', 'SUBSIDIZED_HOUSING', 'BANK_MURABAHA', 'OTHER_STATUTORY'
  )),
  exemption_doc_ref TEXT,
  exemption_doc_date TEXT,
  company_rc_ref TEXT,
  company_rc_date TEXT,
  subscribed_at TEXT,
  promoter_party_id INTEGER REFERENCES parties(id),
  promoter_project_id INTEGER,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (promoter_project_id IS NULL OR promoter_party_id IS NOT NULL),
  FOREIGN KEY (matched_statement_line_id, sdc_account_code)
    REFERENCES treasury_statement_lines(id, account_code),
  FOREIGN KEY (promoter_project_id, promoter_party_id)
    REFERENCES promoter_projects(id, promoter_party_id),
  UNIQUE (id, amount_centimes)
);

CREATE TABLE IF NOT EXISTS unallocated_sdc_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sdc_account_code TEXT NOT NULL DEFAULT 'SDC' CHECK (sdc_account_code = 'SDC'),
  statement_line_id INTEGER NOT NULL UNIQUE,
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  status TEXT NOT NULL CHECK (status IN ('open', 'attributed')),
  attributed_deposit_id INTEGER UNIQUE REFERENCES sdc_deposits(id),
  attributed_by_operator TEXT,
  attributed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (statement_line_id, sdc_account_code)
    REFERENCES treasury_statement_lines(id, account_code)
);

CREATE TABLE IF NOT EXISTS tax_clearance_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deposit_id INTEGER NOT NULL UNIQUE REFERENCES sdc_deposits(id),
  tax_office_name TEXT NOT NULL CHECK (length(trim(tax_office_name)) > 0),
  document_ref TEXT NOT NULL CHECK (length(trim(document_ref)) > 0),
  issued_date TEXT NOT NULL,
  has_debt INTEGER NOT NULL CHECK (has_debt IN (0, 1)),
  verified_debt_centimes INTEGER NOT NULL CHECK (verified_debt_centimes >= 0),
  scan_path TEXT,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK ((has_debt = 0 AND verified_debt_centimes = 0) OR (has_debt = 1 AND verified_debt_centimes > 0)),
  UNIQUE (id, deposit_id),
  UNIQUE (id, deposit_id, verified_debt_centimes)
);

CREATE TABLE IF NOT EXISTS sdc_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deposit_id INTEGER NOT NULL,
  tax_clearance_doc_id INTEGER,
  settlement_basis TEXT NOT NULL DEFAULT 'TAX_DOC' CHECK (settlement_basis IN (
    'TAX_DOC', 'ART256_30D_TIMEOUT', 'ART257_EXEMPTION', 'COMPANY_CAPITAL_RC', 'COMPANY_CAPITAL_6M_REFUND', 'VEFA_PROMOTER_RELEASE'
  )),
  deposit_amount_centimes INTEGER NOT NULL CHECK (deposit_amount_centimes > 0),
  verified_debt_centimes INTEGER NOT NULL CHECK (verified_debt_centimes >= 0),
  tax_debt_paid_centimes INTEGER NOT NULL CHECK (tax_debt_paid_centimes >= 0),
  client_refund_centimes INTEGER NOT NULL CHECK (client_refund_centimes >= 0),
  unpaid_client_debt_centimes INTEGER NOT NULL CHECK (unpaid_client_debt_centimes >= 0),
  tax_cheque_id INTEGER UNIQUE REFERENCES instruments(id),
  refund_cheque_id INTEGER UNIQUE REFERENCES instruments(id),
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  settled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (deposit_id, deposit_amount_centimes)
    REFERENCES sdc_deposits(id, amount_centimes),
  FOREIGN KEY (tax_clearance_doc_id, deposit_id, verified_debt_centimes)
    REFERENCES tax_clearance_docs(id, deposit_id, verified_debt_centimes),
  CHECK (settlement_basis != 'TAX_DOC' OR tax_clearance_doc_id IS NOT NULL),
  CHECK (settlement_basis = 'TAX_DOC' OR verified_debt_centimes = 0),
  CHECK (tax_debt_paid_centimes = MIN(verified_debt_centimes, deposit_amount_centimes)),
  CHECK (client_refund_centimes = deposit_amount_centimes - tax_debt_paid_centimes),
  CHECK (unpaid_client_debt_centimes = MAX(verified_debt_centimes - deposit_amount_centimes, 0)),
  CHECK ((tax_debt_paid_centimes = 0 AND tax_cheque_id IS NULL) OR (tax_debt_paid_centimes > 0 AND tax_cheque_id IS NOT NULL)),
  CHECK ((client_refund_centimes = 0 AND refund_cheque_id IS NULL) OR (client_refund_centimes > 0 AND refund_cheque_id IS NOT NULL))
);

-- 7B. PROMOTER PROJECTS & CONSOLIDATED SDC PAYOUT BATCHES (CLEARED FUNDS ONLY)
CREATE TABLE IF NOT EXISTS promoter_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  promoter_party_id INTEGER NOT NULL REFERENCES parties(id),
  project_name TEXT NOT NULL CHECK (length(trim(project_name)) > 0),
  project_ref TEXT NOT NULL UNIQUE CHECK (length(trim(project_ref)) > 0),
  fgcmpi_cert_ref TEXT,
  fgcmpi_expires_at TEXT,
  operator_name TEXT NOT NULL DEFAULT 'الموثق' CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (id, promoter_party_id)
);

CREATE TABLE IF NOT EXISTS promoter_payout_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_ref TEXT NOT NULL UNIQUE CHECK (length(trim(batch_ref)) > 0),
  sdc_account_code TEXT NOT NULL DEFAULT 'SDC' CHECK (sdc_account_code = 'SDC'),
  promoter_party_id INTEGER NOT NULL REFERENCES parties(id),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('cheque', 'transfer')),
  instrument_id INTEGER UNIQUE,
  total_amount_centimes INTEGER NOT NULL CHECK (total_amount_centimes > 0),
  status TEXT NOT NULL CHECK (status IN ('draft', 'issued', 'paid', 'cancelled')),
  issue_date TEXT,
  external_ref TEXT,
  notes TEXT,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  issued_at TEXT,
  paid_at TEXT,
  cancelled_at TEXT,
  FOREIGN KEY (instrument_id, sdc_account_code) REFERENCES instruments(id, account_code),
  UNIQUE (id, promoter_party_id),
  UNIQUE (id, total_amount_centimes)
);

CREATE TABLE IF NOT EXISTS promoter_payout_batch_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES promoter_payout_batches(id),
  deposit_id INTEGER NOT NULL,
  dossier_id INTEGER REFERENCES dossiers(id),
  project_id INTEGER REFERENCES promoter_projects(id),
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  UNIQUE (batch_id, deposit_id),
  FOREIGN KEY (deposit_id, amount_centimes) REFERENCES sdc_deposits(id, amount_centimes)
);

-- 8. OPN RECEIPTS, DEED TAXES & OFFICE EXPENSES
CREATE TABLE IF NOT EXISTS opn_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_number TEXT NOT NULL UNIQUE,
  receipt_status TEXT NOT NULL CHECK (receipt_status IN ('draft', 'final')),
  dossier_id INTEGER REFERENCES dossiers(id),
  payer_party_id INTEGER NOT NULL REFERENCES parties(id),
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  uses_tva INTEGER NOT NULL DEFAULT 0 CHECK (uses_tva IN (0, 1)),
  uses_cash INTEGER NOT NULL DEFAULT 0 CHECK (uses_cash IN (0, 1)),
  used_fee_bracket_act_type TEXT,
  used_fixed_act_id INTEGER REFERENCES tariff_fixed_acts(id),
  treasury_taxes_centimes INTEGER NOT NULL CHECK (treasury_taxes_centimes >= 0),
  client_disbursements_centimes INTEGER NOT NULL CHECK (client_disbursements_centimes >= 0),
  fees_ht_centimes INTEGER NOT NULL CHECK (fees_ht_centimes >= 0),
  tva_centimes INTEGER NOT NULL CHECK (tva_centimes >= 0),
  total_centimes INTEGER GENERATED ALWAYS AS (
    treasury_taxes_centimes + client_disbursements_centimes + fees_ht_centimes + tva_centimes
  ) STORED,
  is_art6_advance INTEGER NOT NULL DEFAULT 0 CHECK (is_art6_advance IN (0, 1)),
  calculation_snapshot_json TEXT NOT NULL,
  print_count INTEGER NOT NULL DEFAULT 0,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  issued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS opn_receipt_tax_rules (
  receipt_id INTEGER NOT NULL REFERENCES opn_receipts(id),
  tax_rule_id INTEGER NOT NULL REFERENCES tariff_tax_rules(id),
  PRIMARY KEY (receipt_id, tax_rule_id)
);

CREATE TABLE IF NOT EXISTS dossier_opn_taxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id),
  tax_code TEXT NOT NULL CHECK (tax_code IN ('ENREGISTREMENT', 'PUBLICITE', 'TIMBRE', 'PROMESSE')),
  base_centimes INTEGER NOT NULL CHECK (base_centimes >= 0),
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0),
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes >= 0),
  legal_ref TEXT NOT NULL,
  opn_account_code TEXT NOT NULL DEFAULT 'OPN' CHECK (opn_account_code = 'OPN'),
  opn_cheque_id INTEGER,
  paid_on TEXT,
  tax_receipt_no TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (opn_cheque_id, opn_account_code) REFERENCES instruments(id, account_code)
);

CREATE TABLE IF NOT EXISTS opn_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_category TEXT NOT NULL CHECK (expense_category IN (
    'rent', 'salary', 'cnas', 'g50_tva', 'insurance', 'supplies', 'disbursement', 'opn_provision_refund'
  )),
  payee_name TEXT NOT NULL,
  amount_centimes INTEGER NOT NULL CHECK (amount_centimes > 0),
  supporting_doc_ref TEXT NOT NULL,
  opn_account_code TEXT NOT NULL DEFAULT 'OPN' CHECK (opn_account_code = 'OPN'),
  opn_instrument_id INTEGER NOT NULL,
  dossier_id INTEGER REFERENCES dossiers(id),
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  FOREIGN KEY (opn_instrument_id, opn_account_code) REFERENCES instruments(id, account_code)
);

-- 9. IMMUTABLE COMPLIANCE LOG, GAZETTE VERIFICATIONS & DISABLED STUBS
CREATE TABLE IF NOT EXISTS compliance_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'RULE_VIOLATION_BLOCKED', 'RULE_WARNING_OVERRIDDEN', 'CTRF_EXPORT_DECISION', 'RECONCILIATION_DISCREPANCY', 'TARIFF_CONFIG_VERIFIED'
  )),
  rule_code TEXT NOT NULL,
  account_code TEXT CHECK (account_code IN ('SDC', 'OPN')),
  dossier_id INTEGER REFERENCES dossiers(id),
  details_json TEXT NOT NULL,
  operator_name TEXT NOT NULL CHECK (length(trim(operator_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tariff_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tariff_version_id INTEGER NOT NULL REFERENCES tariff_versions(id),
  target_table TEXT NOT NULL CHECK (target_table IN (
    'tariff_versions', 'tariff_fee_brackets', 'tariff_fixed_acts', 'tariff_tax_rules'
  )),
  target_row_id INTEGER NOT NULL,
  field_or_code TEXT NOT NULL,
  gazette_ref TEXT NOT NULL CHECK (length(trim(gazette_ref)) > 0),
  compliance_attempt_id INTEGER NOT NULL REFERENCES compliance_attempts(id),
  verified_by TEXT NOT NULL CHECK (length(trim(verified_by)) > 0),
  verified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS disabled_feature_stubs (
  feature_key TEXT PRIMARY KEY CHECK (feature_key IN (
    'FEE_BRIDGE', 'DISTRIBUTION', 'LOAN_RELEASE', 'PROMOTEUR_BATCH', 'SELLER_CAPITAL_GAINS', 'ESCROW_4_7_4_8'
  )),
  status TEXT NOT NULL CHECK (status IN ('DISABLED_CONFLICT', 'PERMANENTLY_PROHIBITED', 'DEFERRED_V2')),
  open_question_ref TEXT NOT NULL
);
