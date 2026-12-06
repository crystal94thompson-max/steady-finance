import { daysInMonth, type ISODate } from '../lib/dates';

/** A calendar month, written "YYYY-MM". */
export type MonthKey = string;

export function monthKeyOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

export function isValidMonthKey(value: unknown): value is MonthKey {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function monthRange(key: MonthKey): { start: ISODate; end: ISODate } {
  const [y, m] = key.split('-').map(Number);
  return { start: `${key}-01`, end: `${key}-${String(daysInMonth(y, m - 1)).padStart(2, '0')}` };
}

export function addMonthsToKey(key: MonthKey, months: number): MonthKey {
  const [y, m] = key.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export function inMonth(date: ISODate | null | undefined, key: MonthKey): boolean {
  return Boolean(date) && date!.slice(0, 7) === key;
}

export function monthLabel(key: MonthKey, locale = 'en-US', style: 'long' | 'short' = 'long'): string {
  const [y, m] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { month: style, year: 'numeric' }).format(new Date(y, m - 1, 1));
}

/** Start of the week containing `date` ("YYYY-MM-DD"), weeks starting Sunday (0) or Monday (1). */
export function weekStart(date: ISODate, weekStartsOn: 0 | 1): ISODate {
  const [y, m, d] = date.split('-').map(Number);
  const value = new Date(y, m - 1, d);
  const offset = (value.getDay() - weekStartsOn + 7) % 7;
  value.setDate(value.getDate() - offset);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
