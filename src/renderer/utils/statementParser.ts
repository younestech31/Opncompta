import Papa from 'papaparse';
import { RawStatementRow } from '../../domain/statements';

const COLUMN_ALIASES = {
  lineDate: ['lineDate', 'date', 'date_operation', 'تاريخ_العملية', 'التاريخ'],
  valueDate: ['valueDate', 'date_valeur', 'تاريخ_القيمة'],
  debit: ['debit', 'débit', 'مدين'],
  credit: ['credit', 'crédit', 'دائن'],
  direction: ['direction', 'sens', 'الاتجاه'],
  amount: ['amount', 'montant', 'المبلغ'],
  bankReference: ['bankReference', 'reference', 'ref', 'référence', 'المرجع'],
  label: ['label', 'libelle', 'libellé', 'البيان'],
} as const;

function assertUnambiguousHeaders(headers: readonly string[]): void {
  const normalized = headers.map((header) => header.trim().toLowerCase());
  const nonempty = normalized.filter(Boolean);
  if (nonempty.length !== normalized.length) {
    throw new Error('يوجد عمود بلا عنوان في ملف الكشف؛ صحح الملف قبل الاستيراد.');
  }
  if (new Set(nonempty).size !== nonempty.length) {
    throw new Error('عناوين مكررة في ملف الكشف؛ صحح الملف قبل الاستيراد.');
  }
  for (const aliases of Object.values(COLUMN_ALIASES)) {
    const matches = normalized.filter((header) => aliases.some((alias) => alias.toLowerCase() === header));
    if (matches.length > 1) {
      throw new Error('أكثر من عمود يمثل الحقل نفسه في الكشف؛ صحح الملف قبل الاستيراد.');
    }
  }
}

function pickField(record: Record<string, unknown>, candidates: string[]): string | undefined {
  const keys = Object.keys(record);
  for (const cand of candidates) {
    const match = keys.find((k) => k.trim().toLowerCase() === cand.toLowerCase());
    if (match && record[match] !== undefined && record[match] !== null) {
      const val = String(record[match]).trim();
      if (val !== '') return val;
    }
  }
  return undefined;
}

function normalizeParsedRecords(records: Array<Record<string, unknown>>): RawStatementRow[] {
  return records
    .filter((rec) => Object.values(rec).some((v) => String(v ?? '').trim() !== ''))
    .map((rec) => ({
      lineDate: pickField(rec, [...COLUMN_ALIASES.lineDate]),
      valueDate: pickField(rec, [...COLUMN_ALIASES.valueDate]),
      debit: pickField(rec, [...COLUMN_ALIASES.debit]),
      credit: pickField(rec, [...COLUMN_ALIASES.credit]),
      direction: pickField(rec, [...COLUMN_ALIASES.direction]),
      amount: pickField(rec, [...COLUMN_ALIASES.amount]),
      bankReference: pickField(rec, [...COLUMN_ALIASES.bankReference]),
      label: pickField(rec, [...COLUMN_ALIASES.label]),
    }));
}

export async function parseStatementFile(file: File): Promise<{ rows: RawStatementRow[]; fileHash: string }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    throw new Error('استيراد Excel متوقف مؤقتاً بسبب ثغرات أمنية في المكتبة السابقة؛ استخدم CSV بعد التحقق من البيانات.');
  }
  if (!lower.endsWith('.csv')) {
    throw new Error('صيغة الملف غير مدعومة؛ اختر كشفاً بصيغة CSV.');
  }
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest('SHA-256', buf);
  const hashHex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.errors.length > 0 || Object.keys(parsed.meta.renamedHeaders ?? {}).length > 0) {
    throw new Error('تعذر قراءة ملف CSV دون أخطاء أو وُجدت عناوين مكررة؛ لم يُستورد أي سطر.');
  }
  assertUnambiguousHeaders(parsed.meta.fields ?? []);
  return { rows: normalizeParsedRecords(parsed.data), fileHash: hashHex };
}
