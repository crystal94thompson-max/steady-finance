import type { Account, Category, Transaction } from '../db/types';
import type { AgendaItem } from './agenda';
import { addDays, type ISODate } from './dates';
import { sumCents, type Cents } from './money';

/** Account types that hold spendable money. Savings, investments and debts are not counted. */
const SPENDABLE_TYPES = new Set(['checking', 'cash']);

export interface SafeToSpend {
  /** Money in spendable accounts right now. */
  availableCents: Cents;
  /** Bills, debt payments and renewals that leave before the end of the window. */
  committedCents: Cents;
  /** availableCents minus committedCents. Can be negative; the UI words that gently. */
  safeCents: Cents;
  /** Last day counted. It is the day before the next payday, or a fallback window. */
  untilDate: ISODate;
  /** True when an upcoming payday set the window, false when the fallback window was used. */
  hasPayday: boolean;
  /** Number of obligations counted. */
  obligationCount: number;
}

/**
 * How much can be spent until the next payday without missing anything that is due.
 * Everything due on or before the day before payday is set aside (autopay included,
 * because it still leaves the account). Overdue items are set aside too.
 * Money arriving on payday itself is not counted, so the figure errs on the cautious side.
 */
export function safeToSpend(accounts: Account[], agenda: AgendaItem[], from: ISODate, fallbackDays = 14): SafeToSpend {
  const availableCents = sumCents(
    accounts.filter((a) => !a.archived && SPENDABLE_TYPES.has(a.type)).map((a) => a.balanceCents),
  );
  const nextPayday = agenda.filter((i) => i.kind === 'income' && i.date > from).map((i) => i.date).sort()[0];
  const untilDate = nextPayday ? addDays(nextPayday, -1) : addDays(from, fallbackDays);
  const obligations = agenda.filter(
    (i) => i.kind !== 'income' && i.kind !== 'reminder' && i.amountCents !== null && i.date <= untilDate,
  );
  const committedCents = sumCents(obligations.map((i) => i.amountCents ?? 0));
  return {
    availableCents,
    committedCents,
    safeCents: availableCents - committedCents,
    untilDate,
    hasPayday: Boolean(nextPayday),
    obligationCount: obligations.length,
  };
}

export interface SpendingSlice {
  id: string;
  name: string;
  cents: Cents;
  /** 0 to 1 share of this month's spending. */
  share: number;
}

export interface SpendingBreakdown {
  totalCents: Cents;
  slices: SpendingSlice[];
}

/**
 * Expense spending for the calendar month containing `monthOf`, grouped by category.
 * Shows the largest `maxSlices - 1` categories, then folds the rest (and uncategorised
 * spending) into "Other".
 */
export function spendingBreakdown(transactions: Transaction[], categories: Category[], monthOf: ISODate, maxSlices = 4): SpendingBreakdown {
  const month = monthOf.slice(0, 7);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const totals = new Map<string, Cents>();
  for (const t of transactions) {
    if (t.archived || t.kind !== 'expense' || !t.date.startsWith(month)) continue;
    const key = t.categoryId && names.has(t.categoryId) ? t.categoryId : 'other';
    totals.set(key, (totals.get(key) ?? 0) + t.amountCents);
  }
  const totalCents = sumCents([...totals.values()]);
  if (totalCents <= 0) return { totalCents: 0, slices: [] };

  const named = [...totals.entries()]
    .filter(([id]) => id !== 'other')
    .map(([id, cents]) => ({ id, name: names.get(id) ?? 'Other', cents }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  const keep = named.slice(0, Math.max(1, maxSlices - 1));
  const otherCents = (totals.get('other') ?? 0) + sumCents(named.slice(keep.length).map((n) => n.cents));
  const slices = [...keep, ...(otherCents > 0 ? [{ id: 'other', name: 'Other', cents: otherCents }] : [])].map((s) => ({
    ...s,
    share: s.cents / totalCents,
  }));
  return { totalCents, slices };
}
