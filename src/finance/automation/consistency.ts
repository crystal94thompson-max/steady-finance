import { addDays, type ISODate } from '../../lib/dates';
import { active, type FinanceData } from '../data';
import { debtViews, milestoneStates } from '../debtMath';
import { addMonthsToKey, monthKeyOf, weekStart } from '../period';

/**
 * Consistency, counted from your records: totals that only ever go up, and the last few months
 * side by side. Missing a week or a month never takes anything away. Runs of weeks in a row are
 * only shown if you turn them on, and the best run is kept even after a gap.
 */

export type ConsistencyKey = 'routines' | 'reviews' | 'categorized' | 'paychecks' | 'bills' | 'savings' | 'milestones';

export const CONSISTENCY_LABELS: Record<ConsistencyKey, string> = {
  routines: 'Routines completed',
  reviews: 'Financial reviews done',
  categorized: 'Transactions categorized',
  paychecks: 'Paychecks given a plan',
  bills: 'Bill payments recorded',
  savings: 'Savings contributions',
  milestones: 'Debt milestones reached',
};

export interface ConsistencyLine {
  key: ConsistencyKey;
  label: string;
  total: number;
  /** Oldest first. */
  months: Array<{ month: string; count: number }>;
}

export interface ConsistencyView {
  lines: ConsistencyLine[];
  months: string[];
  /** Weeks in a row (up to this week) with at least one routine, review or entry; and the best run ever. */
  run: { current: number; best: number };
}

const SAVE_KINDS = new Set(['regular', 'additional', 'automatic', 'bonus', 'challenge', undefined, null]);

export function consistencyView(data: FinanceData, today: ISODate, weekStartsOn: 0 | 1, monthCount = 6): ConsistencyView {
  const thisMonth = monthKeyOf(today);
  const months = Array.from({ length: monthCount }, (_, i) => addMonthsToKey(thisMonth, i - monthCount + 1));
  const dated: Record<ConsistencyKey, ISODate[]> = {
    routines: active(data.routineRuns).filter((r) => r.completedAt).map((r) => r.completedAt!.slice(0, 10)),
    reviews: [
      ...active(data.monthlyReviews).filter((r) => r.completedAt).map((r) => r.completedAt!.slice(0, 10)),
      ...active(data.resetSessions).filter((r) => r.completedAt).map((r) => r.completedAt!.slice(0, 10)),
      ...active(data.subscriptionReviews).map((r) => r.createdAt.slice(0, 10)),
    ],
    categorized: active(data.transactions).filter((t) => t.kind === 'expense' && t.categoryId && !t.needsReview).map((t) => t.date),
    paychecks: (() => {
      const withPlan = new Set(active(data.paycheckAllocations).map((a) => a.paycheckId));
      return active(data.paychecks).filter((p) => withPlan.has(p.id) || p.finalizedAt).map((p) => p.actualDate ?? p.expectedDate);
    })(),
    bills: active(data.billPayments).map((p) => p.paidDate ?? p.dueDate),
    savings: active(data.goalContributions).filter((c) => SAVE_KINDS.has(c.kind as never) && c.amountCents > 0).map((c) => c.date),
    milestones: [],
  };
  const reached = milestoneStates(data, debtViews(data, today)).filter((m) => m.reached).length;
  const lines: ConsistencyLine[] = (Object.keys(CONSISTENCY_LABELS) as ConsistencyKey[]).map((key) => {
    const list = dated[key].filter((d) => d && d <= today);
    return {
      key, label: CONSISTENCY_LABELS[key], total: key === 'milestones' ? reached : list.length,
      months: months.map((m) => ({ month: m, count: list.filter((d) => d.startsWith(m)).length })),
    };
  });

  // Weeks with any activity: used for the optional "weeks in a row".
  const weeks = new Set([...dated.routines, ...dated.reviews, ...dated.categorized, ...dated.bills, ...dated.savings].filter((d) => d <= today).map((d) => weekStart(d, weekStartsOn)));
  const sorted = [...weeks].sort();
  let best = 0;
  let runLen = 0;
  let prev: string | null = null;
  for (const w of sorted) {
    runLen = prev && addDays(prev, 7) === w ? runLen + 1 : 1;
    best = Math.max(best, runLen);
    prev = w;
  }
  // The current run counts back from this week (or last week, since this week is not over).
  let current = 0;
  let w = weekStart(today, weekStartsOn);
  if (!weeks.has(w)) w = addDays(w, -7);
  while (weeks.has(w)) {
    current += 1;
    w = addDays(w, -7);
  }
  return { lines, months, run: { current, best } };
}

/** Round numbers worth a quiet note when passed (only if progress notes are on). */
export function passedMilestone(before: number, after: number): number | null {
  for (const n of [10, 25, 50, 100, 250, 500, 1000]) if (before < n && after >= n) return n;
  return null;
}
