/**
 * Exact integer-paise money utilities.
 * Never use floating point math for bills, rates, balances, or totals.
 */

const INR_FORMAT = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const INR_WHOLE_FORMAT = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function assertIntegerPaise(value: number, label = 'amountPaise'): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer in paise, got ${value}`);
  }
  return value;
}

/**
 * Exact integer line calculation using BigInt:
 * amountPaise = roundHalfUp(qtyMilli * ratePaise / 1000)
 * Handles negative quantities cleanly (symmetric half-away-from-zero).
 */
export function computeLineAmountPaise(qtyMilli: number, ratePaise: number): number {
  assertIntegerPaise(ratePaise, 'ratePaise');
  if (!Number.isSafeInteger(qtyMilli)) {
    throw new Error(`qtyMilli must be a safe integer, got ${qtyMilli}`);
  }
  if (qtyMilli === 0 || ratePaise === 0) return 0;

  const q = BigInt(qtyMilli);
  const r = BigInt(ratePaise);
  const product = q * r;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = (abs + 500n) / 1000n;
  const result = Number(negative ? -rounded : rounded);
  return assertIntegerPaise(result, 'computedLinePaise');
}

export function sumPaise(values: number[]): number {
  let total = 0n;
  for (const v of values) {
    assertIntegerPaise(v, 'sumItemPaise');
    total += BigInt(v);
  }
  return assertIntegerPaise(Number(total), 'sumTotalPaise');
}

export function formatPaise(paise: number, options?: { showSymbol?: boolean; trimZeroDecimals?: boolean }): string {
  const safe = assertIntegerPaise(paise, 'formatPaise');
  const showSymbol = options?.showSymbol ?? true;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const rupees = abs / 100;
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;

  const numStr = options?.trimZeroDecimals && rem === 0
    ? INR_WHOLE_FORMAT.format(whole)
    : INR_FORMAT.format(rupees);

  const prefix = negative ? '-' : '';
  const sym = showSymbol ? '₹' : '';
  return `${prefix}${sym}${numStr}`;
}

export function formatPaisePlainNumber(paise: number): string {
  const safe = assertIntegerPaise(paise, 'formatPaisePlainNumber');
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${rem}`;
}

export function parseRupeesToPaise(input: string): number {
  const cleaned = input.trim().replace(/[₹,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Invalid rupee amount: "${input}"`);
  }
  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [rupeePart, paisePart = ''] = unsigned.split('.');
  const paddedPaise = (paisePart + '00').slice(0, 2);
  const total = Number(rupeePart) * 100 + Number(paddedPaise);
  return assertIntegerPaise(negative ? -total : total, 'parsedPaise');
}

export function formatQtyMilli(qtyMilli: number): string {
  const safe = Math.round(qtyMilli);
  const whole = Math.trunc(safe / 1000);
  const rem = Math.abs(safe % 1000);
  if (rem === 0) return String(whole);
  const frac = String(rem).padStart(3, '0').replace(/0+$/, '');
  return `${whole}.${frac}`;
}
