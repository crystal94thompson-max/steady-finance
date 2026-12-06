import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { remainingOf, type FinancialEvent } from './calendar';
import { active, type FinanceData } from './data';
import { currentBalance, hasKnownBalance, isLiability, isSpendable, pendingOutflow } from './ledger';

/**
 * A projected day-by-day balance for everyday accounts. It starts from the balances you have
 * entered (actual money), then adds expected income and takes away what is still due, planned
 * savings and planned custom amounts on their dates. Every figure after today is a projection.
 * Expected income is never counted as money you have now.
 */

export interface ProjectionLine {
  date: ISODate;
  key: string;
  label: string;
  /** Positive = money expected in, negative = money expected out. */
  amountCents: Cents;
  accountId: string | null;
  kind: 'income' | 'payment' | 'savings' | 'custom' | 'pending';
  /** Expected income whose date has passed without being logged (counted today, still not money you have). */
  late?: boolean;
}

export interface ProjectionDay {
  date: ISODate;
  lines: ProjectionLine[];
  inCents: Cents;
  outCents: Cents;
  /** Projected total at the end of the day. */
  balanceCents: Cents;
  /** Projected balance per everyday account with a known balance. */
  accounts: Record<string, Cents>;
  /** Amounts not tied to one of those accounts, added up. */
  unassignedCents: Cents;
}

export interface Shortfall {
  date: ISODate;
  /** null = the total of everyday accounts. */
  accountId: string | null;
  balanceCents: Cents;
}

export interface CashFlowProjection {
  /** False when no everyday account has a balance yet: the projection cannot start. */
  ready: boolean;
  reason: string | null;
  from: ISODate;
  to: ISODate;
  /** Actual money in everyday accounts now (entered balances, less pending). Never includes expected income. */
  availableNowCents: Cents;
  /** Some everyday accounts have no balance entered, so the start is incomplete. */
  incomplete: boolean;
  accountIds: string[];
  days: ProjectionDay[];
  expectedIncomeCents: Cents;
  scheduledOutCents: Cents;
  lowest: { date: ISODate; balanceCents: Cents };
  shortfalls: Shortfall[];
  /** The first day the total, or an account, is projected below zero. */
  firstShortfall: Shortfall | null;
  assumptions: string[];
}

export interface ProjectionOptions {
  includeSavings?: boolean;
  includeCustom?: boolean;
}

const PAYMENTS: ReadonlySet<FinancialEvent['type']> = new Set(['bill', 'subscription', 'debt', 'installment']);

/**
 * `events` should cover from some weeks before today (so overdue items are counted) to `to`.
 * Anything overdue or late is counted on today.
 */
export function projectCashFlow(data: FinanceData, events: FinancialEvent[], today: ISODate, to: ISODate, options: ProjectionOptions = {}): CashFlowProjection {
  const includeSavings = options.includeSavings ?? true;
  const includeCustom = options.includeCustom ?? true;
  const transactions = data.transactions.filter((t) => !t.archived);
  const accountsById = new Map(data.accounts.map((a) => [a.id, a]));
  const spendable = active(data.accounts).filter(isSpendable);
  const known = spendable.filter(hasKnownBalance);
  const accountIds = known.map((a) => a.id);
  const startBalances: Record<string, Cents> = Object.fromEntries(known.map((a) => [a.id, currentBalance(a, transactions)]));
  const pendingBy: Record<string, Cents> = Object.fromEntries(known.map((a) => [a.id, pendingOutflow(a, transactions)]));
  const assumptions = [
    'Starts from the balances you entered for everyday accounts. Savings, cards and loans are not included.',
    'Expected paychecks are added on their date. They are not money you have until they arrive and are logged.',
    'Bills, subscriptions and debt payments still due are taken away on their due date; anything overdue is counted today.',
    'Bills charged to a credit card are left out here (the card payment is what leaves your accounts).',
    ...(includeSavings ? ['Planned savings contributions are counted as money set aside on their date.'] : []),
    ...(includeCustom ? ['Custom events you chose to count are included.'] : []),
    'Everyday spending that is not scheduled is not included.',
  ];
  const empty: CashFlowProjection = {
    ready: false, reason: null, from: today, to, availableNowCents: 0, incomplete: false, accountIds, days: [], expectedIncomeCents: 0, scheduledOutCents: 0,
    lowest: { date: today, balanceCents: 0 }, shortfalls: [], firstShortfall: null, assumptions,
  };
  if (spendable.length === 0) return { ...empty, reason: 'Add an everyday account (like checking) with its balance to see a projection.' };
  if (known.length === 0) return { ...empty, reason: 'Enter the balance of an everyday account to see a projection.' };

  const lines: ProjectionLine[] = [];
  const at = (d: ISODate) => (d < today ? today : d);
  const own = (id: string | null) => (id && accountIds.includes(id) ? id : null);
  for (const id of accountIds) if (pendingBy[id]) lines.push({ date: today, key: `pending-${id}`, label: `Pending in ${accountsById.get(id)?.name ?? 'an account'}`, amountCents: -pendingBy[id], accountId: id, kind: 'pending' });
  for (const e of events) {
    if (e.completed || e.date > to) continue;
    if (e.type === 'payday' && e.expectedCents) {
      lines.push({ date: at(e.date), key: e.key, label: e.title, amountCents: e.expectedCents, accountId: own(e.accountId), kind: 'income', late: e.date < today });
    } else if (PAYMENTS.has(e.type)) {
      const left = remainingOf(e);
      if (left <= 0) continue;
      const acct = e.accountId ? accountsById.get(e.accountId) : undefined;
      if (e.type !== 'debt' && e.type !== 'installment' && isLiability(acct)) continue;
      lines.push({ date: at(e.date), key: e.key, label: e.title, amountCents: -left, accountId: own(e.accountId), kind: 'payment' });
    } else if (e.type === 'savings' && includeSavings && e.projected && e.expectedCents && e.date >= today) {
      // Money set aside for a goal is not spendable, wherever it is kept.
      lines.push({ date: e.date, key: e.key, label: e.title, amountCents: -e.expectedCents, accountId: null, kind: 'savings' });
    } else if (e.type === 'custom' && includeCustom && e.expectedCents && e.direction !== 'none' && e.date >= today) {
      const event = data.calendarEvents.find((c) => c.id === e.source?.id);
      if (!event?.inForecast) continue;
      lines.push({ date: e.date, key: e.key, label: e.title, amountCents: e.direction === 'in' ? e.expectedCents : -e.expectedCents, accountId: own(e.accountId), kind: 'custom' });
    }
  }

  const balances = { ...startBalances };
  let unassigned = 0;
  let total = sumCents(Object.values(startBalances));
  const availableNow = total - sumCents(Object.values(pendingBy));
  const days: ProjectionDay[] = [];
  const shortfalls: Shortfall[] = [];
  let lowest = { date: today, balanceCents: total };
  for (let d = today; d <= to; d = addDays(d, 1)) {
    const todays = lines.filter((l) => l.date === d).sort((a, b) => b.amountCents - a.amountCents);
    for (const l of todays) {
      if (l.accountId) balances[l.accountId] += l.amountCents;
      else unassigned += l.amountCents;
      total += l.amountCents;
    }
    days.push({
      date: d, lines: todays, inCents: sumCents(todays.filter((l) => l.amountCents > 0).map((l) => l.amountCents)),
      outCents: -sumCents(todays.filter((l) => l.amountCents < 0).map((l) => l.amountCents)), balanceCents: total, accounts: { ...balances }, unassignedCents: unassigned,
    });
    if (total < lowest.balanceCents) lowest = { date: d, balanceCents: total };
    if (total < 0) shortfalls.push({ date: d, accountId: null, balanceCents: total });
    for (const id of accountIds) if (balances[id] < 0) shortfalls.push({ date: d, accountId: id, balanceCents: balances[id] });
  }
  return {
    ready: true, reason: null, from: today, to, availableNowCents: availableNow, incomplete: known.length < spendable.length, accountIds, days,
    expectedIncomeCents: sumCents(lines.filter((l) => l.kind === 'income').map((l) => l.amountCents)),
    scheduledOutCents: -sumCents(lines.filter((l) => l.amountCents < 0 && l.kind !== 'pending').map((l) => l.amountCents)),
    lowest, shortfalls, firstShortfall: shortfalls[0] ?? null, assumptions,
  };
}

/** Days on which an account first goes below zero (one entry per account), for warnings. */
export function shortfallSummary(p: CashFlowProjection): Shortfall[] {
  const seen = new Set<string>();
  return p.shortfalls.filter((s) => {
    const k = s.accountId ?? 'total';
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
