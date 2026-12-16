export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year === 0 || month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1];
}

export function addDaysIso(dateIso: string, days: number): string {
  const baseMs = Date.parse(`${dateIso.slice(0, 10)}T00:00:00Z`);
  return new Date(baseMs + days * 86400000).toISOString().slice(0, 10);
}

export function addCalendarMonthsIso(dateIso: string, months: number): string {
  const clean = dateIso.slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  const targetMonthIndex = (m - 1) + months;
  const year = y + Math.floor(targetMonthIndex / 12);
  const month0 = ((targetMonthIndex % 12) + 12) % 12;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month0];
  const clampedDay = Math.min(d, daysInMonth);
  return `${String(year).padStart(4, '0')}-${String(month0 + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  return Math.floor((toMs - fromMs) / 86400000);
}

