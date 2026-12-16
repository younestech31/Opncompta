import { DomainComplianceError } from './errors';

export type DisabledFeatureKey =
  | 'FEE_BRIDGE'
  | 'DISTRIBUTION'
  | 'LOAN_RELEASE'
  | 'PROMOTEUR_BATCH'
  | 'SELLER_CAPITAL_GAINS'
  | 'ESCROW_4_7_4_8';

export interface DisabledStubDescriptor {
  featureKey: DisabledFeatureKey;
  status: 'PERMANENTLY_PROHIBITED' | 'DISABLED_CONFLICT' | 'DEFERRED_V2';
  titleAr: string;
  titleFr: string;
  sectionRefs: string;
  openQuestionRef: string;
  reasonAr: string;
}

export const DISABLED_FEATURE_STUBS: readonly DisabledStubDescriptor[] = [
  {
    featureKey: 'FEE_BRIDGE',
    status: 'PERMANENTLY_PROHIBITED',
    titleAr: 'جسر الأتعاب SDC → OPN',
    titleFr: 'Pont honoraires SDC → OPN',
    sectionRefs: 'القسم 1–4 و 3.6 (محظور) مقابل 5، 6.5، 10، 12.1',
    openQuestionRef: 'OPEN_QUESTIONS.md #1',
    reasonAr: 'محظور نهائياً بقرار الموثق والقاعدة الآمرة: الأتعاب والرسم على القيمة المضافة تُقبض مباشرة في OPN.',
  },
  {
    featureKey: 'DISTRIBUTION',
    status: 'DISABLED_CONFLICT',
    titleAr: 'جدول توزيع الثمن على البائع والدائنين من SDC',
    titleFr: 'Tableau de distribution vendeur/créanciers',
    sectionRefs: 'القسم 3.2، 4.1، 4.6 مقابل 5.4، 6.5',
    openQuestionRef: 'OPEN_QUESTIONS.md #3',
    reasonAr: 'معطّل بانتظار البت: القراءة السائدة (SDC) تحصر الصرف في صك القباضة وصك رد الباقي للزبون.',
  },
  {
    featureKey: 'LOAN_RELEASE',
    status: 'DISABLED_CONFLICT',
    titleAr: 'تحرير أموال القروض البنكية للبائع أو المرقي من SDC',
    titleFr: 'Déblocage prêts bancaires',
    sectionRefs: 'القسم 4.5 مقابل 8.2–8.5',
    openQuestionRef: 'OPEN_QUESTIONS.md #3',
    reasonAr: 'معطّل بانتظار البت: في القراءة الأولى تسوية مال القرض في SDC تقتصر على الوضعية الجبائية ورد الباقي.',
  },
  {
    featureKey: 'PROMOTEUR_BATCH',
    status: 'DISABLED_CONFLICT',
    titleAr: 'الدفعات التلقائية وفق المرسوم 13-431 (اقتطاع 5% ومراحل التقدم)',
    titleFr: 'Lots promoteur automatisés Décret 13-431 (retenue 5%)',
    sectionRefs: 'القسم 3.2، 4.9 مقابل 6.5، 9.4، 12.1',
    openQuestionRef: 'OPEN_QUESTIONS.md #3',
    reasonAr: 'المعطّل هو الاقتطاع الآلي ونِسب مراحل الإنجاز للمرسوم 13-431؛ أما الشيك الموحد للمرقي بعد رصد الكشف كاملاً دون اقتطاعات فمتاح داخل مساحة SDC.',
  },
  {
    featureKey: 'SELLER_CAPITAL_GAINS',
    status: 'DISABLED_CONFLICT',
    titleAr: 'الضريبة على فائض القيمة العقارية للبائع',
    titleFr: 'IRG Plus-value immobilière',
    sectionRefs: 'القسم 1–4 مقابل 7.1–7.2',
    openQuestionRef: 'OPEN_QUESTIONS.md #2',
    reasonAr: 'معطّل مؤقتاً حتى تأكيد مسار تدفق ثمن البيع وكيفية تحصيل ضريبة فائض القيمة.',
  },
  {
    featureKey: 'ESCROW_4_7_4_8',
    status: 'DEFERRED_V2',
    titleAr: 'ودائع الشركات والقسمة والتركات والضمان الاتفاقي',
    titleFr: 'Séquestres judiciaires / succession / conventionnels',
    sectionRefs: 'القسم 3.2 مقابل 4.7–4.8',
    openQuestionRef: 'OPEN_QUESTIONS.md #4',
    reasonAr: 'مؤجل للإصدار الثاني: عند إضافته سيشترط وثيقة الوضعية الجبائية مع الإذن القضائي/التعاقدي دون تجزئة.',
  },
];

export function invokeDisabledStub(featureKey: DisabledFeatureKey, accountCode: 'SDC' | 'OPN' | null = null): never {
  const stub = DISABLED_FEATURE_STUBS.find((s) => s.featureKey === featureKey);
  throw new DomainComplianceError(
    `ERR_STUB_${featureKey}`,
    accountCode,
    null,
    { featureKey, openQuestionRef: stub?.openQuestionRef ?? 'OPEN_QUESTIONS.md' },
    stub ? `${stub.titleAr}: ${stub.reasonAr}` : `الميزة ${featureKey} معطّلة.`
  );
}
