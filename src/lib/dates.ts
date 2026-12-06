/**
 * Calendar dates are stored as local "YYYY-MM-DD" strings so that a bill due on
 * the 5th is always the 5th, regardless of time zone. Timestamps use ISO strings.
 */
export type ISODate = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

export function toISODate(date: Date): ISODate {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromISODate(value: ISODate): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function today(): ISODate {
  return toISODate(new Date());
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function addDays(value: ISODate, days: number): ISODate {
  const date = fromISODate(value);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

/** Adds months, keeping the original day where possible (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(value: ISODate, months: number, anchorDay?: number): ISODate {
  const date = fromISODate(value);
  const day = anchorDay ?? date.getDate();
  const targetMonth = date.getMonth() + months;
  const year = date.getFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  return toISODate(new Date(year, month, Math.min(day, daysInMonth(year, month))));
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: ISODate, to: ISODate): number {
  const a = fromISODate(from);
  const b = fromISODate(to);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

/** Try common date formats found in bank CSV files. Returns null if not recognised. */
export function parseFlexibleDate(input: string | null | undefined): ISODate | null {
  if (!input) return null;
  const text = input.trim();
  if (isValidISODate(text)) return text;
  let match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text); // US style M/D/Y
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    const candidate = `${year}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
    return isValidISODate(candidate) ? candidate : null;
  }
  match = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(text);
  if (match) {
    const candidate = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    return isValidISODate(candidate) ? candidate : null;
  }
  return null;
}

export function formatDate(value: ISODate | null | undefined, locale = 'en-US', style: 'short' | 'medium' | 'long' = 'medium'): string {
  if (!value || !isValidISODate(value)) return '—';
  const options: Intl.DateTimeFormatOptions =
    style === 'short'
      ? { month: 'short', day: 'numeric' }
      : style === 'long'
        ? { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' };
  return new Intl.DateTimeFormat(locale, options).format(fromISODate(value));
}

/** Friendly relative wording: "today", "tomorrow", "in 3 days", "2 days ago". */
export function relativeDays(value: ISODate, reference: ISODate = today()): string {
  const diff = daysBetween(reference, value);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return diff > 0 ? `in ${diff} days` : `${Math.abs(diff)} days ago`;
}
