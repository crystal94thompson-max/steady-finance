import type { AllocationGroup, AllocationTargetType, AllocationTemplate, Envelope, Paycheck, PaycheckAllocation } from '../db/types';
import type { PaycheckPrefs } from '../db/settings';
import { addDays, daysInMonth, fromISODate, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { active, type FinanceData } from './data';
import { allPaydays, receivedPaycheckIds, type PaycheckView } from './income';
import { isLiability } from './ledger';
import { monthRange } from './period';
import { billItems, isOpen, recurringItems, type RecurringItem } from './recurring';
import { categoryTree, hasBudget, monthlyBudgetEquivalent, spendingRows } from './spending';
import { goalViews, isContributionEntry, oneAtATime, ruleAmounts } from './savingsMath';
import { goalRank } from './financialPriorities';
import { amountSpent, hasMonthlyLimit, isCharging } from './subscriptions';

/**
 * Paycheck allocation: money from a paycheck reserved for a purpose. An allocation is never a
 * transaction and never moves money. Its money is "reserved" once the paycheck has arrived,
 * and only "planned" before then (future income is not money you have). A reservation for a
 * bill, subscription or debt payment is used up by the payment itself, so nothing is counted twice.
 */

export const GROUP_ORDER: AllocationGroup[] = ['bills', 'debts', 'essentials', 'savings', 'discretionary', 'extra_debt', 'buffer', 'other'];

export const GROUP_LABELS: Record<AllocationGroup, string> = {
  bills: 'Bills', debts: 'Debt payments', essentials: 'Essential living costs', savings: 'Savings and goals',
  discretionary: 'Personal and flexible spending', extra_debt: 'Extra debt repayment', buffer: 'Financial buffer', other: 'Other',
};

/** Groups that are funded in full and never reduced to fit. A gap is shown as a shortfall instead. */
export const MUST_FUND: ReadonlySet<AllocationGroup> = new Set(['bills', 'debts', 'essentials']);

/** A due date that does not change when a projected bill date is stored as an occurrence. */
export const obligationKey = (item: Pick<RecurringItem, 'source' | 'sourceId' | 'scheduledDate'>) => `${item.source}:${item.sourceId}:${item.scheduledDate}`;

/**
 * A subscription with a monthly spending limit is funded as a monthly allowance, one key per month:
 * "subbudget:<subscription id>:<YYYY-MM>". Charges that month use the allowance up; whatever is
 * left when the month ends is no longer held (and is handed back to the paycheck, see
 * unusedLimitReleases).
 */
export const limitKey = (subscriptionId: string, month: string) => `subbudget:${subscriptionId}:${month}`;
export function parseLimitKey(key: string | null | undefined): { subscriptionId: string; month: string } | null {
  const m = /^subbudget:(.+):(\d{4}-\d{2})$/.exec(key ?? '');
  return m ? { subscriptionId: m[1], month: m[2] } : null;
}

const ceilDiv = (a: Cents, n: number) => (n <= 1 ? a : Math.ceil(a / n));

// ---------------------------------------------------------------- reservations

export interface AllocationState {
  allocation: PaycheckAllocation;
  paycheck: Paycheck | undefined;
  paycheckDate: ISODate;
  received: boolean;
  /** From a paycheck that arrived, still held for its purpose. */
  reservedCents: Cents;
  /** From a paycheck that has not arrived: a plan only. */
  plannedCents: Cents;
  /** Already paid out or moved (the payment or contribution is recorded elsewhere). */
  usedCents: Cents;
  /** More than the purpose still needs (for example after a bill amount went down). */
  extraCents: Cents;
}

interface Due { paidCents: Cents; remainingCents: Cents | null }

function dueStatuses(data: FinanceData, allocations: PaycheckAllocation[], today: ISODate): Map<string, Due> {
  const dues = new Map<string, Due>();
  const billAllocs = allocations.filter((a) => a.targetType === 'bill' && a.dueKey && a.dueDate);
  if (billAllocs.length) {
    const dates = billAllocs.map((a) => a.dueDate!).sort();
    const items = billItems(data, addDays(dates[0], -40), addDays(dates[dates.length - 1], 40), today);
    for (const item of items) dues.set(obligationKey(item), { paidCents: item.paidCents, remainingCents: item.remainingCents });
  }
  for (const a of allocations) {
    if (!a.dueKey || dues.has(a.dueKey)) continue;
    const limit = parseLimitKey(a.dueKey);
    if (limit) {
      const sub = data.subscriptions.find((s) => s.id === limit.subscriptionId);
      const range = monthRange(limit.month);
      const charged = sub ? Math.max(0, amountSpent(sub, data.transactions, range.start, range.end)) : 0;
      const cap = sub?.budgetCapCents ?? 0;
      // During the month the allowance holds up to the limit; once the month is over nothing more is held.
      dues.set(a.dueKey, { paidCents: charged, remainingCents: today > range.end ? 0 : Math.max(0, cap - charged) });
      continue;
    }
    if (a.targetType === 'bill') {
      // Not on the schedule any more (removed or past): treat what was due as settled when its date has passed.
      dues.set(a.dueKey, a.dueDate && a.dueDate < today ? { paidCents: Number.MAX_SAFE_INTEGER, remainingCents: 0 } : { paidCents: 0, remainingCents: null });
    } else if (a.targetType === 'debt') {
      const paid = sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === a.targetId && p.dueDate === a.dueDate).map((p) => p.amountCents));
      dues.set(a.dueKey, { paidCents: paid, remainingCents: null });
    } else if (a.targetType === 'subscription') {
      // Subscriptions charge on their own: once the date has passed, the money has gone.
      dues.set(a.dueKey, a.dueDate && a.dueDate < today ? { paidCents: Number.MAX_SAFE_INTEGER, remainingCents: 0 } : { paidCents: 0, remainingCents: null });
    }
  }
  return dues;
}

/** The state of every allocation: reserved, planned or used. */
export function allocationStates(data: FinanceData, today: ISODate): Map<string, AllocationState> {
  const received = receivedPaycheckIds(data);
  const paychecks = new Map(data.paychecks.map((p) => [p.id, p]));
  const allocations = data.paycheckAllocations.filter((a) => !a.archived && paychecks.has(a.paycheckId) && !paychecks.get(a.paycheckId)!.archived);
  const dues = dueStatuses(data, allocations, today);
  const states = new Map<string, AllocationState>();
  const base = (a: PaycheckAllocation): AllocationState => {
    const p = paychecks.get(a.paycheckId);
    return { allocation: a, paycheck: p, paycheckDate: p?.expectedDate ?? '', received: received.has(a.paycheckId), reservedCents: 0, plannedCents: 0, usedCents: 0, extraCents: 0 };
  };
  const byDue = new Map<string, PaycheckAllocation[]>();
  for (const a of allocations) {
    if (a.dueKey && (a.targetType === 'bill' || a.targetType === 'debt' || a.targetType === 'subscription')) {
      byDue.set(a.dueKey, [...(byDue.get(a.dueKey) ?? []), a]);
      continue;
    }
    const s = base(a);
    if (a.settledAt) s.usedCents = a.amountCents;
    else if (s.received) s.reservedCents = a.amountCents;
    else s.plannedCents = a.amountCents;
    states.set(a.id, s);
  }
  for (const [key, list] of byDue) {
    const due = dues.get(key) ?? { paidCents: 0, remainingCents: null };
    // Payments use up money that has arrived first, then plans.
    const ordered = list.map(base).sort((x, y) => Number(y.received) - Number(x.received) || x.paycheckDate.localeCompare(y.paycheckDate));
    let paid = due.paidCents;
    let stillDue = due.remainingCents ?? Number.MAX_SAFE_INTEGER;
    for (const s of ordered) {
      const amount = s.allocation.amountCents;
      const used = Math.min(amount, paid);
      paid -= used;
      s.usedCents = used;
      const open = amount - used;
      const held = Math.min(open, stillDue);
      stillDue -= held;
      s.extraCents = open - held;
      if (s.received) s.reservedCents = held;
      else s.plannedCents = held;
      states.set(s.allocation.id, s);
    }
  }
  return states;
}

// ---------------------------------------------------------------- split obligations

export interface ObligationFunding {
  key: string;
  item: RecurringItem;
  totalCents: Cents;
  paidCents: Cents;
  /** From paychecks that arrived. */
  reservedCents: Cents;
  /** From paychecks still to come. */
  plannedCents: Cents;
  /** Not reserved or planned yet. */
  stillNeededCents: Cents;
  deadline: ISODate;
  paychecks: Array<{ paycheckId: string; allocationId: string; date: ISODate; amountCents: Cents; received: boolean }>;
  /** Paid plus reserved, as a share of the total (0–1). */
  fundedFraction: number;
  /** Paid, reserved and planned, as a share of the total (0–1). */
  plannedFraction: number;
}

/** Cash obligations (bills, subscriptions, debt payments) due in [from, to] with their funding. */
export function obligationFunding(data: FinanceData, today: ISODate, from: ISODate, to: ISODate, states = allocationStates(data, today)): ObligationFunding[] {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const byKey = new Map<string, AllocationState[]>();
  for (const s of states.values()) if (s.allocation.dueKey) byKey.set(s.allocation.dueKey, [...(byKey.get(s.allocation.dueKey) ?? []), s]);
  return recurringItems(data, from, to, today)
    .filter((item) => isOpen(item) && (item.source === 'debt' || !isLiability(accounts.get(item.accountId ?? ''))))
    .map((item) => {
      const key = obligationKey(item);
      const list = byKey.get(key) ?? [];
      const reserved = sumCents(list.map((s) => s.reservedCents));
      const planned = sumCents(list.map((s) => s.plannedCents));
      const total = item.amountDueCents;
      const still = Math.max(0, item.remainingCents - reserved - planned);
      return {
        key, item, totalCents: total, paidCents: item.paidCents, reservedCents: reserved, plannedCents: planned, stillNeededCents: still, deadline: item.date,
        paychecks: list.map((s) => ({ paycheckId: s.allocation.paycheckId, allocationId: s.allocation.id, date: s.paycheckDate, amountCents: s.allocation.amountCents, received: s.received }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        fundedFraction: total > 0 ? Math.min(1, (item.paidCents + reserved) / total) : 1,
        plannedFraction: total > 0 ? Math.min(1, (item.paidCents + reserved + planned) / total) : 1,
      };
    });
}

export type SplitMethod = 'equal' | 'percent' | 'fixed' | 'custom';

/**
 * Split an amount across paychecks. `values` are basis points (percent), one fixed amount
 * (fixed: that much from each until covered) or one amount per paycheck (custom).
 */
export function splitAmounts(total: Cents, count: number, method: SplitMethod, values: number[] = []): { amounts: Cents[]; unassignedCents: Cents; error: string | null } {
  if (count < 1) return { amounts: [], unassignedCents: total, error: 'Choose at least one paycheck.' };
  let amounts: Cents[];
  switch (method) {
    case 'equal': {
      const part = Math.floor(total / count);
      amounts = Array.from({ length: count }, (_, i) => (i === count - 1 ? total - part * (count - 1) : part));
      break;
    }
    case 'percent': {
      const bps = Array.from({ length: count }, (_, i) => Math.max(0, Math.round(values[i] ?? 0)));
      const sum = bps.reduce((s, b) => s + b, 0);
      if (sum !== 10_000) return { amounts: bps.map((b) => Math.round((total * b) / 10_000)), unassignedCents: 0, error: `The percentages add up to ${sum / 100}%, not 100%.` };
      amounts = bps.map((b) => Math.floor((total * b) / 10_000));
      amounts[count - 1] += total - sumCents(amounts);
      break;
    }
    case 'fixed': {
      const each = Math.max(0, Math.round(values[0] ?? 0));
      let left = total;
      amounts = Array.from({ length: count }, () => {
        const a = Math.min(each, left);
        left -= a;
        return a;
      });
      break;
    }
    default:
      amounts = Array.from({ length: count }, (_, i) => Math.max(0, Math.round(values[i] ?? 0)));
  }
  const assigned = sumCents(amounts);
  if (assigned > total) return { amounts, unassignedCents: total - assigned, error: 'That is more than the total. Lower one of the amounts.' };
  return { amounts, unassignedCents: total - assigned, error: null };
}

// ---------------------------------------------------------------- envelopes

export interface EnvelopeStatus {
  envelope: Envelope;
  /** Given to it from paychecks that arrived. */
  allocatedCents: Cents;
  /** Planned from paychecks still to come (not money yet). */
  plannedCents: Cents;
  movedInCents: Cents;
  movedOutCents: Cents;
  /** Spending that came out of it (pending included). */
  spentCents: Cents;
  pendingCents: Cents;
  /** Money left in it now. Negative means more was spent than it held. */
  remainingCents: Cents;
  /** Its target for the current paycheck or month, or the total target. */
  targetCents: Cents | null;
  /** Funded towards the target in the current paycheck or month (received money only). */
  fundedCents: Cents;
  /** 0–1, or null without a target. */
  progress: number | null;
}

function envelopeSpending(envelope: Envelope, data: FinanceData, today: ISODate): { spent: Cents; pending: Cents } {
  const ids = new Set(envelope.categoryIds ?? []);
  let spent = 0;
  let pending = 0;
  if (ids.size) {
    // Bill and subscription payments are funded by their own reservations, so only everyday spending counts here.
    for (const r of spendingRows(data.transactions, data.categories, envelope.startDate, addDays(today, 3650))) {
      if (r.source !== 'everyday') continue;
      if (!ids.has(r.categoryId ?? '') && !ids.has(r.subcategoryId ?? '')) continue;
      spent += r.amount;
      if (r.pending) pending += r.amount;
    }
  }
  if (envelope.debtId) {
    // Extra payments (not for a due date) to the linked debt.
    spent += sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === envelope.debtId && !p.dueDate && p.date >= envelope.startDate).map((p) => p.amountCents));
  }
  return { spent, pending };
}

/** Each envelope's money: given, moved, spent and left. Worked out every time; no balance is stored. */
export function envelopeStatuses(data: FinanceData, today: ISODate, states = allocationStates(data, today)): EnvelopeStatus[] {
  const month = monthRange(today.slice(0, 7));
  const received = [...states.values()].filter((s) => s.received).map((s) => s.paycheckDate).filter((d) => d <= today).sort();
  const latestPaycheck = received[received.length - 1] ?? null;
  return active(data.envelopes)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((envelope) => {
      const mine = [...states.values()].filter((s) => s.allocation.targetType === 'envelope' && s.allocation.targetId === envelope.id);
      const allocated = sumCents(mine.map((s) => s.reservedCents + s.usedCents));
      const planned = sumCents(mine.map((s) => s.plannedCents));
      const moves = data.allocationAdjustments.filter((m) => !m.archived);
      const movedIn = sumCents(moves.filter((m) => m.toEnvelopeId === envelope.id).map((m) => m.amountCents));
      const movedOut = sumCents(moves.filter((m) => m.fromEnvelopeId === envelope.id).map((m) => m.amountCents));
      const { spent, pending } = envelopeSpending(envelope, data, today);
      const remaining = allocated + movedIn - movedOut - spent;
      const target = envelope.targetCents ?? null;
      const funded = envelope.targetPer === 'total'
        ? Math.max(0, remaining)
        : envelope.targetPer === 'paycheck'
          ? sumCents(mine.filter((s) => s.received && s.paycheckDate === latestPaycheck).map((s) => s.allocation.amountCents))
          : sumCents(mine.filter((s) => s.received && s.paycheckDate >= month.start && s.paycheckDate <= month.end).map((s) => s.allocation.amountCents));
      return {
        envelope, allocatedCents: allocated, plannedCents: planned, movedInCents: movedIn, movedOutCents: movedOut, spentCents: spent, pendingCents: pending,
        remainingCents: remaining, targetCents: target, fundedCents: funded, progress: target ? Math.min(1, funded / target) : null,
      };
    });
}

/** Totals reserved right now (money you have that is spoken for). Plans from future paychecks are not included. */
export function reservedTotals(data: FinanceData, today: ISODate, states = allocationStates(data, today)) {
  const list = [...states.values()];
  const byType = (t: AllocationTargetType) => sumCents(list.filter((s) => s.allocation.targetType === t).map((s) => s.reservedCents));
  const envelopes = envelopeStatuses(data, today, states);
  return {
    obligationsCents: byType('bill') + byType('subscription') + byType('debt'),
    goalsCents: byType('goal'),
    otherCents: byType('none'),
    envelopesCents: sumCents(envelopes.map((e) => Math.max(0, e.remainingCents))),
    plannedCents: sumCents(list.map((s) => s.plannedCents)),
  };
}

// ---------------------------------------------------------------- the suggestion engine

export interface SuggestionLine {
  id: string;
  group: AllocationGroup;
  targetType: AllocationTargetType;
  targetId: string | null;
  dueKey: string | null;
  dueDate: ISODate | null;
  label: string;
  /** What is suggested from this paycheck. */
  amountCents: Cents;
  /** What this paycheck would need to give for the purpose to be on track. */
  needCents: Cents;
  /** Funded in full even when the paycheck is short. */
  must: boolean;
  /** Less than needed, because the paycheck ran out. */
  reduced: boolean;
  /** Plain-language reason, e.g. "Due Jan 3, before your next paycheck". */
  reason: string;
  /** Applying this line creates an envelope for a budget category first. */
  createEnvelope?: { name: string; categoryIds: string[]; essential: boolean; targetCents: Cents; targetPer: 'month'; color: string | null };
}

export interface Suggestion {
  paycheck: PaycheckView;
  /** Not assigned yet on this paycheck (expected amount when it has not arrived: a plan). */
  availableCents: Cents;
  lines: SuggestionLine[];
  suggestedCents: Cents;
  /** Money still free after the suggestion. */
  leftoverCents: Cents;
  /** How much more the must-fund lines need than this paycheck has. */
  shortfallCents: Cents;
  nextPayday: ISODate | null;
}

type Prefs = Pick<PaycheckPrefs, 'priorityOrder' | 'splitLookaheadDays' | 'goalTypeOrder'> & { savingsMode?: 'one' | 'split' };
const DEFAULT_PREFS: Prefs = { priorityOrder: ['bills', 'debts', 'essentials', 'savings', 'discretionary', 'extra_debt', 'buffer'], splitLookaheadDays: 45, savingsMode: 'split' };

interface Ctx {
  data: FinanceData;
  today: ISODate;
  paycheck: PaycheckView;
  date: ISODate;
  states: Map<string, AllocationState>;
  paydays: ISODate[];
  nextPayday: ISODate | null;
  lookahead: ISODate;
  savingsMode: 'one' | 'split';
  goalTypeOrder: string[];
}

const thisPaycheckAllocated = (ctx: Ctx, match: (a: PaycheckAllocation) => boolean) => sumCents(ctx.paycheck.allocations.filter(match).map((a) => a.amountCents));

/** Paychecks in the same month as this one, on or after it (this one included). */
function paydaysLeftInMonth(ctx: Ctx): number {
  const end = monthRange(ctx.date.slice(0, 7)).end;
  return Math.max(1, ctx.paydays.filter((d) => d >= ctx.date && d <= end).length);
}

function obligationCandidates(ctx: Ctx): SuggestionLine[] {
  const { data, today, date, states } = ctx;
  const lines: SuggestionLine[] = [];
  const funding = obligationFunding(data, today, addDays(today, -120), ctx.lookahead, states);
  const paychecksByKey = new Map<string, Set<string>>();
  for (const s of states.values()) if (s.allocation.dueKey) paychecksByKey.set(s.allocation.dueKey, new Set([...(paychecksByKey.get(s.allocation.dueKey) ?? []), s.paycheckDate]));
  for (const f of funding) {
    const item = f.item;
    const already = thisPaycheckAllocated(ctx, (a) => a.dueKey === f.key);
    // Everything not yet reserved or planned on another paycheck.
    const open = f.stillNeededCents;
    if (open <= 0) continue;
    const group: AllocationGroup = item.source === 'debt' ? 'debts' : 'bills';
    const targetType: AllocationTargetType = item.source;
    let count: number;
    let reason: string;
    if (item.date <= date || !ctx.nextPayday || item.date <= ctx.nextPayday) {
      // Due before the next paycheck (or already due): this paycheck covers it.
      count = 1;
      reason = item.date < date ? 'Already due' : 'Due before your next paycheck';
    } else {
      // Shared by the last N paychecks before it is due (N = the bill's "paychecks that share it",
      // from that income when the bill is assigned to one). Earlier paychecks leave it for later.
      if (item.incomeSourceId && ctx.paycheck.source && ctx.paycheck.source.id !== item.incomeSourceId) continue;
      const before = item.incomeSourceId ? allPaydaysFor(ctx, item.incomeSourceId, item.date) : ctx.paydays.filter((d) => d < item.date);
      const last = before.slice(-Math.max(1, item.paycheckSplit));
      if (!last.includes(date)) continue;
      count = last.filter((d) => d >= date && (d === date || !paychecksByKey.get(f.key)?.has(d))).length || 1;
      reason = count > 1 ? `Split across ${count} paychecks before it is due` : 'The last paycheck before it is due';
    }
    const need = ceilDiv(open, count);
    lines.push({
      id: `${f.key}`, group, targetType, targetId: item.sourceId, dueKey: f.key, dueDate: item.date, label: item.title,
      amountCents: 0, needCents: need, must: true, reduced: false, reason: already > 0 ? `${reason} (adds to what is already set aside here)` : reason,
    });
  }
  // Earliest first, essential bills before others on the same date.
  return lines.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || Number(isEssentialLine(ctx, b)) - Number(isEssentialLine(ctx, a)));
}

/**
 * Monthly allowances for subscriptions with a spending limit: each paycheck sets aside its
 * per-paycheck amount, never more than the limit for the month in total.
 */
function limitCandidates(ctx: Ctx): SuggestionLine[] {
  const { data, date, states } = ctx;
  const month = date.slice(0, 7);
  const lines: SuggestionLine[] = [];
  for (const sub of data.subscriptions.filter((s) => !s.archived && hasMonthlyLimit(s) && isCharging(s))) {
    const key = limitKey(sub.id, month);
    const cap = sub.budgetCapCents!;
    const already = thisPaycheckAllocated(ctx, (a) => a.dueKey === key);
    const elsewhere = sumCents([...states.values()].filter((s) => s.allocation.dueKey === key && s.allocation.paycheckId !== ctx.paycheck.record?.id).map((s) => s.allocation.amountCents));
    const per = (sub.reservePerPaycheckCents ?? 0) > 0 ? sub.reservePerPaycheckCents! : ceilDiv(cap, paydaysLeftInMonth(ctx));
    const need = Math.max(0, Math.min(per - already, cap - elsewhere - already));
    if (need <= 0) continue;
    lines.push({
      id: key, group: 'bills', targetType: 'subscription', targetId: sub.id, dueKey: key, dueDate: monthRange(month).end, label: `${sub.name} (monthly limit)`,
      amountCents: 0, needCents: need, must: true, reduced: false, reason: `Up to ${(cap / 100).toFixed(2)} a month; what is not used returns at month end`,
    });
  }
  return lines;
}

function isEssentialLine(ctx: Ctx, line: SuggestionLine): boolean {
  if (line.targetType === 'debt') return true;
  if (line.targetType === 'bill') return Boolean(ctx.data.bills.find((b) => b.id === line.targetId)?.isEssential);
  return false;
}

function allPaydaysFor(ctx: Ctx, sourceId: string, before: ISODate): ISODate[] {
  return ctx.data.paychecks.length || ctx.data.incomeSources.length
    ? allPaydaysOfSource(ctx.data, sourceId, addDays(before, -200), addDays(before, -1))
    : [];
}

function allPaydaysOfSource(data: FinanceData, sourceId: string, from: ISODate, to: ISODate): ISODate[] {
  return allPaydays({ ...data, incomeSources: data.incomeSources.filter((s) => s.id === sourceId), paychecks: data.paychecks.filter((p) => p.incomeSourceId === sourceId) }, from, to);
}

function envelopeGroup(e: Envelope): AllocationGroup {
  if (e.purpose === 'extra_debt') return 'extra_debt';
  if (e.purpose === 'buffer') return 'buffer';
  if (e.purpose === 'sinking') return 'savings';
  return e.essential ? 'essentials' : 'discretionary';
}

function envelopeCandidates(ctx: Ctx): SuggestionLine[] {
  const { data, date, states } = ctx;
  const lines: SuggestionLine[] = [];
  const statuses = envelopeStatuses(data, ctx.today, states);
  const month = monthRange(date.slice(0, 7));
  const payLeft = paydaysLeftInMonth(ctx);
  for (const st of statuses) {
    const e = st.envelope;
    const target = e.targetCents ?? 0;
    if (target <= 0) continue;
    const already = thisPaycheckAllocated(ctx, (a) => a.targetType === 'envelope' && a.targetId === e.id);
    let need: Cents;
    let reason: string;
    if (e.targetPer === 'paycheck') {
      // Money still in it from before counts towards this paycheck's target.
      const carried = Math.max(0, st.remainingCents - (ctx.paycheck.received ? already : 0));
      need = Math.max(0, target - already - carried);
      reason = carried > 0 ? `Target each paycheck, less what is still in it` : 'Target each paycheck';
    } else if (e.targetPer === 'month') {
      const others = [...states.values()].filter((s) => s.allocation.targetType === 'envelope' && s.allocation.targetId === e.id && s.paycheckDate >= month.start && s.paycheckDate <= month.end && s.allocation.paycheckId !== ctx.paycheck.record?.id);
      const funded = sumCents(others.map((s) => s.allocation.amountCents));
      need = ceilDiv(Math.max(0, target - funded - already), payLeft);
      reason = payLeft > 1 ? `Monthly target, shared by ${payLeft} paychecks this month` : funded > 0 ? 'The rest of this month’s target' : 'Monthly target';
    } else {
      need = Math.max(0, target - Math.max(0, st.remainingCents) - st.plannedCents);
      reason = 'Building up to its target';
    }
    if (need <= 0) continue;
    const group = envelopeGroup(e);
    lines.push({ id: `envelope:${e.id}`, group, targetType: 'envelope', targetId: e.id, dueKey: null, dueDate: null, label: e.name, amountCents: 0, needCents: need, must: MUST_FUND.has(group), reduced: false, reason });
  }
  // Budget categories with no envelope yet: suggest one (it is created only if you approve).
  const covered = new Set(active(data.envelopes).flatMap((e) => e.categoryIds ?? []));
  for (const { category } of categoryTree(data.categories)) {
    if (!hasBudget(category) || covered.has(category.id)) continue;
    const monthly = monthlyBudgetEquivalent(category, data);
    if (monthly <= 0) continue;
    const need = ceilDiv(monthly, payLeft);
    const group: AllocationGroup = category.isEssential ? 'essentials' : 'discretionary';
    lines.push({
      id: `category:${category.id}`, group, targetType: 'envelope', targetId: null, dueKey: null, dueDate: null, label: category.name, amountCents: 0, needCents: need,
      must: MUST_FUND.has(group), reduced: false, reason: payLeft > 1 ? `From your ${category.name} budget, shared by ${payLeft} paychecks this month` : `From your ${category.name} budget`,
      createEnvelope: { name: category.name, categoryIds: [category.id], essential: Boolean(category.isEssential), targetCents: monthly, targetPer: 'month', color: category.color ?? null },
    });
  }
  return lines;
}

/**
 * Savings for this paycheck, goal by goal (in your order). In turn: your savings rule (a percentage or
 * a fixed amount), a plan made per paycheck, what a dated goal or planned expense needs from each
 * paycheck before its date, or a share of the monthly plan. With "one goal at a time", the total goes
 * to the first goal until it is reached, then to the next. Reached, paused and archived goals are
 * skipped, and a goal tied to a paycheck is only funded from that paycheck.
 */
function goalCandidates(ctx: Ctx): SuggestionLine[] {
  const { data, date, states, today } = ctx;
  const month = monthRange(date.slice(0, 7));
  const payLeft = paydaysLeftInMonth(ctx);
  const sourceId = ctx.paycheck.source?.id ?? null;
  // Goals in your order, then by your financial priorities (stable, so your own order breaks ties).
  const views = goalViews(data, today).map((v, i) => ({ v, i }))
    .sort((a, b) => goalRank(a.v.goal.goalType, ctx.goalTypeOrder) - goalRank(b.v.goal.goalType, ctx.goalTypeOrder) || a.i - b.i).map((x) => x.v);
  const rules = ruleAmounts(data, ctx.paycheck.amountCents, sourceId);
  const lines: SuggestionLine[] = [];
  const open: Array<{ id: string; remainingCents: Cents }> = [];
  for (const v of views) {
    const goal = v.goal;
    if (v.status !== 'active' || v.remainingCents <= 0) continue;
    if (goal.incomeSourceId && goal.incomeSourceId !== sourceId) continue;
    // Plans on other paychecks not settled yet (settled ones are already contributions).
    const otherPlans = [...states.values()].filter((s) => s.allocation.targetType === 'goal' && s.allocation.targetId === goal.id && !s.allocation.settledAt && s.allocation.paycheckId !== ctx.paycheck.record?.id);
    const already = thisPaycheckAllocated(ctx, (a) => a.targetType === 'goal' && a.targetId === goal.id);
    const room = Math.max(0, v.remainingCents - sumCents(otherPlans.map((s) => s.allocation.amountCents)) - already);
    open.push({ id: goal.id, remainingCents: Math.max(0, v.remainingCents - sumCents(otherPlans.map((s) => s.allocation.amountCents))) });
    if (room <= 0) continue;
    const own = rules.filter((r) => r.goal.id === goal.id);
    let need = 0;
    let reason = '';
    if (own.length) {
      need = sumCents(own.map((r) => r.amountCents)) - already;
      reason = `Your savings rule: ${own.map((r) => r.label).join(' and ')}`;
    } else if (goal.contributionFrequency === 'per_paycheck' && (goal.contributionCents ?? 0) > 0) {
      need = (goal.contributionCents ?? 0) - already;
      reason = 'Your plan for each paycheck';
    } else if (goal.targetDate && v.requiredPerPaycheckCents != null && !(v.monthlyPlanCents > 0)) {
      need = v.requiredPerPaycheckCents - already;
      const left = v.paydaysLeft ?? 0;
      reason = v.sinking
        ? `To have it ready by ${goal.targetDate}${left > 1 ? `, shared by ${left} paychecks` : ''}`
        : `To reach the target by ${goal.targetDate}${left > 1 ? `, shared by ${left} paychecks` : ''}`;
    } else if (v.monthlyPlanCents > 0) {
      const contributed = sumCents(data.goalContributions.filter((c) => !c.archived && c.goalId === goal.id && c.date >= month.start && c.date <= month.end && isContributionEntry(c)).map((c) => c.amountCents));
      const planned = sumCents(otherPlans.filter((s) => s.paycheckDate >= month.start && s.paycheckDate <= month.end).map((s) => s.allocation.amountCents));
      need = ceilDiv(Math.max(0, v.monthlyPlanCents - contributed - planned - already), payLeft);
      reason = payLeft > 1 ? `Monthly savings, shared by ${payLeft} paychecks this month` : 'This month’s savings';
    }
    need = Math.min(room, Math.max(0, need));
    if (need <= 0) continue;
    lines.push({ id: `goal:${goal.id}`, group: 'savings', targetType: 'goal', targetId: goal.id, dueKey: null, dueDate: null, label: goal.name, amountCents: 0, needCents: need, must: false, reduced: false, reason });
  }
  if (ctx.savingsMode !== 'one' || lines.length === 0) return lines;
  // One goal at a time: the same total, given to goals in your order.
  const pool = sumCents(lines.map((l) => l.needCents));
  const shares = oneAtATime(pool, open);
  const first = views.find((v) => shares.has(v.goal.id));
  return views.filter((v) => shares.has(v.goal.id)).map((v) => ({
    id: `goal:${v.goal.id}`, group: 'savings' as const, targetType: 'goal' as const, targetId: v.goal.id, dueKey: null, dueDate: null, label: v.goal.name, amountCents: 0,
    needCents: shares.get(v.goal.id)!, must: false, reduced: false,
    reason: v === first ? 'One goal at a time: this one comes first in your order' : `One goal at a time: what ${first?.goal.name ?? 'the first goal'} still needs is covered, so the rest comes here`,
  }));
}

function context(data: FinanceData, paycheck: PaycheckView, today: ISODate, prefs: Prefs): Ctx {
  const date = paycheck.expectedDate;
  const lookahead = addDays(date, Math.max(14, prefs.splitLookaheadDays));
  // Plans lean on regular paydays only: one-off and irregular income may not come, so it is never
  // counted on to share a bill or a monthly target (the paycheck being planned always counts).
  const regular = { ...data, incomeSources: data.incomeSources.filter((s) => !s.irregular && s.frequency !== 'once'), paychecks: data.paychecks.filter((p) => p.incomeSourceId && data.incomeSources.some((s) => s.id === p.incomeSourceId && !s.irregular && s.frequency !== 'once')) };
  const paydays = allPaydays(regular, addDays(date, -31), addDays(lookahead, 31));
  if (!paydays.includes(date)) paydays.push(date);
  paydays.sort();
  return { data, today, paycheck, date, states: allocationStates(data, today), paydays, nextPayday: paydays.find((d) => d > date) ?? null, lookahead, savingsMode: prefs.savingsMode ?? 'split', goalTypeOrder: prefs.goalTypeOrder ?? [] };
}

/** Everything this paycheck could fund, with what each needs from it (amounts not filled in yet). */
export function allocationNeeds(data: FinanceData, paycheck: PaycheckView, today: ISODate, prefs: Prefs = DEFAULT_PREFS): { ctx: Ctx; lines: SuggestionLine[] } {
  const ctx = context(data, paycheck, today, prefs);
  return { ctx, lines: [...obligationCandidates(ctx), ...limitCandidates(ctx), ...envelopeCandidates(ctx), ...goalCandidates(ctx)] };
}

function orderLines(lines: SuggestionLine[], prefs: Prefs): SuggestionLine[] {
  const order = [...prefs.priorityOrder, 'other'] as AllocationGroup[];
  // Bills and debt payments that are due always come first, whatever the order chosen.
  const rank = (g: AllocationGroup) => (g === 'bills' ? -2 : g === 'debts' ? -1 : order.indexOf(g) < 0 ? 99 : order.indexOf(g));
  return lines.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l.group) - rank(b.l.group) || a.i - b.i).map((x) => x.l);
}

function fill(lines: SuggestionLine[], available: Cents): { lines: SuggestionLine[]; left: Cents; shortfall: Cents } {
  let left = available;
  const out: SuggestionLine[] = [];
  for (const line of lines) {
    if (line.must) {
      // Never reduced to fit: a gap is shown as a shortfall.
      out.push({ ...line, amountCents: line.needCents });
      left -= line.needCents;
    } else {
      const amount = Math.max(0, Math.min(line.needCents, left));
      out.push({ ...line, amountCents: amount, reduced: amount < line.needCents });
      left -= amount;
    }
  }
  return { lines: out, left: Math.max(0, left), shortfall: Math.max(0, -left) };
}

/**
 * Suggest how to assign what is left of a paycheck: due bills and debt payments first, then the
 * groups in your order. Nothing is saved until you approve it.
 */
export function suggestAllocations(data: FinanceData, paycheck: PaycheckView, today: ISODate, prefs: Prefs = DEFAULT_PREFS): Suggestion {
  const { ctx, lines } = allocationNeeds(data, paycheck, today, prefs);
  const available = paycheck.unallocatedCents;
  const filled = fill(orderLines(lines, prefs), Math.max(0, available));
  const shortfall = available < 0 ? filled.shortfall - available : filled.shortfall;
  const chosen = filled.lines.filter((l) => l.amountCents > 0 || l.must);
  return {
    paycheck, availableCents: available, lines: chosen, suggestedCents: sumCents(chosen.map((l) => l.amountCents)),
    leftoverCents: filled.left, shortfallCents: shortfall, nextPayday: ctx.nextPayday,
  };
}

// ---------------------------------------------------------------- templates

export interface TemplateResult extends Suggestion {
  /** Must-fund items due now that the template does not include. */
  notInTemplate: SuggestionLine[];
}

/**
 * Apply a template to a paycheck. "Need" lines follow current bills and budgets, percent lines
 * follow the paycheck amount, so a template keeps working when either changes. Must-fund lines
 * are never reduced; a gap is flagged as a shortfall.
 */
export function applyTemplate(template: Pick<AllocationTemplate, 'lines'>, data: FinanceData, paycheck: PaycheckView, today: ISODate, prefs: Prefs = DEFAULT_PREFS): TemplateResult {
  const { ctx, lines: needs } = allocationNeeds(data, paycheck, today, prefs);
  const amount = paycheck.amountCents;
  let left = paycheck.unallocatedCents;
  const out: SuggestionLine[] = [];
  const used = new Set<string>();
  for (const t of template.lines) {
    // A line for a whole group ("Bills due: what is needed") takes every item in that group.
    const wholeGroup = t.mode === 'need' && t.targetType === 'none' && !t.targetId;
    const matches = needs.filter((n) => !used.has(n.id) && (wholeGroup ? n.group === t.group : n.targetType === t.targetType && (n.targetId ?? null) === (t.targetId ?? null)));
    const must = MUST_FUND.has(t.group);
    const base: Omit<SuggestionLine, 'amountCents' | 'needCents'> = {
      id: `tpl:${t.id}`, group: t.group, targetType: t.targetType, targetId: t.targetId, dueKey: null, dueDate: null, label: t.label, must, reduced: false, reason: 'From the template',
    };
    if (t.mode === 'need') {
      for (const n of matches) {
        used.add(n.id);
        const give = must ? n.needCents : Math.max(0, Math.min(n.needCents, left));
        out.push({ ...n, group: t.group, must, amountCents: give, reduced: give < n.needCents, reason: `${n.reason} (template)` });
        left -= give;
      }
      continue;
    }
    let want = t.mode === 'fixed' ? t.amountCents ?? 0 : t.mode === 'percent' ? Math.round((amount * (t.percentBps ?? 0)) / 10_000) : Math.max(0, left);
    const first = matches[0];
    if (first) used.add(first.id);
    if (t.mode === 'rest') want = Math.max(0, left);
    const give = must ? want : Math.max(0, Math.min(want, left));
    out.push({
      ...base, ...(first ? { dueKey: first.dueKey, dueDate: first.dueDate, createEnvelope: first.createEnvelope } : {}),
      amountCents: give, needCents: want, reduced: give < want,
      reason: t.mode === 'fixed' ? 'Fixed amount (template)' : t.mode === 'percent' ? `${(t.percentBps ?? 0) / 100}% of the paycheck (template)` : 'Whatever is left (template)',
    });
    left -= give;
  }
  const notInTemplate = needs.filter((n) => n.must && !used.has(n.id) && n.group !== 'essentials');
  const shortfall = Math.max(0, -left);
  return {
    paycheck, availableCents: paycheck.unallocatedCents, lines: out.filter((l) => l.amountCents > 0 || l.must),
    suggestedCents: sumCents(out.map((l) => l.amountCents)), leftoverCents: Math.max(0, left), shortfallCents: shortfall, nextPayday: ctx.nextPayday, notInTemplate,
  };
}

// ---------------------------------------------------------------- zero-based view

export interface ZeroBasedSummary {
  amountCents: Cents;
  groups: Array<{ group: AllocationGroup; amountCents: Cents; allocations: PaycheckAllocation[] }>;
  assignedCents: Cents;
  /** Positive: still to assign. */
  leftToAssignCents: Cents;
  /** Positive: more assigned than the paycheck. */
  overCents: Cents;
}

export function zeroBased(paycheck: PaycheckView): ZeroBasedSummary {
  const groups = GROUP_ORDER.map((group) => {
    const allocations = paycheck.allocations.filter((a) => a.group === group);
    return { group, amountCents: sumCents(allocations.map((a) => a.amountCents)), allocations };
  }).filter((g) => g.allocations.length > 0);
  const assigned = paycheck.allocatedCents;
  return {
    amountCents: paycheck.amountCents, groups, assignedCents: assigned,
    leftToAssignCents: Math.max(0, paycheck.amountCents - assigned), overCents: Math.max(0, assigned - paycheck.amountCents),
  };
}

/** Days covered by a paycheck (to its next payday), used to show per-day amounts. */
export function paycheckDays(paycheck: PaycheckView, nextPayday: ISODate | null): number {
  if (!nextPayday) {
    const d = fromISODate(paycheck.expectedDate);
    return daysInMonth(d.getFullYear(), d.getMonth());
  }
  return Math.max(1, Math.round((fromISODate(nextPayday).getTime() - fromISODate(paycheck.expectedDate).getTime()) / 86_400_000));
}

/**
 * Money set aside, by the account it sits in: the account a paycheck was deposited to, or the
 * account an envelope is kept in. Envelopes count what is left in them (after spending). This
 * is information only: account balances never change because of it.
 */
export function setAsideByAccount(data: FinanceData, today: ISODate, states = allocationStates(data, today)): Map<string, Cents> {
  const out = new Map<string, Cents>();
  const add = (id: string | null | undefined, cents: Cents) => { if (id && cents > 0) out.set(id, (out.get(id) ?? 0) + cents); };
  const envelopes = envelopeStatuses(data, today, states);
  const kept = new Set(envelopes.filter((e) => e.envelope.accountId).map((e) => e.envelope.id));
  for (const s of states.values()) {
    if (s.allocation.targetType === 'envelope' && s.allocation.targetId && kept.has(s.allocation.targetId)) continue;
    if (s.allocation.targetType === 'envelope') {
      // An envelope with no account: its money stays where the paycheck went, less what was spent.
      const status = envelopes.find((e) => e.envelope.id === s.allocation.targetId);
      const share = status && status.allocatedCents > 0 ? Math.max(0, status.remainingCents) / (status.allocatedCents + status.movedInCents - status.movedOutCents || 1) : 0;
      add(s.paycheck?.accountId, Math.round(Math.min(1, share) * s.reservedCents));
      continue;
    }
    add(s.paycheck?.accountId, s.reservedCents);
  }
  for (const e of envelopes) if (e.envelope.accountId) add(e.envelope.accountId, Math.max(0, e.remainingCents));
  return out;
}

// ---------------------------------------------------------------- monthly limits

export interface LimitRelease {
  allocationId: string;
  paycheckId: string;
  label: string;
  month: string;
  fromCents: Cents;
  toCents: Cents;
}

/**
 * Allowances for months that are over, with money still held: each is trimmed to what the
 * charges used, so the rest goes back to that paycheck's unassigned money. Nothing else changes.
 */
export function unusedLimitReleases(data: FinanceData, today: ISODate, states = allocationStates(data, today)): LimitRelease[] {
  const out: LimitRelease[] = [];
  for (const s of states.values()) {
    const parsed = parseLimitKey(s.allocation.dueKey);
    if (!parsed || today <= monthRange(parsed.month).end) continue;
    if (s.usedCents >= s.allocation.amountCents) continue;
    out.push({ allocationId: s.allocation.id, paycheckId: s.allocation.paycheckId, label: s.allocation.label, month: parsed.month, fromCents: s.allocation.amountCents, toCents: s.usedCents });
  }
  return out;
}
