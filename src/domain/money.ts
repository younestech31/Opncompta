export type Centimes = number;

export function assertNonNegativeCentimes(value: number, fieldName = 'amount'): Centimes {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid centimes for ${fieldName}: ${value} (must be non-negative safe integer)`);
  }
  return value;
}

export function assertPositiveCentimes(value: number, fieldName = 'amount'): Centimes {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid centimes for ${fieldName}: ${value} (must be positive safe integer)`);
  }
  return value;
}

export function dzdToCentimes(input: number | string): Centimes {
  const raw = typeof input === 'number' ? input.toFixed(2) : input.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error(`Invalid DZD amount format: "${input}"`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const centimes = Number(wholePart) * 100 + Number(paddedFrac);
  if (!Number.isSafeInteger(centimes)) {
    throw new Error(`DZD amount overflows safe integer centimes: "${input}"`);
  }
  return negative ? -centimes : centimes;
}

export function centimesToDzdNumber(centimes: Centimes): number {
  return centimes / 100;
}

export function formatDzd(centimes: Centimes): string {
  const sign = centimes < 0 ? '-' : '';
  const abs = Math.abs(centimes);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${grouped}.${frac} دج`;
}

/**
 * Exact basis-points multiplication using BigInt with half-up rounding.
 * 10000 bps = 100%, 100 bps = 1%.
 */
export function applyBps(amountCentimes: Centimes, bps: number): Centimes {
  assertNonNegativeCentimes(amountCentimes, 'amountCentimes');
  if (!Number.isSafeInteger(bps) || bps < 0) {
    throw new Error(`Invalid basis points: ${bps}`);
  }
  const numerator = BigInt(amountCentimes) * BigInt(bps) + 5000n;
  const result = Number(numerator / 10000n);
  if (!Number.isSafeInteger(result)) {
    throw new Error('BPS result overflow');
  }
  return result;
}
