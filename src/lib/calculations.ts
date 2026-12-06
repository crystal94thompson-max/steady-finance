import { daysBetween, type ISODate } from './dates';
import { monthlyEquivalent, type Frequency } from './recurrence';
import { sumCents, type Cents } from './money';

export type DueStatus = 'paid' | 'overdue' | 'due-today' | 'due-soon' | 'upcoming' | 'none';

/** Shared status rules for anything with a due date (bills, debts, renewals). */
export function dueStatus(dueDate: ISODate | null | undefined, todayDate: ISODate, options: { paid?: boolean; soonDays?: number } = {}): DueStatus {
  if (options.paid) return 'paid';
  if (!dueDate) return 'none';
  const diff = daysBetween(todayDate, dueDate);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'due-today';
  if (diff <= (options.soonDays ?? 3)) return 'due-soon';
  return 'upcoming';
}

export interface BalanceLike {
  type: string;
  balanceCents: Cents;
  includeInNetWorth?: boolean;
  archived?: number;
}

/** Account types where the balance is money owed rather than money held. */
export const LIABILITY_ACCOUNT_TYPES = new Set(['credit_card', 'loan', 'line_of_credit']);

/** Assets minus liabilities. Liability balances are entered as positive amounts owed. */
export function netWorth(accounts: BalanceLike[]): { assets: Cents; liabilities: Cents; net: Cents } {
  const active = accounts.filter((a) => !a.archived && a.includeInNetWorth !== false);
  const assets = sumCents(active.filter((a) => !LIABILITY_ACCOUNT_TYPES.has(a.type)).map((a) => a.balanceCents));
  const liabilities = sumCents(active.filter((a) => LIABILITY_ACCOUNT_TYPES.has(a.type)).map((a) => Math.abs(a.balanceCents)));
  return { assets, liabilities, net: assets - liabilities };
}

export function totalMonthly(items: Array<{ amountCents: Cents; frequency: Frequency; archived?: number }>): Cents {
  return sumCents(items.filter((i) => !i.archived).map((i) => monthlyEquivalent(i.amountCents, i.frequency)));
}

/** Progress from 0 to 1, safe with zero / negative targets. */
export function progress(current: Cents, target: Cents): number {
  if (target <= 0) return current > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, current / target));
}

/** Simple monthly interest estimate from an APR in basis points. */
export function monthlyInterest(balance: Cents, aprBps: number): Cents {
  return Math.round((balance * aprBps) / 10_000 / 12);
}
