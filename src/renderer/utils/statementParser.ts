import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { RawStatementRow } from '../../domain/statements';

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
      lineDate: pickField(rec, ['lineDate', 'date', 'date_operation', 'تاريخ_العملية', 'التاريخ']),
      valueDate: pickField(rec, ['valueDate', 'date_valeur', 'تاريخ_القيمة']),
      debit: pickField(rec, ['debit', 'débit', 'مدين']),
      credit: pickField(rec, ['credit', 'crédit', 'دائن']),
      direction: pickField(rec, ['direction', 'sens', 'الاتجاه']),
      amount: pickField(rec, ['amount', 'montant', 'المبلغ']),
      bankReference: pickField(rec, ['bankReference', 'reference', 'ref', 'référence', 'المرجع']),
      label: pickField(rec, ['label', 'libelle', 'libellé', 'البيان']),
    }));
}

export async function parseStatementFile(file: File): Promise<{ rows: RawStatementRow[]; fileHash: string }> {
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest('SHA-256', buf);
  const hashHex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const wb = XLSX.read(buf, { type: 'array' });
    const firstSheet = wb.SheetNames[0];
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
    return { rows: normalizeParsedRecords(records), fileHash: hashHex };
  }

  const text = new TextDecoder('utf-8').decode(buf);
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: true,
  });
  return { rows: normalizeParsedRecords(parsed.data), fileHash: hashHex };
}
