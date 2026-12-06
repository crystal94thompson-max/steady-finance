import { addDays, addMonths, daysInMonth, fromISODate, toISODate, type ISODate } from './dates';
import type { Cents } from './money';

export const FREQUENCIES = [
  'once',
  'weekly',
  'biweekly',
  'semimonthly',
  'every4weeks',
  'monthly',
  'quarterly',
  'yearly',
  'custom',
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  once: 'One time',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  every4weeks: 'Every 4 weeks',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  yearly: 'Every year',
  custom: 'Custom',
};

export type CustomUnit = 'days' | 'weeks' | 'months';

/** A schedule: a frequency, plus "every N days/weeks/months" when the frequency is custom. */
export interface Schedule {
  frequency: Frequency;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
}
export type ScheduleLike = Frequency | Schedule;

interface FullSchedule { frequency: Frequency; customEvery: number; customUnit: CustomUnit }

function toSchedule(s: ScheduleLike): FullSchedule {
  if (typeof s === 'string') return { frequency: s, customEvery: 1, customUnit: 'months' };
  return { frequency: s.frequency, customEvery: Math.max(1, Math.floor(s.customEvery ?? 1)), customUnit: s.customUnit ?? 'months' };
}

/** "Every 6 weeks", "Every month", … */
export function scheduleLabel(s: ScheduleLike): string {
  const { frequency, customEvery, customUnit } = toSchedule(s);
  if (frequency !== 'custom') return FREQUENCY_LABELS[frequency];
  const unit = customEvery === 1 ? customUnit.replace(/s$/, '') : customUnit;
  return customEvery === 1 ? `Every ${unit}` : `Every ${customEvery} ${unit}`;
}

/** How many times each frequency happens in an average month (52 weeks / 12 months). */
const PER_MONTH: Record<Exclude<Frequency, 'custom'>, number> = {
  once: 0,
  weekly: 52 / 12,
  biweekly: 26 / 12,
  semimonthly: 2,
  every4weeks: 13 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

export function perMonth(schedule: ScheduleLike): number {
  const { frequency, customEvery, customUnit } = toSchedule(schedule);
  if (frequency !== 'custom') return PER_MONTH[frequency];
  if (customUnit === 'days') return 365.25 / 12 / customEvery;
  if (customUnit === 'weeks') return 52 / 12 / customEvery;
  return 1 / customEvery;
}

export function monthlyEquivalent(amount: Cents, schedule: ScheduleLike): Cents {
  return Math.round(amount * perMonth(schedule));
}

export function yearlyEquivalent(amount: Cents, schedule: ScheduleLike): Cents {
  return Math.round(amount * perMonth(schedule) * 12);
}

/** The n-th occurrence (n = 0 is the anchor itself). Month-based schedules keep the anchor day. */
export function nthOccurrence(anchor: ISODate, scheduleLike: ScheduleLike, n: number): ISODate {
  const anchorDay = fromISODate(anchor).getDate();
  const { frequency, customEvery, customUnit } = toSchedule(scheduleLike);
  switch (frequency) {
    case 'every4weeks':
      return addDays(anchor, 28 * n);
    case 'custom':
      if (customUnit === 'days') return addDays(anchor, customEvery * n);
      if (customUnit === 'weeks') return addDays(anchor, 7 * customEvery * n);
      return addMonths(anchor, customEvery * n, anchorDay);
    case 'once':
      return anchor;
    case 'weekly':
      return addDays(anchor, 7 * n);
    case 'biweekly':
      return addDays(anchor, 14 * n);
    case 'monthly':
      return addMonths(anchor, n, anchorDay);
    case 'quarterly':
      return addMonths(anchor, 3 * n, anchorDay);
    case 'yearly':
      return addMonths(anchor, 12 * n, anchorDay);
    case 'semimonthly': {
      // Two dates per month, 15 days apart: e.g. anchor 1st -> 1st & 16th; anchor 20th -> 5th & 20th.
      const first = anchorDay <= 15 ? anchorDay : anchorDay - 15;
      const second = first + 15;
      const startsOnSecond = anchorDay > 15;
      const index = n + (startsOnSecond ? 1 : 0);
      const monthOffset = Math.floor(index / 2);
      const base = fromISODate(anchor);
      const month = new Date(base.getFullYear(), base.getMonth() + monthOffset, 1);
      const day = index % 2 === 0 ? first : second;
      return toISODate(
        new Date(month.getFullYear(), month.getMonth(), Math.min(day, daysInMonth(month.getFullYear(), month.getMonth()))),
      );
    }
  }
}

/** All occurrences from `anchor` that fall within [from, to] inclusive. */
export function occurrencesBetween(anchor: ISODate, schedule: ScheduleLike, from: ISODate, to: ISODate, limit = 500): ISODate[] {
  const results: ISODate[] = [];
  if (toSchedule(schedule).frequency === 'once') {
    return anchor >= from && anchor <= to ? [anchor] : [];
  }
  for (let n = 0; n < 100_000 && results.length < limit; n++) {
    const date = nthOccurrence(anchor, schedule, n);
    if (date > to) break;
    if (date >= from) results.push(date);
  }
  return results;
}

/** Next occurrence on or after `from`, or null for a past one-time item. */
export function nextOccurrence(anchor: ISODate, schedule: ScheduleLike, from: ISODate): ISODate | null {
  if (toSchedule(schedule).frequency === 'once') return anchor >= from ? anchor : null;
  for (let n = 0; n < 100_000; n++) {
    const date = nthOccurrence(anchor, schedule, n);
    if (date >= from) return date;
  }
  return null;
}

export type WeekendRule = 'none' | 'before' | 'after';

/**
 * Moves a date that falls on a weekend: 'before' = the Friday before (when a bank pays early),
 * 'after' = the Monday after (when the company processes on the next business day).
 */
export function adjustForWeekend(date: ISODate, rule: WeekendRule | null | undefined): ISODate {
  if (!rule || rule === 'none') return date;
  const day = fromISODate(date).getDay(); // 0 = Sunday, 6 = Saturday
  if (day !== 0 && day !== 6) return date;
  if (rule === 'before') return addDays(date, day === 6 ? -1 : -2);
  return addDays(date, day === 6 ? 2 : 1);
}

/**
 * Occurrences within [from, to], also before the anchor (walking back from it). Used for
 * paydays, where the anchor is the next payday but earlier paydays still matter.
 */
export function occurrencesInRange(anchor: ISODate, schedule: ScheduleLike, from: ISODate, to: ISODate, limit = 500): ISODate[] {
  if (toSchedule(schedule).frequency === 'once') return anchor >= from && anchor <= to ? [anchor] : [];
  let n = 0;
  while (n > -100_000 && nthOccurrence(anchor, schedule, n) >= from) n -= 1;
  const results: ISODate[] = [];
  for (; n < 100_000 && results.length < limit; n++) {
    const date = nthOccurrence(anchor, schedule, n);
    if (date > to) break;
    if (date >= from) results.push(date);
  }
  return results;
}
