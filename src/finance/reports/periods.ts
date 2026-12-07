import type { ReportCompare, ReportPeriodKind } from '../../db/settings';
import type { IncomeSource } from '../../db/types';
import { addDays, addMonths, daysBetween, isValidISODate, type ISODate } from '../../lib/dates';
import { weekStart } from '../period';
import { paycheckSource, periodFor } from '../spending';

/** A reporting period: inclusive dates and a plain label. */
export interface ReportRange {
  kind: ReportPeriodKind;
  from: ISODate;
  to: ISODate;
  label: string;
  /** The period has not finished yet (figures so far). */
  partial: boolean;
  /** For paycheck periods with no regular income: worked out as a month instead. */
  fallback?: string;
}

export const PERIOD_LABELS: Record<ReportPeriodKind, string> = {
  week: 'Week', paycheck: 'Paycheck period', month: 'Month', quarter: 'Quarter', year: 'Year', ytd: 'Year to date', custom: 'Custom dates',
};

export interface PeriodContext {
  weekStartsOn: 0 | 1;
  incomeSources: IncomeSource[];
  locale?: string;
}

const fmt = (d: ISODate, locale: string | undefined, opts: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, opts);

function rangeLabel(kind: ReportPeriodKind, from: ISODate, to: ISODate, locale?: string): string {
  switch (kind) {
    case 'month': return fmt(from, locale, { month: 'long', year: 'numeric' });
    case 'quarter': return `Q${Math.floor(Number(from.slice(5, 7)) / 3) + 1} ${from.slice(0, 4)}`;
    case 'year': return from.slice(0, 4);
    case 'ytd': return `${from.slice(0, 4)} to ${fmt(to, locale, { month: 'short', day: 'numeric' })}`;
    default: {
      const sameYear = from.slice(0, 4) === to.slice(0, 4);
      return `${fmt(from, locale, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })} to ${fmt(to, locale, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
  }
}

function make(kind: ReportPeriodKind, from: ISODate, to: ISODate, today: ISODate, ctx: PeriodContext, fallback?: string): ReportRange {
  return { kind, from, to, label: rangeLabel(kind, from, to, ctx.locale), partial: to >= today && from <= today, fallback };
}

const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: ISODate) => addDays(addMonths(monthStart(d), 1), -1);

/** The period of a kind that contains `anchor` (custom uses the given dates). */
export function resolvePeriod(kind: ReportPeriodKind, anchor: ISODate, today: ISODate, ctx: PeriodContext, custom: { from?: string; to?: string } = {}): ReportRange {
  switch (kind) {
    case 'week': {
      const from = weekStart(anchor, ctx.weekStartsOn);
      return make(kind, from, addDays(from, 6), today, ctx);
    }
    case 'paycheck': {
      const source = paycheckSource({ budgetIncomeSourceId: null }, ctx.incomeSources);
      if (!source) return make('month', monthStart(anchor), monthEnd(anchor), today, ctx, 'There is no regular paycheck yet, so this shows the month.');
      const p = periodFor({ budgetPeriod: 'paycheck', budgetIncomeSourceId: source.id, budgetEveryDays: null, budgetStart: null, createdAt: '' }, anchor, { weekStartsOn: ctx.weekStartsOn, incomeSources: ctx.incomeSources });
      return make(kind, p.start, p.end, today, ctx);
    }
    case 'quarter': {
      const q = Math.floor((Number(anchor.slice(5, 7)) - 1) / 3);
      const from = `${anchor.slice(0, 4)}-${String(q * 3 + 1).padStart(2, '0')}-01`;
      return make(kind, from, addDays(addMonths(from, 3), -1), today, ctx);
    }
    case 'year': return make(kind, `${anchor.slice(0, 4)}-01-01`, `${anchor.slice(0, 4)}-12-31`, today, ctx);
    case 'ytd': {
      const end = anchor.slice(0, 4) === today.slice(0, 4) ? today : `${anchor.slice(0, 4)}-12-31`;
      return make(kind, `${anchor.slice(0, 4)}-01-01`, end, today, ctx);
    }
    case 'custom': {
      const from = isValidISODate(custom.from) ? custom.from : monthStart(anchor);
      const to = isValidISODate(custom.to) && custom.to >= from ? custom.to : monthEnd(from);
      return make(kind, from, to, today, ctx);
    }
    default: return make('month', monthStart(anchor), monthEnd(anchor), today, ctx);
  }
}

/** The period before (-1) or after (+1) one. */
export function shiftPeriod(range: ReportRange, dir: -1 | 1, today: ISODate, ctx: PeriodContext): ReportRange {
  switch (range.kind) {
    case 'week': case 'paycheck': return resolvePeriod(range.kind, dir < 0 ? addDays(range.from, -1) : addDays(range.to, 1), today, ctx);
    case 'month': return resolvePeriod('month', addMonths(range.from, dir), today, ctx);
    case 'quarter': return resolvePeriod('quarter', addMonths(range.from, 3 * dir), today, ctx);
    case 'year': return resolvePeriod('year', addMonths(range.from, 12 * dir), today, ctx);
    case 'ytd': {
      const from = addMonths(range.from, 12 * dir);
      return make('ytd', from, addMonths(range.to, 12 * dir), today, ctx);
    }
    case 'custom': {
      const days = daysBetween(range.from, range.to) + 1;
      const from = addDays(range.from, dir * days);
      return make('custom', from, addDays(from, days - 1), today, ctx);
    }
  }
}

/**
 * What to compare a period with. When the period is not over yet, the comparison covers the same
 * number of days from the start of the other period, so a half month is not set against a whole one.
 */
export function comparisonRange(range: ReportRange, mode: ReportCompare, today: ISODate, ctx: PeriodContext, custom: { from?: string; to?: string } = {}): ReportRange | null {
  if (mode === 'none') return null;
  let other: ReportRange;
  if (mode === 'custom') {
    if (!isValidISODate(custom.from) || !isValidISODate(custom.to) || custom.to < custom.from) return null;
    return make('custom', custom.from, custom.to, today, ctx);
  }
  if (mode === 'year_ago') other = make(range.kind === 'month' || range.kind === 'quarter' || range.kind === 'year' ? range.kind : 'custom', addMonths(range.from, -12), addMonths(range.to, -12), today, ctx);
  else other = shiftPeriod(range, -1, today, ctx);
  if (range.partial && range.kind !== 'ytd') {
    const elapsed = daysBetween(range.from, today);
    const to = addDays(other.from, elapsed);
    if (to < other.to) return { ...make('custom', other.from, to, today, ctx), label: `${other.label}, first ${elapsed + 1} ${elapsed === 0 ? 'day' : 'days'}` };
  }
  return other;
}

export function daysInRange(range: Pick<ReportRange, 'from' | 'to'>): number {
  return daysBetween(range.from, range.to) + 1;
}

/** Month keys ("YYYY-MM") that a range touches. */
export function monthsIn(from: ISODate, to: ISODate): string[] {
  const out: string[] = [];
  for (let m = monthStart(from); m <= to && out.length < 240; m = addMonths(m, 1)) out.push(m.slice(0, 7));
  return out;
}

/** The last `n` whole or current months ending with the month of `date`. */
export function lastMonths(date: ISODate, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(addMonths(monthStart(date), -i).slice(0, 7));
  return out;
}
