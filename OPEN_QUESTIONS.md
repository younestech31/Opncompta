# Open Questions & Disabled Stubs (`OPEN_QUESTIONS.md`)

**Authority Rule:** Header box and Sections 1–4 (Edition 3) of `docs/etude-finances-cheques-notariat-algerie.md` override Sections 5–14 wherever they conflict. All conflicting features are left as disabled stubs until resolved below.

---

## 1. `SDC → OPN` Fee Bridge (`FEE_BRIDGE`) — **PERMANENTLY PROHIBITED**
- **Conflicting sections:**
  - *Authoritative (Sec. 1–4):* Header box, Sec. 1, Sec. 2.2 (Art. 42), Sec. 2.3 (*«لا جسر ينقل الوديعة إلى OPN لتغطية رسم أو أتعاب أو كراء»*), Sec. 3.2, Sec. 3.6 (*«لا صك من دفتر SDC لأمر OPN، ولا تحويل داخلي بين الرقمين»*), Sec. 4.1, Sec. 4.4.
  - *Reference (Sec. 5–14):* Sec. 5, Sec. 6.5, Sec. 10, Sec. 12.1 (`FeeBridge`), Sec. 12.2 (Rules 1–2), Sec. 12.3 (#1, #3), Sec. 12.5 (#3), Sec. 14.
- **Decision (User Confirmed):** Permanently prohibited. Fees and VAT are collected directly into `OPN`.

---

## 2. Account for Registration/Publicity Fees & Seller Capital-Gains Tax (`SELLER_CAPITAL_GAINS`)
- **Conflicting sections:**
  - *Authoritative (Sec. 1–4):* Header box (*«رسوم تسجيل العقد وإشهره تُدفع من OPN»*), Sec. 1, Sec. 2.2 (Art. 40 §1), Sec. 2.3, Sec. 3.3, Sec. 3.5 (lists *المحافظة* and *قابض التسجيل* as forbidden payees on `SDC`), Sec. 4.3.
  - *Reference (Sec. 5–14):* Sec. 5.3, Sec. 6.5, Sec. 7.1, Sec. 7.2, Sec. 10, Sec. 12.1 (`TaxLine.sdc_cheque_id`), Sec. 14.
- **Decision & Open Question:** Registration and publicity fees always live on `OPN`. Seller capital-gains tax (*الضريبة على فائض القيمة — IRG Plus-Value*) is left as a **disabled stub** (`SELLER_CAPITAL_GAINS`).
- **Question for Notary:** When the sale price does not pass through `SDC` for distribution to the seller, how is the seller's capital-gains tax collected/remitted (e.g., separate direct `OPN` tax collection from seller, or buyer/seller direct payment at *قباضة الضرائب*)?

---

## 3. Non-Tax-Debt `SDC` Disbursements (`DISTRIBUTION`, `LOAN_RELEASE`, `PROMOTEUR_BATCH`) & Approved `PROMOTER_PAYOUT` Exception
- **Conflicting sections:**
  - *Authoritative (Sec. 1–4):* Header box (*«لا يُصرف منه شيء، إلا دين الزبون لدى قباضة الضرائب... ويُرد الباقي»*), Sec. 1, Sec. 2.3, Sec. 3.2, Sec. 3.5, Sec. 4.1, Sec. 4.2, Sec. 4.5, Sec. 4.6 (*«كشف الرهون ودين البنك المرتهن لا يُقطعان من SDC»*).
  - *Reference (Sec. 5–14):* Sec. 5.4, Sec. 6.5, Sec. 8.2–8.5, Sec. 9.4, Sec. 12.1 (`Distribution`, `PromoteurBatch`, `Loan`), Sec. 12.3 (#5, #6), Sec. 14.
- **Decision (Updated for Promoters Module v1):**
  - **Narrowed Approval (`PROMOTER_PAYOUT`):** Within `SDC` only, the notary may issue **one consolidated SDC cheque or outgoing transfer** (`sdc_role = 'PROMOTER_PAYOUT'`) payable strictly to the legal entity name of **one** real-estate promoter (`مرقي عقاري`), summing **only statement-cleared, unreserved green deposits** (`status = 'suspended'`, incoming instrument `'cleared'`) across one or several projects of that promoter, with **zero deductions, zero splitting, and zero Decree 13-431 milestone/5% retentions**.
  - **Still Disabled (`DISABLED_CONFLICT`):** `DISTRIBUTION` (seller/mortgagee/creditor payouts on `vente_ancien`), general `LOAN_RELEASE`, `PROMOTEUR_BATCH` (automatic Decree 13-431 percentages/5% retention), `FEE_BRIDGE`, `SELLER_CAPITAL_GAINS`, and `ESCROW_4_7_4_8` remain closed.
- **Question for Notary:** Keep `DISTRIBUTION`, mortgage debt deductions, and Decree 13-431 retention logic disabled unless backed by explicit statutory/regulatory authorization.

---

## 4. Sec. 4.7–4.8 Judicial, Succession & Contractual Escrows (`ESCROW_4_7_4_8`)
- **Conflicting sections:**
  - *Authoritative Sec. 3.2* (tax-status document only; tax office + depositor payees only) vs. *Authoritative Sec. 4.7–4.8* (liquidation, partition judgment, minor/absentee judicial authorization, contractual *séquestre*).
- **Decision (v1):** Blocked in v1 (`DEFERRED_V2`). When added in v2, deposits will require **both** the tax-status document and the judicial/contractual release document, with no split payees.

---

## 5. `OPN_PROVISION_REFUND` vs `SDC_DEPOSIT_REFUND`
- **Conflicting sections:** Sec. 3.5 (OPN forbidden payee *"صاحب وديعة على سبيل ردّها"*) vs. Sec. 3.3 (Art. 6 refund) & Sec. 4.3 (OPN provision surplus refund).
- **Decision (User Confirmed):** `OPN` may issue refunds strictly for excess `OPN` fee/tax provisions or cancelled Art. 6 advances (`OPN_PROVISION_REFUND`), capped per dossier at cleared `OPN` provisions collected, and completely distinct from `SDC_DEPOSIT_REFUND`.

---

## 6. `CONFIG_TODO` Values Awaiting Official Gazette Verification
While any rate, bracket, fixed act, VAT rate, or cash ceiling marked `CONFIG_TODO = 1` is used by a receipt, SQLite enforces **draft-only** receipts (`receipt_status = 'draft'`). Deadlines and alert thresholds emit warnings only. Clearing any flag to `0` requires `verified_by`, `verified_at`, a Official Gazette reference (`gazette_ref`), and logs `TARIFF_CONFIG_VERIFIED`.

- `tva_rate_bps` (seed placeholder: `1900` = 19%) — `CONFIG_TODO`
- `cash_ceiling_centimes` (seed placeholder: `10,000,000` centimes = 100,000 DZD) — `CONFIG_TODO`
- `tariff_tax_rules` (`ENREGISTREMENT` 5%, `PUBLICITE` 1%, `PROMESSE` 2.5%, `TIMBRE` fixed/table) — `CONFIG_TODO`
- `tariff_fixed_acts` (Decree 08-243 Annex fixed acts: procuration, dépôt, attestation, mainlevée, donation, etc.) — `CONFIG_TODO`
- `registration_deadline_days` (seed placeholder: `30` days) — `CONFIG_TODO` (warning only)
- `publicity_alert_days` (seed placeholder: `20` days) — `CONFIG_TODO` (warning only)
- `dormant_deposit_days` (seed placeholder: `90` days) — `CONFIG_TODO` (warning only)
- `fgcmpi_expiry_alert_days` (seed placeholder: `30` days) — `CONFIG_TODO` (warning only)
