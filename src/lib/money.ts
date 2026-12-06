/**
 * Money is always stored as an integer number of cents (minor units).
 * This avoids floating-point rounding errors such as 0.1 + 0.2 !== 0.3.
 */
export type Cents = number;

/** Parse user-entered text like "$1,234.56", "-12", "(45.00)" into cents. Returns null if invalid. */
export function parseMoney(input: string | number | null | undefined): Cents | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input * 100) : null;
  }
  let text = input.trim();
  if (text === '') return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/[\s$€£¥,]/g, '');
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole || '0') * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  return negative && cents !== 0 ? -cents : cents;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

export function formatMoney(
  cents: Cents | null | undefined,
  options: { currency?: string; locale?: string; signDisplay?: 'auto' | 'always' | 'exceptZero' } = {},
): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const { currency = 'USD', locale = 'en-US', signDisplay = 'auto' } = options;
  const key = `${locale}|${currency}|${signDisplay}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: 'currency', currency, signDisplay });
    formatterCache.set(key, formatter);
  }
  return formatter.format(cents / 100);
}

/** Plain decimal string for inputs and CSV, e.g. 123456 -> "1234.56". */
export function centsToDecimalString(cents: Cents | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

export function sumCents(values: Array<Cents | null | undefined>): Cents {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

/** Percentage stored as basis points (1% = 100 bps) to keep it an integer. */
export function parsePercentToBps(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined || input === '') return null;
  const value = typeof input === 'number' ? input : Number(String(input).replace(/[%\s]/g, ''));
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

export function formatBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '—';
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}
