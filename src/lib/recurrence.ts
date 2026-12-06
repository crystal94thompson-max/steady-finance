import { addDays, addMonths, daysInMonth, fromISODate, toISODate, type ISODate } from './dates';
import type { Cents } from './money';

export const FREQUENCIES = [
  'once',
  'weekly',
  'biweekly',
  'semimonthly',
  'monthly',
  'quarterly',
  'yearly',
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  once: 'One time',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  yearly: 'Every year',
};

/** How many times each frequency happens in an average month (52 weeks / 12 months). */
const PER_MONTH: Record<Frequency, number> = {
  once: 0,
  weekly: 52 / 12,
  biweekly: 26 / 12,
  semimonthly: 2,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

export function monthlyEquivalent(amount: Cents, frequency: Frequency): Cents {
  return Math.round(amount * PER_MONTH[frequency]);
}

export function yearlyEquivalent(amount: Cents, frequency: Frequency): Cents {
  return Math.round(amount * PER_MONTH[frequency] * 12);
}

/** The n-th occurrence (n = 0 is the anchor itself). Month-based schedules keep the anchor day. */
export function nthOccurrence(anchor: ISODate, frequency: Frequency, n: number): ISODate {
  const anchorDay = fromISODate(anchor).getDate();
  switch (frequency) {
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
export function occurrencesBetween(anchor: ISODate, frequency: Frequency, from: ISODate, to: ISODate, limit = 500): ISODate[] {
  const results: ISODate[] = [];
  if (frequency === 'once') {
    return anchor >= from && anchor <= to ? [anchor] : [];
  }
  for (let n = 0; n < 100_000 && results.length < limit; n++) {
    const date = nthOccurrence(anchor, frequency, n);
    if (date > to) break;
    if (date >= from) results.push(date);
  }
  return results;
}

/** Next occurrence on or after `from`, or null for a past one-time item. */
export function nextOccurrence(anchor: ISODate, frequency: Frequency, from: ISODate): ISODate | null {
  if (frequency === 'once') return anchor >= from ? anchor : null;
  for (let n = 0; n < 100_000; n++) {
    const date = nthOccurrence(anchor, frequency, n);
    if (date >= from) return date;
  }
  return null;
}
