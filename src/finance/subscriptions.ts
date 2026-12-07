import type { Category, Subscription, SubscriptionPrice, SubscriptionReview, SubscriptionStatus, Transaction } from '../db/types';
import type { SubscriptionFilters } from '../db/settings';
import { addDays, addMonths, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { monthlyEquivalent, nextOccurrence, occurrencesBetween, perMonth, yearlyEquivalent, type Schedule } from '../lib/recurrence';

/**
 * Subscription calculations. Pure functions only (no database), so they are easy to test
 * and give the same answer on every page.
 *
 * Words used here:
 * - "charge": one payment for a subscription, i.e. its price plus taxes and fees.
 * - "projected" savings: what stopping would save from now on. It is an estimate.
 * - "actual" savings: charges that did not happen because a subscription was canceled.
 */

/** Statuses that still lead to charges. Paused, canceled and ended subscriptions do not. */
export const CHARGING_STATUSES: SubscriptionStatus[] = ['active', 'trial', 'considering', 'cancel_scheduled'];
/** Statuses that are finished; their records and history are kept. */
export const ENDED_STATUSES: SubscriptionStatus[] = ['cancelled', 'expired'];

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: 'Active',
  trial: 'Free trial',
  paused: 'Paused',
  considering: 'Thinking about canceling',
  cancel_scheduled: 'Cancellation scheduled',
  cancelled: 'Canceled',
  expired: 'Ended',
};

export const IMPORTANCE_LABELS = {
  essential: 'Essential',
  frequent: 'Used often',
  occasional: 'Used sometimes',
  rare: 'Rarely used',
} as const;

/** The amount of one charge: price plus taxes and fees. */
export function chargeAmount(sub: Pick<Subscription, 'amountCents' | 'feesCents'>): Cents {
  return (sub.amountCents ?? 0) + Math.max(0, sub.feesCents ?? 0);
}

export function subSchedule(sub: Pick<Subscription, 'frequency' | 'customEvery' | 'customUnit'>): Schedule {
  return { frequency: sub.frequency, customEvery: sub.customEvery ?? null, customUnit: sub.customUnit ?? null };
}

export function isCharging(sub: Subscription): boolean {
  return !sub.archived && CHARGING_STATUSES.includes(sub.status) && sub.autoRenew !== false;
}

export function isEnded(sub: Subscription): boolean {
  return ENDED_STATUSES.includes(sub.status);
}

/** A usage-based subscription budgeted by a monthly spending limit. */
export function hasMonthlyLimit(sub: Pick<Subscription, 'budgetCapCents'>): boolean {
  return (sub.budgetCapCents ?? 0) > 0;
}

/** What a subscription is budgeted at each month: its monthly limit when it has one, otherwise its charges. */
export function monthlyCost(sub: Subscription): Cents {
  if (hasMonthlyLimit(sub)) return sub.budgetCapCents!;
  return monthlyEquivalent(chargeAmount(sub), subSchedule(sub));
}

export function yearlyCost(sub: Subscription): Cents {
  if (hasMonthlyLimit(sub)) return sub.budgetCapCents! * 12;
  return yearlyEquivalent(chargeAmount(sub), subSchedule(sub));
}

/** What the regular charges come to each month, limits left out (the base price of a limited one). */
export function monthlyChargeCost(sub: Subscription): Cents {
  return monthlyEquivalent(chargeAmount(sub), subSchedule(sub));
}

export interface MonthlyLimitView {
  month: string;
  limitCents: Cents;
  /** Actually charged this month (refunds taken off). */
  chargedCents: Cents;
  /** Still allowed this month. */
  remainingCents: Cents;
  overCents: Cents;
  /** Set aside from each paycheck toward the limit. */
  perPaycheckCents: Cents;
  /** 0–1 share of the limit used. */
  usedFraction: number;
}

/** Spending against a subscription's monthly limit, for the month ("YYYY-MM"). Null when it has none. */
export function monthlyLimitView(sub: Subscription, transactions: Transaction[], month: string): MonthlyLimitView | null {
  if (!hasMonthlyLimit(sub)) return null;
  const limit = sub.budgetCapCents!;
  const charged = Math.max(0, amountSpent(sub, transactions, `${month}-01`, `${month}-31`));
  return {
    month, limitCents: limit, chargedCents: charged, remainingCents: Math.max(0, limit - charged), overCents: Math.max(0, charged - limit),
    perPaycheckCents: Math.max(0, sub.reservePerPaycheckCents ?? 0), usedFraction: Math.min(1, charged / limit),
  };
}

/** True for subscriptions charged once a year or less often (shown as annual payments). */
export function isAnnualPayment(sub: Subscription): boolean {
  return sub.frequency !== 'once' && perMonth(subSchedule(sub)) <= 1 / 12 + 1e-9;
}

/**
 * Dates a subscription is expected to charge between two dates (inclusive). Nothing is listed
 * when it does not renew, is paused, or has ended. A scheduled cancellation stops after the
 * last expected charge.
 */
export function chargeDates(sub: Subscription, from: ISODate, to: ISODate): ISODate[] {
  if (!isCharging(sub) || !sub.nextRenewalDate) return [];
  const until = sub.status === 'cancel_scheduled' && sub.lastChargeDate && sub.lastChargeDate < to ? sub.lastChargeDate : to;
  if (until < from) return [];
  return occurrencesBetween(sub.nextRenewalDate, subSchedule(sub), from, until);
}

/** The next charge on or after a date, or null when none is expected. */
export function nextChargeDate(sub: Subscription, from: ISODate): ISODate | null {
  if (!isCharging(sub) || !sub.nextRenewalDate) return null;
  const next = nextOccurrence(sub.nextRenewalDate, subSchedule(sub), from);
  if (!next) return null;
  if (sub.status === 'cancel_scheduled' && sub.lastChargeDate && next > sub.lastChargeDate) return null;
  return next;
}

/** The renewal after a given one (used when a charge is recorded). */
export function followingRenewal(sub: Subscription, renewal: ISODate): ISODate {
  return nextOccurrence(sub.nextRenewalDate <= renewal ? sub.nextRenewalDate : renewal, subSchedule(sub), addDays(renewal, 1)) ?? renewal;
}

// ---------------------------------------------------------------- totals

export interface SubscriptionTotals {
  /** Subscriptions that still charge. */
  activeCount: number;
  monthlyCents: Cents;
  yearlyCents: Cents;
  /** Charges expected in the next `days` days. */
  upcomingCents: Cents;
  upcoming: Array<{ sub: Subscription; date: ISODate; amountCents: Cents }>;
}

/**
 * Totals for subscriptions that still charge. `covered` holds "subscriptions:<id>" for ones a
 * bill already stands for, so they are not counted twice.
 */
export function subscriptionTotals(subs: Subscription[], today: ISODate, days = 30, covered: Set<string> = new Set()): SubscriptionTotals {
  const charging = subs.filter((s) => isCharging(s) && !covered.has(`subscriptions:${s.id}`));
  const upcoming = charging
    .flatMap((sub) => chargeDates(sub, today, addDays(today, days)).map((date) => ({ sub, date, amountCents: chargeAmount(sub) })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.sub.name.localeCompare(b.sub.name));
  return {
    activeCount: charging.length,
    monthlyCents: sumCents(charging.map(monthlyCost)),
    yearlyCents: sumCents(charging.map(yearlyCost)),
    upcomingCents: sumCents(upcoming.map((u) => u.amountCents)),
    upcoming,
  };
}

/** Monthly and yearly cost by category, for subscriptions that still charge. */
export function costByCategory(subs: Subscription[], categories: Category[], covered: Set<string> = new Set()): Array<{ categoryId: string | null; name: string; monthlyCents: Cents; yearlyCents: Cents; count: number }> {
  const groups = new Map<string | null, { monthlyCents: Cents; yearlyCents: Cents; count: number }>();
  for (const sub of subs.filter((s) => isCharging(s) && !covered.has(`subscriptions:${s.id}`))) {
    const key = sub.categoryId ?? null;
    const g = groups.get(key) ?? { monthlyCents: 0, yearlyCents: 0, count: 0 };
    g.monthlyCents += monthlyCost(sub);
    g.yearlyCents += yearlyCost(sub);
    g.count += 1;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .map(([categoryId, g]) => ({ categoryId, name: categories.find((c) => c.id === categoryId)?.name ?? 'No category', ...g }))
    .sort((a, b) => b.monthlyCents - a.monthlyCents || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- spending history

/** Transactions recorded for a subscription (charges, fees and refunds). */
export function subscriptionTransactions(sub: Pick<Subscription, 'id'>, transactions: Transaction[]): Transaction[] {
  return transactions
    .filter((t) => !t.archived && t.linkedTable === 'subscriptions' && t.linkedId === sub.id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

function signed(t: Transaction): Cents {
  return t.kind === 'refund' ? -t.amountCents : t.kind === 'expense' || t.kind === 'interest' ? t.amountCents : 0;
}

/** What has actually been paid for a subscription (refunds taken off). */
export function amountSpent(sub: Pick<Subscription, 'id'>, transactions: Transaction[], from?: ISODate, to?: ISODate): Cents {
  return sumCents(subscriptionTransactions(sub, transactions).filter((t) => (!from || t.date >= from) && (!to || t.date <= to)).map(signed));
}

/** Total paid for all subscriptions, by month ("YYYY-MM"), oldest first. */
export function spendingByMonth(transactions: Transaction[], from?: ISODate, to?: ISODate): Array<{ month: string; cents: Cents }> {
  const months = new Map<string, Cents>();
  for (const t of transactions) {
    if (t.archived || t.linkedTable !== 'subscriptions') continue;
    if ((from && t.date < from) || (to && t.date > to)) continue;
    const month = t.date.slice(0, 7);
    months.set(month, (months.get(month) ?? 0) + signed(t));
  }
  return [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, cents]) => ({ month, cents }));
}

// ---------------------------------------------------------------- savings

/**
 * Projected savings from stopping a subscription now: the charges expected over the next
 * `months` months, less any cancellation fee. An estimate, never counted as saved money.
 */
export function projectedSavings(sub: Subscription, today: ISODate, months = 12): { chargesCents: Cents; feeCents: Cents; netCents: Cents; charges: number } {
  // Look at charges as if it stays active, even if cancellation is already scheduled.
  const asActive: Subscription = { ...sub, status: sub.status === 'cancel_scheduled' ? 'active' : sub.status, lastChargeDate: null };
  const end = addDays(addMonths(today, months), -1);
  let dates = chargeDates(asActive, today, end);
  // Charges up to the last expected one still happen.
  if (sub.status === 'cancel_scheduled' && sub.lastChargeDate) dates = dates.filter((d) => d > sub.lastChargeDate!);
  const chargesCents = dates.length * chargeAmount(sub);
  const feeCents = Math.max(0, sub.cancelFeeCents ?? 0);
  return { chargesCents, feeCents, netCents: chargesCents - feeCents, charges: dates.length };
}

/**
 * Actual savings for a canceled or ended subscription: charges that would have happened between
 * its end and today, at its last price, less any cancellation fee.
 */
export function actualSavings(sub: Subscription, today: ISODate): { chargesCents: Cents; feeCents: Cents; netCents: Cents; charges: number } {
  const zero = { chargesCents: 0, feeCents: 0, netCents: 0, charges: 0 };
  if (sub.archived || sub.status !== 'cancelled' || !sub.cancelledOn) return zero;
  const stoppedAfter = sub.lastChargeDate && sub.lastChargeDate > sub.cancelledOn ? sub.lastChargeDate : sub.cancelledOn;
  const from = addDays(stoppedAfter, 1);
  if (from > today || !sub.nextRenewalDate || sub.frequency === 'once') return { ...zero, feeCents: Math.max(0, sub.cancelFeeCents ?? 0), netCents: -Math.max(0, sub.cancelFeeCents ?? 0) };
  const charges = occurrencesBetween(sub.nextRenewalDate, subSchedule(sub), from, today).length;
  const chargesCents = charges * chargeAmount(sub);
  const feeCents = Math.max(0, sub.cancelFeeCents ?? 0);
  return { chargesCents, feeCents, netCents: chargesCents - feeCents, charges };
}

export interface SavingsSummary {
  /** Subscriptions being thought about or scheduled for cancellation: next 12 months, net of fees. */
  potentialCents: Cents;
  potential: Array<{ sub: Subscription; netCents: Cents }>;
  /** Canceled subscriptions: charges avoided so far, net of fees. */
  actualCents: Cents;
  actual: Array<{ sub: Subscription; netCents: Cents }>;
}

export function savingsSummary(subs: Subscription[], today: ISODate): SavingsSummary {
  const potential = subs
    .filter((s) => !s.archived && (s.status === 'considering' || s.status === 'cancel_scheduled'))
    .map((sub) => ({ sub, netCents: projectedSavings(sub, today).netCents }));
  const actual = subs.filter((s) => !s.archived && s.status === 'cancelled').map((sub) => ({ sub, netCents: actualSavings(sub, today).netCents }));
  return { potentialCents: sumCents(potential.map((p) => p.netCents)), potential, actualCents: sumCents(actual.map((a) => a.netCents)), actual };
}

/**
 * Compares a cancellation fee with the charges it would avoid. `breakEvenDate` is when the
 * avoided charges first add up to more than the fee (null if not within two years).
 */
export function feeComparison(sub: Subscription, today: ISODate): { feeCents: Cents; savings12Cents: Cents; netCents: Cents; breakEvenDate: ISODate | null } {
  const feeCents = Math.max(0, sub.cancelFeeCents ?? 0);
  const { chargesCents } = projectedSavings(sub, today, 12);
  const asActive: Subscription = { ...sub, status: 'active', lastChargeDate: null };
  let running = 0;
  let breakEvenDate: ISODate | null = feeCents === 0 ? today : null;
  if (!breakEvenDate) {
    for (const date of chargeDates(asActive, today, addMonths(today, 24))) {
      if (sub.lastChargeDate && date <= sub.lastChargeDate) continue;
      running += chargeAmount(sub);
      if (running > feeCents) { breakEvenDate = date; break; }
    }
  }
  return { feeCents, savings12Cents: chargesCents, netCents: chargesCents - feeCents, breakEvenDate };
}

// ---------------------------------------------------------------- price history

export interface PriceChange {
  date: ISODate;
  fromCents: Cents;
  toCents: Cents;
  changeCents: Cents;
  /** Change in basis points (1250 = 12.5%). */
  changeBps: number;
}

/** Price entries for one subscription, oldest first. */
export function priceHistory(subscriptionId: string, prices: SubscriptionPrice[]): SubscriptionPrice[] {
  return prices
    .filter((p) => !p.archived && p.subscriptionId === subscriptionId)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.createdAt.localeCompare(b.createdAt));
}

/** Each time the price changed, with the percentage. Entries at the same price are skipped. */
export function priceChanges(history: SubscriptionPrice[]): PriceChange[] {
  const changes: PriceChange[] = [];
  for (let i = 1; i < history.length; i++) {
    const before = history[i - 1].amountCents;
    const after = history[i].amountCents;
    if (before === after) continue;
    changes.push({ date: history[i].effectiveDate, fromCents: before, toCents: after, changeCents: after - before, changeBps: before > 0 ? Math.round(((after - before) / before) * 10_000) : 0 });
  }
  return changes;
}

/** Total change from the first recorded price to the current one. */
export function priceChangeSinceStart(history: SubscriptionPrice[]): PriceChange | null {
  if (history.length < 2) return null;
  const first = history[0];
  const last = history[history.length - 1];
  if (first.amountCents === last.amountCents) return null;
  return { date: last.effectiveDate, fromCents: first.amountCents, toCents: last.amountCents, changeCents: last.amountCents - first.amountCents, changeBps: first.amountCents > 0 ? Math.round(((last.amountCents - first.amountCents) / first.amountCents) * 10_000) : 0 };
}

/** Subscriptions whose price went up, most recent increase first. */
export function recentIncreases(subs: Subscription[], prices: SubscriptionPrice[], since: ISODate): Array<{ sub: Subscription; change: PriceChange }> {
  const out: Array<{ sub: Subscription; change: PriceChange }> = [];
  for (const sub of subs.filter((s) => !s.archived)) {
    const ups = priceChanges(priceHistory(sub.id, prices)).filter((c) => c.changeCents > 0 && c.date >= since);
    const last = ups[ups.length - 1];
    if (last) out.push({ sub, change: last });
  }
  return out.sort((a, b) => b.change.date.localeCompare(a.change.date));
}

/** Words for a percentage in basis points: "+12.5%". */
export function formatChangeBps(bps: number): string {
  const pct = bps / 100;
  const text = Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1);
  return `${bps > 0 ? '+' : ''}${text}%`;
}

// ---------------------------------------------------------------- matching charges

/**
 * When an amount is higher than the expected charge, returns the difference, so the person can
 * choose to record the new price. Small rounding differences (under 1 cent) are ignored.
 */
export function unexpectedIncrease(sub: Subscription, amountCents: Cents): { expectedCents: Cents; increaseCents: Cents; changeBps: number } | null {
  const expectedCents = chargeAmount(sub);
  if (!amountCents || expectedCents <= 0 || amountCents <= expectedCents) return null;
  return { expectedCents, increaseCents: amountCents - expectedCents, changeBps: Math.round(((amountCents - expectedCents) / expectedCents) * 10_000) };
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * The subscription a transaction is most likely for: the one it is linked to, otherwise one
 * whose name appears in the description. Ended subscriptions are not suggested.
 */
export function subscriptionForTransaction(subs: Subscription[], tx: Pick<Transaction, 'description' | 'linkedTable' | 'linkedId'>): Subscription | null {
  if (tx.linkedTable === 'subscriptions' && tx.linkedId) return subs.find((s) => s.id === tx.linkedId && !s.archived) ?? null;
  if (tx.linkedTable) return null;
  const description = ` ${normalise(tx.description ?? '')} `;
  if (description.trim().length === 0) return null;
  const candidates = subs.filter((s) => !s.archived && !isEnded(s) && normalise(s.name).length >= 3 && description.includes(` ${normalise(s.name)} `));
  return candidates.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

// ---------------------------------------------------------------- calendar

export type SubscriptionEventKind = 'renewal' | 'annual' | 'trial' | 'deadline' | 'ends' | 'followup';

export interface SubscriptionEvent {
  key: string;
  kind: SubscriptionEventKind;
  date: ISODate;
  sub: Subscription;
  label: string;
  amountCents: Cents | null;
}

export const EVENT_LABELS: Record<SubscriptionEventKind, string> = {
  renewal: 'Renews',
  annual: 'Yearly payment',
  trial: 'Free trial ends',
  deadline: 'Last day to cancel',
  ends: 'Ends',
  followup: 'Follow up',
};

/** Renewals, yearly payments, free-trial ends, cancellation deadlines and end dates between two dates. */
export function subscriptionEvents(subs: Subscription[], from: ISODate, to: ISODate, covered: Set<string> = new Set()): SubscriptionEvent[] {
  const events: SubscriptionEvent[] = [];
  const within = (d: ISODate | null | undefined): d is ISODate => !!d && d >= from && d <= to;
  for (const sub of subs.filter((s) => !s.archived && !isEnded(s))) {
    if (!covered.has(`subscriptions:${sub.id}`)) {
      const kind: SubscriptionEventKind = isAnnualPayment(sub) ? 'annual' : 'renewal';
      for (const date of chargeDates(sub, from, to)) {
        events.push({ key: `sub-${sub.id}-${kind}-${date}`, kind, date, sub, label: `${sub.name}: ${EVENT_LABELS[kind].toLowerCase()}`, amountCents: chargeAmount(sub) });
      }
    }
    if (sub.status === 'trial' && within(sub.trialEndsOn)) {
      events.push({ key: `sub-${sub.id}-trial`, kind: 'trial', date: sub.trialEndsOn, sub, label: `${sub.name}: free trial ends`, amountCents: null });
    }
    if (sub.status !== 'paused' && within(sub.cancelDeadline)) {
      events.push({ key: `sub-${sub.id}-deadline`, kind: 'deadline', date: sub.cancelDeadline, sub, label: `${sub.name}: last day to cancel`, amountCents: null });
    }
    const endDate = sub.autoRenew === false && CHARGING_STATUSES.includes(sub.status) ? sub.nextRenewalDate : null;
    if (within(endDate)) {
      events.push({ key: `sub-${sub.id}-ends`, kind: 'ends', date: endDate, sub, label: `${sub.name}: ends (does not renew)`, amountCents: null });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------- reviews

export function reviewFor(subscriptionId: string, month: string, reviews: SubscriptionReview[]): SubscriptionReview | undefined {
  return reviews.find((r) => !r.archived && r.subscriptionId === subscriptionId && r.month === month);
}

/** Subscriptions to look at in a monthly review: everything not finished, in a steady order. */
export function reviewQueue(subs: Subscription[]): Subscription[] {
  return subs.filter((s) => !s.archived && !isEnded(s)).sort((a, b) => a.name.localeCompare(b.name));
}

export function reviewProgress(subs: Subscription[], reviews: SubscriptionReview[], month: string): { done: number; total: number } {
  const queue = reviewQueue(subs);
  return { done: queue.filter((s) => reviewFor(s.id, month, reviews)).length, total: queue.length };
}

// ---------------------------------------------------------------- simulator

export interface SimulatedChange {
  subscriptionId: string;
  /** 'cancel' stops it; 'plan' switches to a different price and/or schedule. */
  action: 'cancel' | 'plan';
  amountCents?: Cents;
  feesCents?: Cents;
  schedule?: Schedule;
  /** A one-time fee for switching plans. */
  switchFeeCents?: Cents;
}

export interface SimulationResult {
  currentMonthlyCents: Cents;
  newMonthlyCents: Cents;
  monthlySavingsCents: Cents;
  annualSavingsCents: Cents;
  /** Cancellation and switching fees paid once. */
  feesCents: Cents;
  /** Savings over the first year after fees. */
  firstYearNetCents: Cents;
  lines: Array<{ sub: Subscription; currentMonthlyCents: Cents; newMonthlyCents: Cents; feeCents: Cents }>;
}

/**
 * "What if" maths for the simulator. Works on copies only: nothing is saved and no record
 * changes. Subscriptions that do not charge are compared as they would be if active.
 */
export function simulate(subs: Subscription[], changes: SimulatedChange[]): SimulationResult {
  const lines: SimulationResult['lines'] = [];
  for (const change of changes) {
    const sub = subs.find((s) => s.id === change.subscriptionId);
    if (!sub) continue;
    const current = monthlyCost(sub);
    let next = current;
    let feeCents = 0;
    if (change.action === 'cancel') {
      next = 0;
      feeCents = Math.max(0, sub.cancelFeeCents ?? 0);
    } else {
      const amount = change.amountCents ?? sub.amountCents;
      const fees = change.feesCents ?? sub.feesCents ?? 0;
      next = monthlyEquivalent(amount + Math.max(0, fees), change.schedule ?? subSchedule(sub));
      feeCents = Math.max(0, change.switchFeeCents ?? 0);
    }
    lines.push({ sub, currentMonthlyCents: current, newMonthlyCents: next, feeCents });
  }
  const currentMonthlyCents = sumCents(lines.map((l) => l.currentMonthlyCents));
  const newMonthlyCents = sumCents(lines.map((l) => l.newMonthlyCents));
  const monthlySavingsCents = currentMonthlyCents - newMonthlyCents;
  const feesCents = sumCents(lines.map((l) => l.feeCents));
  const annualSavingsCents = monthlySavingsCents * 12;
  return { currentMonthlyCents, newMonthlyCents, monthlySavingsCents, annualSavingsCents, feesCents, firstYearNetCents: annualSavingsCents - feesCents, lines };
}

// ---------------------------------------------------------------- filters

export type { SubscriptionFilters };

export const EMPTY_FILTERS: SubscriptionFilters = {
  categoryId: '', status: '', accountId: '', importance: '', minMonthlyCents: 0, maxMonthlyCents: 0, renewsWithinDays: 0, showEnded: false,
};

export function applySubscriptionFilters(subs: Subscription[], filters: SubscriptionFilters, today: ISODate): Subscription[] {
  return subs.filter((s) => {
    if (s.archived) return false;
    if (filters.status) {
      if (s.status !== filters.status) return false;
    } else if (!filters.showEnded && isEnded(s)) return false;
    if (filters.categoryId && (s.categoryId ?? 'none') !== filters.categoryId) return false;
    if (filters.accountId && (s.accountId ?? 'none') !== filters.accountId) return false;
    if (filters.importance && (s.importance ?? 'none') !== filters.importance) return false;
    const monthly = monthlyCost(s);
    if (filters.minMonthlyCents && monthly < filters.minMonthlyCents) return false;
    if (filters.maxMonthlyCents && monthly > filters.maxMonthlyCents) return false;
    if (filters.renewsWithinDays) {
      const next = nextChargeDate(s, today);
      if (!next || next > addDays(today, filters.renewsWithinDays)) return false;
    }
    return true;
  });
}

export function activeFilterCount(filters: SubscriptionFilters): number {
  return [filters.categoryId, filters.status, filters.accountId, filters.importance, filters.minMonthlyCents, filters.maxMonthlyCents, filters.renewsWithinDays, filters.showEnded].filter(Boolean).length;
}
