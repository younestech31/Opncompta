import { integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

export const treasuryAccounts = sqliteTable('treasury_accounts', {
  code: text('code').primaryKey(),
  accountNumber: text('account_number').notNull().unique(),
  certificateTitle: text('certificate_title').notNull(),
  certificateRef: text('certificate_ref').notNull(),
  openedAt: text('opened_at').notNull(),
  authorizedSignatory: text('authorized_signatory').notNull(),
  certificateScanPath: text('certificate_scan_path'),
  createdAt: text('created_at').notNull(),
});

export const ledgerAccounts = sqliteTable('ledger_accounts', {
  code: text('code').primaryKey(),
  accountCode: text('account_code').notNull(),
  labelAr: text('label_ar').notNull(),
  labelFr: text('label_fr').notNull(),
  normalSide: text('normal_side').notNull(),
});

export const chequeBooks = sqliteTable('cheque_books', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  accountCode: text('account_code').notNull(),
  bookLabel: text('book_label').notNull(),
  seriesFrom: integer('series_from').notNull(),
  seriesTo: integer('series_to').notNull(),
  nextExpectedNumber: integer('next_expected_number').notNull(),
  status: text('status').notNull(),
  issuedAt: text('issued_at').notNull(),
  closedAt: text('closed_at'),
  closureReason: text('closure_reason'),
  createdAt: text('created_at').notNull(),
});

export const tariffVersions = sqliteTable('tariff_versions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  versionCode: text('version_code').notNull().unique(),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to'),
  financeLawRef: text('finance_law_ref').notNull(),
  tvaRateBps: integer('tva_rate_bps').notNull(),
  tvaIsConfigTodo: integer('tva_is_config_todo').notNull().default(1),
  feeBracketsIsConfigTodo: integer('fee_brackets_is_config_todo').notNull().default(0),
  cashCeilingCentimes: integer('cash_ceiling_centimes').notNull(),
  cashCeilingIsConfigTodo: integer('cash_ceiling_is_config_todo').notNull().default(1),
  chequePresentDomesticDays: integer('cheque_present_domestic_days').notNull().default(20),
  chequePresentMedDays: integer('cheque_present_med_days').notNull().default(30),
  chequePresentOtherDays: integer('cheque_present_other_days').notNull().default(70),
  registrationDeadlineDays: integer('registration_deadline_days').notNull(),
  registrationDeadlineIsConfigTodo: integer('registration_deadline_is_config_todo').notNull().default(1),
  publicityAlertDays: integer('publicity_alert_days').notNull(),
  publicityAlertIsConfigTodo: integer('publicity_alert_is_config_todo').notNull().default(1),
  dormantDepositDays: integer('dormant_deposit_days').notNull(),
  dormantDepositIsConfigTodo: integer('dormant_deposit_is_config_todo').notNull().default(1),
  fgcmpiExpiryAlertDays: integer('fgcmpi_expiry_alert_days').notNull(),
  fgcmpiAlertIsConfigTodo: integer('fgcmpi_alert_is_config_todo').notNull().default(1),
  createdAt: text('created_at').notNull(),
});

export const officeConfig = sqliteTable('office_config', {
  id: integer('id').primaryKey(),
  notaryName: text('notary_name').notNull(),
  officeAddress: text('office_address').notNull(),
  wilayaTreasury: text('wilaya_treasury').notNull(),
  assujettiTva: integer('assujetti_tva').notNull(),
  activeTariffVersionId: integer('active_tariff_version_id'),
  dbCipherMode: text('db_cipher_mode').notNull().default('sqlcipher'),
  lastEncryptedBackupAt: text('last_encrypted_backup_at'),
  createdAt: text('created_at').notNull(),
});

export const parties = sqliteTable('parties', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  partyType: text('party_type').notNull(),
  isResident: integer('is_resident').notNull().default(1),
  fullName: text('full_name').notNull(),
  birthDate: text('birth_date'),
  address: text('address').notNull(),
  nin: text('nin'),
  passportOrForeignId: text('passport_or_foreign_id'),
  rcNumber: text('rc_number'),
  nif: text('nif'),
  promoterRegNumber: text('promoter_reg_number'),
  beneficialOwnerName: text('beneficial_owner_name'),
  beneficialOwnerDeclaredAt: text('beneficial_owner_declared_at'),
  idDocRef: text('id_doc_ref'),
  createdAt: text('created_at').notNull(),
});

export const dossiers = sqliteTable('dossiers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dossierNumber: text('dossier_number').notNull().unique(),
  dossierType: text('dossier_type').notNull(),
  taxProfile: text('tax_profile').notNull(),
  status: text('status').notNull(),
  tariffVersionId: integer('tariff_version_id').notNull(),
  prixDeclareCentimes: integer('prix_declare_centimes').notNull().default(0),
  valeurRetenueCentimes: integer('valeur_retenue_centimes'),
  feeBaseCentimes: integer('fee_base_centimes').notNull(),
  propertyRef: text('property_ref'),
  conservationFonciere: text('conservation_fonciere'),
  feePayerPartyId: integer('fee_payer_party_id'),
  signedAt: text('signed_at'),
  registeredAt: text('registered_at'),
  publishedAt: text('published_at'),
  closedAt: text('closed_at'),
  operatorName: text('operator_name').notNull(),
  createdAt: text('created_at').notNull(),
});

export const dossierParties = sqliteTable(
  'dossier_parties',
  {
    dossierId: integer('dossier_id').notNull(),
    partyId: integer('party_id').notNull(),
    role: text('role').notNull(),
    proxyRef: text('proxy_ref'),
    proxyAllowsPriceReceipt: integer('proxy_allows_price_receipt').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.dossierId, t.partyId, t.role] })]
);

export const instruments = sqliteTable('instruments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  internalRef: text('internal_ref').notNull().unique(),
  accountCode: text('account_code').notNull(),
  direction: text('direction').notNull(),
  kind: text('kind').notNull(),
  sdcRole: text('sdc_role'),
  opnRole: text('opn_role'),
  dossierId: integer('dossier_id'),
  partyId: integer('party_id'),
  sdcDepositId: integer('sdc_deposit_id'),
  taxClearanceDocId: integer('tax_clearance_doc_id'),
  promoterBatchId: integer('promoter_batch_id'),
  bookId: integer('book_id'),
  chequeNumberInt: integer('cheque_number_int'),
  instrumentNumber: text('instrument_number').notNull(),
  externalRef: text('external_ref'),
  drawerBank: text('drawer_bank'),
  drawerName: text('drawer_name').notNull(),
  payeeName: text('payee_name').notNull(),
  originZone: text('origin_zone').notNull().default('DZ'),
  isCrossed: integer('is_crossed').notNull().default(1),
  isNonEndorsable: integer('is_non_endorsable').notNull().default(1),
  amountCentimes: integer('amount_centimes').notNull(),
  issueDate: text('issue_date').notNull(),
  receiptDate: text('receipt_date'),
  depositSlipId: integer('deposit_slip_id'),
  depositDate: text('deposit_date'),
  clearanceDate: text('clearance_date'),
  status: text('status').notNull(),
  rejectionReason: text('rejection_reason'),
  cancellationReason: text('cancellation_reason'),
  scanPath: text('scan_path'),
  postedEntryId: integer('posted_entry_id'),
  operatorName: text('operator_name').notNull(),
  createdAt: text('created_at').notNull(),
});

export const promoterProjects = sqliteTable('promoter_projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  promoterPartyId: integer('promoter_party_id').notNull(),
  projectName: text('project_name').notNull(),
  projectRef: text('project_ref').notNull().unique(),
  fgcmpiCertRef: text('fgcmpi_cert_ref'),
  fgcmpiExpiresAt: text('fgcmpi_expires_at'),
  operatorName: text('operator_name').notNull(),
  createdAt: text('created_at').notNull(),
});

export const promoterPayoutBatches = sqliteTable('promoter_payout_batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchRef: text('batch_ref').notNull().unique(),
  sdcAccountCode: text('sdc_account_code').notNull().default('SDC'),
  promoterPartyId: integer('promoter_party_id').notNull(),
  paymentMethod: text('payment_method'),
  instrumentId: integer('instrument_id').unique(),
  totalAmountCentimes: integer('total_amount_centimes').notNull(),
  status: text('status').notNull(),
  issueDate: text('issue_date'),
  externalRef: text('external_ref'),
  notes: text('notes'),
  operatorName: text('operator_name').notNull(),
  createdAt: text('created_at').notNull(),
  issuedAt: text('issued_at'),
  paidAt: text('paid_at'),
  cancelledAt: text('cancelled_at'),
});

export const promoterPayoutBatchItems = sqliteTable('promoter_payout_batch_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').notNull(),
  depositId: integer('deposit_id').notNull(),
  dossierId: integer('dossier_id'),
  projectId: integer('project_id'),
  amountCentimes: integer('amount_centimes').notNull(),
});

export const journalEntries = sqliteTable(
  'journal_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountCode: text('account_code').notNull(),
    entryDate: text('entry_date').notNull(),
    entryType: text('entry_type').notNull(),
    debitAccount: text('debit_account').notNull(),
    creditAccount: text('credit_account').notNull(),
    amountCentimes: integer('amount_centimes').notNull(),
    dossierId: integer('dossier_id'),
    instrumentId: integer('instrument_id'),
    documentRef: text('document_ref').notNull(),
    description: text('description').notNull(),
    reversesEntryId: integer('reverses_entry_id').unique(),
    operatorName: text('operator_name').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [unique().on(t.id, t.accountCode)]
);
