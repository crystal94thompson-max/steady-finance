import type { Bill, Goal, IncomeSource } from '../db/types';
import type { PaycheckPrefs } from '../db/settings';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { allocationStates, obligationKey, reservedTotals, suggestAllocations, type Suggestion } from './allocations';
import { active, type FinanceData } from './data';
import { paycheckViews, type PaycheckView } from './income';
import { currentBalance, hasKnownBalance, isLiability, isSpendable, pendingOutflow } from './ledger';
import { isOpen, recurringItems } from './recurring';

/**
 * A forward look, paycheck by paycheck. It starts from the balances you have now (actual) and
 * adds expected income and takes away what is due (projected). Projected figures are always
 * marked as such and never replace actual balances.
 */

export type ForecastEventKind = 'income' | 'bill' | 'subscription' | 'debt' | 'pending';

export interface ForecastEvent {
  date: ISODate;
  kind: ForecastEventKind;
  label: string;
  /** Positive = money in, negative = money out. */
  amountCents: Cents;
  /** Projected balance after this event. */
  balanceCents: Cents;
  /** Expected income that is late (its date has passed and it is not logged). */
  late?: boolean;
  /** Reserved from a paycheck that has arrived. */
  reservedCents?: Cents;
}

export interface ForecastPeriod {
  start: ISODate;
  end: ISODate;
  paycheck: PaycheckView | null;
  incomeCents: Cents;
  obligationsCents: Cents;
  /** Income minus what is due in the period. */
  leftCents: Cents;
  /** Lowest projected balance in the period. */
  lowestCents: Cents;
  /** The projected balance goes below zero in this period. */
  shortfallCents: Cents;
}

export interface Forecast {
  from: ISODate;
  to: ISODate;
  /** Actual money in everyday accounts now. */
  startCents: Cents;
  /** Some everyday balances are unknown, so the start is incomplete. */
  startIncomplete: boolean;
  events: ForecastEvent[];
  periods: ForecastPeriod[];
  incomeCents: Cents;
  obligationsCents: Cents;
  endCents: Cents;
  lowest: { date: ISODate; balanceCents: Cents };
  /** Days the projected balance is below zero. */
  shortfallDates: ISODate[];
  /** Money you have that is set aside (not extra money). */
  reserved: ReturnType<typeof reservedTotals>;
}

const KIND_ORDER: Record<ForecastEventKind, number> = { pending: 0, income: 1, bill: 2, debt: 3, subscription: 4 };

export function forecast(data: FinanceData, today: ISODate, to: ISODate): Forecast {
  const transactions = data.transactions.filter((t) => !t.archived);
  const accounts = active(data.accounts);
  const spendable = accounts.filter(isSpendable);
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const start = sumCents(spendable.filter(hasKnownBalance).map((a) => currentBalance(a, transactions)));
  const raw: Omit<ForecastEvent, 'balanceCents'>[] = [];

  const pending = sumCents(spendable.map((a) => pendingOutflow(a, transactions)));
  if (pending) raw.push({ date: today, kind: 'pending', label: 'Pending, not yet taken out', amountCents: -pending });

  // A payday before the income's "next payday" was handled already (logging a paycheck moves it on),
  // so only stored paychecks and paydays from the next payday on can be late.
  const paychecks = paycheckViews(data, addDays(today, -31), to)
    .filter((p) => !p.received && p.amountCents > 0 && (p.expectedDate >= today || p.record || (p.source && !p.source.irregular && p.expectedDate >= p.source.nextPayDate)));
  for (const p of paychecks) {
    const late = p.expectedDate < today;
    raw.push({ date: late ? today : p.expectedDate, kind: 'income', label: p.name, amountCents: p.amountCents, late });
  }

  const states = allocationStates(data, today);
  const reservedByKey = new Map<string, Cents>();
  for (const s of states.values()) if (s.allocation.dueKey) reservedByKey.set(s.allocation.dueKey, (reservedByKey.get(s.allocation.dueKey) ?? 0) + s.reservedCents);
  for (const item of recurringItems(data, addDays(today, -120), to, today)) {
    if (!isOpen(item) || item.remainingCents <= 0) continue;
    // Charged to a card: the card payment is what leaves your accounts, not this.
    if (item.source !== 'debt' && item.accountId && isLiability(accountById.get(item.accountId))) continue;
    raw.push({
      date: item.date < today ? today : item.date, kind: item.source, label: item.status === 'partial' ? `${item.title} (rest of it)` : item.title,
      amountCents: -item.remainingCents, reservedCents: reservedByKey.get(obligationKey(item)) || undefined,
    });
  }

  raw.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label));
  let balance = start;
  let lowest = { date: today, balanceCents: start };
  const events: ForecastEvent[] = raw.map((e) => {
    balance += e.amountCents;
    if (balance < lowest.balanceCents) lowest = { date: e.date, balanceCents: balance };
    return { ...e, balanceCents: balance };
  });
  const shortfallDates = [...new Set(events.filter((e) => e.balanceCents < 0).map((e) => e.date))];

  // Paycheck periods: today to the day before the next payday, then payday to payday.
  const upcoming = paycheckViews(data, addDays(today, 1), to);
  const starts = [today, ...new Set(upcoming.map((p) => p.expectedDate))].sort();
  const periods: ForecastPeriod[] = starts.map((s, i) => {
    const end = i + 1 < starts.length ? addDays(starts[i + 1], -1) : to;
    const inPeriod = events.filter((e) => e.date >= s && e.date <= end);
    const before = events.filter((e) => e.date < s);
    const opening = before.length ? before[before.length - 1].balanceCents : start;
    const income = sumCents(inPeriod.filter((e) => e.amountCents > 0).map((e) => e.amountCents));
    const out = -sumCents(inPeriod.filter((e) => e.amountCents < 0).map((e) => e.amountCents));
    const low = Math.min(opening, ...inPeriod.map((e) => e.balanceCents));
    return {
      start: s, end, paycheck: upcoming.find((p) => p.expectedDate === s) ?? null,
      incomeCents: income, obligationsCents: out, leftCents: income - out, lowestCents: low, shortfallCents: Math.max(0, -low),
    };
  });

  return {
    from: today, to, startCents: start, startIncomplete: spendable.some((a) => !hasKnownBalance(a)), events, periods,
    incomeCents: sumCents(events.filter((e) => e.kind === 'income').map((e) => e.amountCents)),
    obligationsCents: -sumCents(events.filter((e) => e.amountCents < 0).map((e) => e.amountCents)),
    endCents: balance, lowest, shortfallDates, reserved: reservedTotals(data, today, states),
  };
}

// ---------------------------------------------------------------- what-if scenarios

export interface Scenario {
  /** Change to every paycheck, in basis points (-2000 = 20% less). */
  incomeChangeBps: number;
  /** Change to every paycheck, as an amount (+ or −). */
  incomeChangeCents: Cents;
  bonus: { date: ISODate; amountCents: Cents } | null;
  expenses: Array<{ id: string; date: ISODate; label: string; amountCents: Cents }>;
  /** Extra each month on top of a debt's minimum payment. */
  extraDebt: { debtId: string; amountCents: Cents } | null;
  /** Extra each month into a savings goal. */
  extraSavings: { goalId: string; amountCents: Cents } | null;
  /** New amounts for recurring bills. */
  billChanges: Array<{ billId: string; amountCents: Cents }>;
}

export const EMPTY_SCENARIO: Scenario = { incomeChangeBps: 0, incomeChangeCents: 0, bonus: null, expenses: [], extraDebt: null, extraSavings: null, billChanges: [] };

const SIM = { archived: 0 as const, archivedAt: null, isDemo: 0 as const, notes: '' };

/** A copy of the data with the scenario applied. Nothing is saved. */
export function applyScenario(data: FinanceData, scenario: Scenario, today: ISODate): FinanceData {
  const now = `${today}T00:00:00.000Z`;
  const adjust = (amount: Cents) => Math.max(0, Math.round(amount * (1 + scenario.incomeChangeBps / 10_000)) + scenario.incomeChangeCents);
  const incomeSources: IncomeSource[] = data.incomeSources.map((s) => ({ ...s, amountCents: adjust(s.amountCents) }));
  if (scenario.bonus && scenario.bonus.amountCents > 0) {
    incomeSources.push({ ...SIM, id: 'what-if-bonus', createdAt: now, updatedAt: now, name: 'Bonus (what if)', amountCents: scenario.bonus.amountCents, isVariableAmount: false, frequency: 'once', nextPayDate: scenario.bonus.date, incomeType: 'bonus', accountId: null });
  }
  const changes = new Map(scenario.billChanges.map((c) => [c.billId, c.amountCents]));
  const bills: Bill[] = data.bills.map((b) => (changes.has(b.id) ? { ...b, amountCents: changes.get(b.id)! } : b));
  for (const e of scenario.expenses.filter((x) => x.amountCents > 0)) {
    bills.push({
      ...SIM, id: `what-if-${e.id}`, createdAt: now, updatedAt: now, name: e.label || 'Unexpected expense', amountCents: e.amountCents, isVariableAmount: false, frequency: 'once', dueDate: e.date,
      autopay: false, isEssential: true, status: 'active',
    });
  }
  const billOccurrences = data.billOccurrences.map((o) => (changes.has(o.billId) && o.dueDate >= today && !o.amountIsActual ? { ...o, amountDueCents: changes.get(o.billId)! } : o));
  const debts = data.debts.map((d) => (scenario.extraDebt && d.id === scenario.extraDebt.debtId ? { ...d, minimumPaymentCents: Math.min(d.balanceCents, d.minimumPaymentCents + scenario.extraDebt.amountCents) } : d));
  const goals: Goal[] = data.goals.map((g) => (scenario.extraSavings && g.id === scenario.extraSavings.goalId ? { ...g, monthlyContributionCents: (g.monthlyContributionCents ?? 0) + scenario.extraSavings.amountCents } : g));
  const paychecks = data.paychecks.map((p) => (p.expectedCents != null && !p.transactionId ? { ...p, expectedCents: adjust(p.expectedCents) } : p));
  return { ...data, incomeSources, bills, billOccurrences, debts, goals, paychecks };
}

export interface ScenarioSide {
  paycheck: PaycheckView | null;
  suggestion: Suggestion | null;
  forecast: Forecast;
}

/** The next paycheck's suggested plan and the forecast, with and without the scenario. */
export function compareScenario(data: FinanceData, scenario: Scenario, today: ISODate, prefs: Pick<PaycheckPrefs, 'priorityOrder' | 'splitLookaheadDays'>, days = 90): { base: ScenarioSide; scenario: ScenarioSide } {
  const side = (d: FinanceData): ScenarioSide => {
    const next = paycheckViews(d, today, addDays(today, 62)).find((p) => !p.received) ?? null;
    return { paycheck: next, suggestion: next ? suggestAllocations(d, next, today, prefs) : null, forecast: forecast(d, today, addDays(today, days)) };
  };
  return { base: side(data), scenario: side(applyScenario(data, scenario, today)) };
}
