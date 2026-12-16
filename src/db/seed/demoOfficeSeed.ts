import { SqliteDb } from '../interfaces';
import { NotaryService } from '../repositories/notaryService';

export function seedDemoOfficeDataIfEmpty(db: SqliteDb): void {
  const service = new NotaryService(db);
  service.ensureBaseline();

  const accounts = service.getTreasuryAccounts();
  if (accounts.length === 2) {
    return; // Already initialized
  }

  const op = 'الأستاذة سلمى بن عمار (الموثقة)';

  service.setupOfficeAndAccounts({
    office: {
      notaryName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
      officeAddress: 'شارع ديدوش مراد، رقم 42، الجزائر الوسطى',
      wilayaTreasury: 'خزينة ولاية الجزائر',
      assujettiTva: true,
    },
    sdcAccount: {
      code: 'SDC',
      accountNumber: '008-16-0004129-88',
      certificateTitle: 'SDC — حساب ودائع الزبائن لدى خزينة ولاية الجزائر',
      certificateRef: 'CERT-TR-2026-SDC-412',
      openedAt: '2026-01-15',
      authorizedSignatory: 'سلمى بن عمار',
    },
    opnAccount: {
      code: 'OPN',
      accountNumber: '008-16-0004130-15',
      certificateTitle: 'OPN — حساب المكتب لدى خزينة ولاية الجزائر',
      certificateRef: 'CERT-TR-2026-OPN-413',
      openedAt: '2026-01-15',
      authorizedSignatory: 'سلمى بن عمار',
    },
    sdcFirstBook: {
      bookLabel: 'دفتر SDC-01',
      seriesFrom: 1001,
      seriesTo: 1050,
      issuedAt: '2026-01-15',
    },
    opnFirstBook: {
      bookLabel: 'دفتر OPN-01',
      seriesFrom: 2001,
      seriesTo: 2050,
      issuedAt: '2026-01-15',
    },
    operatorName: op,
  });

  // Seed parties
  const buyerId = service.createParty({
    partyType: 'natural',
    isResident: true,
    fullName: 'كريم منصوري',
    birthDate: '1984-05-12',
    address: 'حي المرادية، الجزائر',
    nin: '108416000451230001',
    operatorName: op,
  });
  const sellerId = service.createParty({
    partyType: 'natural',
    isResident: false,
    fullName: 'نادية قاسمي',
    birthDate: '1978-11-03',
    address: 'ليون، فرنسا',
    passportOrForeignId: 'FR-PASS-8841209',
    operatorName: op,
  });
  const corpId = service.createParty({
    partyType: 'legal',
    isResident: true,
    fullName: 'شركة البنيان المتوسطي ذ.م.م',
    address: 'المنطقة الصناعية رويبة، الجزائر',
    rcNumber: '16/00-994120B21',
    nif: '002116099412044',
    beneficialOwnerName: 'محمد أمين زروال',
    beneficialOwnerDeclaredAt: '2026-06-01',
    operatorName: op,
  });

  // Seed 2 dossiers
  const d1 = service.createDossier({
    dossierNumber: 'DOS-2026-014',
    dossierType: 'vente_ancien',
    taxProfile: 'ancien',
    prixDeclareCentimes: 1_000_000_000, // 10,000,000 DZD
    propertyRef: 'دفتر عقاري رقم 442/بئر مراد رايس',
    conservationFonciere: 'المحافظة العقارية لبئر مراد رايس',
    feePayerPartyId: buyerId,
    parties: [
      { partyId: buyerId, role: 'buyer' },
      { partyId: sellerId, role: 'seller' },
    ],
    releaseConditions: [{ conditionType: 'publication', description: 'إشهار عقد البيع بالمحافظة العقارية' }],
    operatorName: op,
  });
  service.fulfillReleaseCondition(
    service.getDossiers().find((d) => d.id === d1)!.releaseConditions[0].id,
    'PUB-2026-9910',
    op
  );
  service.updateDossierMilestones({
    dossierId: d1,
    status: 'signed',
    signedAt: '2026-11-10',
    operatorName: op,
  });

  const d2 = service.createDossier({
    dossierNumber: 'DOS-2026-019',
    dossierType: 'hypotheque',
    taxProfile: 'ancien',
    prixDeclareCentimes: 200_000_000, // 2,000,000 DZD
    propertyRef: 'عقد رسمي 118/رويبة',
    conservationFonciere: 'المحافظة العقارية للرويبة',
    feePayerPartyId: corpId,
    parties: [{ partyId: corpId, role: 'borrower' }],
    operatorName: op,
  });

  // Seed 1 SDC incoming cheque -> deposited -> statement matched -> cleared & suspended
  // Unified Study §1 #1: buyer pays 1/5th price, seller (نادية قاسمي) is beneficiary of remaining balance
  const sdcIn = service.recordIncomingInstrument({
    accountCode: 'SDC',
    kind: 'bank_cheque',
    dossierId: d1,
    partyId: buyerId,
    beneficiaryPartyId: sellerId,
    sdcDepositKind: 'price_fifth',
    instrumentNumber: 'BNA-550129',
    drawerBank: 'البنك الوطني الجزائري BNA',
    drawerName: 'كريم منصوري',
    payeeName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
    originZone: 'DZ',
    amountCentimes: 50_000_000, // 500,000 DZD escrow deposit
    issueDate: '2026-12-01',
    markInHandImmediately: true,
    contractSignedAt: '2026-11-10',
    taxRequestFiledAt: '2026-11-15',
    taxRequestReceiptRef: 'REQ-2026-014',
    operatorName: op,
  });

  service.createDepositSlipAndDeposit({
    accountCode: 'SDC',
    slipNumber: 'SLIP-SDC-2026-001',
    depositedAt: '2026-12-02',
    instrumentIds: [sdcIn.instrumentId],
    operatorName: op,
  });

  // Also record a second incoming SDC cheque still in hand approaching 20-day presentation alert
  service.recordIncomingInstrument({
    accountCode: 'SDC',
    kind: 'personal_cheque',
    dossierId: d2,
    partyId: corpId,
    sdcDepositKind: 'arrhes',
    instrumentNumber: 'CPA-774102',
    drawerBank: 'القرض الشعبي الجزائري CPA',
    drawerName: 'شركة البنيان المتوسطي ذ.م.م',
    payeeName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
    originZone: 'DZ',
    amountCentimes: 30_000_000, // 300,000 DZD
    issueDate: '2026-11-28',
    markInHandImmediately: true,
    operatorName: op,
  });

  // Seed 1 OPN incoming cheque for registration + publicity + fees -> deposited
  const opnIn = service.recordIncomingInstrument({
    accountCode: 'OPN',
    kind: 'bank_cheque',
    dossierId: d1,
    partyId: buyerId,
    opnIntakeTarget: 'OPN_TAX_PROVISIONS',
    instrumentNumber: 'BEA-883201',
    drawerBank: 'بنك الجزائر الخارجي BEA',
    drawerName: 'كريم منصوري',
    payeeName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
    originZone: 'DZ',
    amountCentimes: 73_685_000, // 736,850 DZD (500k enreg + 100k pub + 136,850 fees TTC)
    issueDate: '2026-12-02',
    markInHandImmediately: true,
    operatorName: op,
  });
  service.createDepositSlipAndDeposit({
    accountCode: 'OPN',
    slipNumber: 'SLIP-OPN-2026-001',
    depositedAt: '2026-12-03',
    instrumentIds: [opnIn.instrumentId],
    opnIntakeTarget: 'OPN_TAX_PROVISIONS',
    operatorName: op,
  });

  // Import SDC statement matching first deposit + one unallocated SDC credit
  const sdcSt = service.importTreasuryStatement({
    accountCode: 'SDC',
    periodMonth: '2026-12',
    openingBalanceCentimes: 0,
    closingBalanceCentimes: 62_000_000, // 500,000 DZD matched + 120,000 DZD unallocated
    sourceFilename: 'releve-sdc-2026-12.csv',
    fileHash: 'demo-sdc-2026-12',
    rows: [
      {
        lineDate: '2026-12-04',
        valueDate: '2026-12-04',
        credit: '500000.00',
        bankReference: 'TR-SDC-2026-001',
        label: 'Encaissement chèque BNA-550129',
      },
      {
        lineDate: '2026-12-06',
        valueDate: '2026-12-06',
        credit: '120000.00',
        bankReference: 'TR-SDC-2026-UNALLOC-002',
        label: 'Virement reçu sans référence dossier',
      },
    ],
    operatorName: op,
  });

  const sdcLine1 = db.get<{ id: number }>(
    `SELECT id FROM treasury_statement_lines WHERE statement_id = ? AND bank_reference = 'TR-SDC-2026-001'`,
    [sdcSt.statementId]
  )!;
  service.matchStatementLineToInstrument({
    statementLineId: sdcLine1.id,
    instrumentId: sdcIn.instrumentId,
    operatorName: op,
  });

  // Import OPN statement matching OPN deposit
  const opnSt = service.importTreasuryStatement({
    accountCode: 'OPN',
    periodMonth: '2026-12',
    openingBalanceCentimes: 0,
    closingBalanceCentimes: 73_685_000,
    sourceFilename: 'releve-opn-2026-12.csv',
    fileHash: 'demo-opn-2026-12',
    rows: [
      {
        lineDate: '2026-12-05',
        valueDate: '2026-12-05',
        credit: '736850.00',
        bankReference: 'TR-OPN-2026-001',
        label: 'Encaissement chèque BEA-883201 (Droits + Honoraires)',
      },
    ],
    operatorName: op,
  });
  const opnLine1 = db.get<{ id: number }>(
    `SELECT id FROM treasury_statement_lines WHERE statement_id = ? AND bank_reference = 'TR-OPN-2026-001'`,
    [opnSt.statementId]
  )!;
  service.matchStatementLineToInstrument({
    statementLineId: opnLine1.id,
    instrumentId: opnIn.instrumentId,
    opnIntakeTarget: 'OPN_TAX_PROVISIONS',
    operatorName: op,
  });

  // Seed 1 draft 3-section receipt on OPN (draft because TVA/tax rules still carry CONFIG_TODO)
  service.createOpnReceipt({
    receiptNumber: 'REC-OPN-2026-001',
    requestedStatus: 'draft',
    dossierId: d1,
    payerPartyId: buyerId,
    actType: 'vente_ancien',
    taxProfile: 'ancien',
    prixDeclareCentimes: 1_000_000_000,
    clientDisbursementsCentimes: 0,
    paidByCash: false,
    isArt6Advance: false,
    operatorName: op,
  });

  // Seed demo real estate promoter + 2 projects (one with expired FGCMPI warning) + VEFA in-office & on-slip deposits
  const promoterId = service.createParty({
    partyType: 'legal',
    isResident: true,
    fullName: 'شركة العمران الترقوي ش.ذ.م.م',
    address: 'حي دالي إبراهيم، الجزائر',
    rcNumber: '16/00-441082B22',
    nif: '002216044108219',
    promoterRegNumber: 'AG-PROM-2022-0419',
    beneficialOwnerName: 'طارق بن يوسف',
    beneficialOwnerDeclaredAt: '2026-05-10',
    operatorName: op,
  });

  const projJasmine = service.createPromoterProject({
    promoterPartyId: promoterId,
    projectName: 'إقامة الياسمين — درارية',
    projectRef: 'PRJ-YASMINE-2026',
    fgcmpiCertRef: 'FGCMPI-2026-1140',
    fgcmpiExpiresAt: '2028-06-30',
    operatorName: op,
  });

  const projSahel = service.createPromoterProject({
    promoterPartyId: promoterId,
    projectName: 'أبراج الساحل — زرالدة',
    projectRef: 'PRJ-SAHEL-2026',
    fgcmpiCertRef: 'FGCMPI-2025-0782',
    fgcmpiExpiresAt: '2026-11-30',
    operatorName: op,
  });

  const vefaDossierId = service.createDossier({
    dossierNumber: 'DOS-2026-021',
    dossierType: 'vefa',
    taxProfile: 'vefa',
    prixDeclareCentimes: 1_800_000_000,
    propertyRef: 'حصة سكنية B12 — إقامة الياسمين',
    conservationFonciere: 'المحافظة العقارية للدرارية',
    feePayerPartyId: buyerId,
    parties: [
      { partyId: buyerId, role: 'buyer' },
      { partyId: promoterId, role: 'promoter' },
    ],
    operatorName: op,
  });

  // In-transit VEFA cheque on a separate SDC deposit slip (pending statement clearing — orange layer)
  const vefaTransit = service.recordIncomingInstrument({
    accountCode: 'SDC',
    kind: 'bank_cheque',
    dossierId: vefaDossierId,
    partyId: buyerId,
    promoterPartyId: promoterId,
    promoterProjectId: projJasmine,
    sdcDepositKind: 'vefa_installment',
    instrumentNumber: 'CPA-902140',
    drawerBank: 'القرض الشعبي الجزائري CPA',
    drawerName: 'كريم منصوري',
    payeeName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
    originZone: 'DZ',
    amountCentimes: 40_000_000, // 400,000 DZD on deposit slip
    issueDate: '2026-12-08',
    markInHandImmediately: true,
    operatorName: op,
  });
  service.createDepositSlipAndDeposit({
    accountCode: 'SDC',
    slipNumber: 'SLIP-SDC-2026-002',
    depositedAt: '2026-12-09',
    instrumentIds: [vefaTransit.instrumentId],
    operatorName: op,
  });

  // In-office VEFA cheque (not yet on deposit slip — gray layer)
  service.recordIncomingInstrument({
    accountCode: 'SDC',
    kind: 'bank_cheque',
    dossierId: vefaDossierId,
    partyId: buyerId,
    promoterPartyId: promoterId,
    promoterProjectId: projSahel,
    sdcDepositKind: 'vefa_installment',
    instrumentNumber: 'BDL-331090',
    drawerBank: 'بنك التنمية المحلية BDL',
    drawerName: 'كريم منصوري',
    payeeName: 'مكتب الأستاذة سلمى بن عمار — موثقة',
    originZone: 'DZ',
    amountCentimes: 25_000_000, // 250,000 DZD in office
    issueDate: '2026-12-01',
    markInHandImmediately: true,
    operatorName: op,
  });
}
