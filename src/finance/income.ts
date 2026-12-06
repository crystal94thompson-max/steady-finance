import type { IncomeSource, IncomeType, Paycheck, PaycheckAllocation, Transaction } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { nextOccurrence, nthOccurrence, occurrencesInRange, type Schedule } from '../lib/recurrence';
import type { FinanceData } from './data';

/**
 * Income schedules and paycheck occurrences.
 *
 * A paycheck is expected income until its income entry (a transaction) exists. Only then is it
 * money you have. A paycheck record is stored only when you plan, receive or note something;
 * otherwise paydays are worked out from the schedule. Irregular income has no schedule: its
 * paydays are the expected paychecks you add yourself.
 */

export const INCOME_TYPE_LABELS: Record<IncomeType, string> = {
  employment: 'Regular job', military: 'Military pay', bonus: 'Bonus', additional: 'Additional job',
  household: 'Household contribution', reimbursement: 'Reimbursement', other: 'Other income',
};

export type PaycheckStatus = 'upcoming' | 'received' | 'partial' | 'allocated' | 'reconciled';

export const PAYCHECK_STATUS_LABELS: Record<PaycheckStatus, string> = {
  upcoming: 'Upcoming', received: 'Received', partial: 'Partly assigned', allocated: 'Fully assigned', reconciled: 'Reconciled',
};

/** The schedule of a regular income source, or null for irregular income. */
export function incomeSchedule(source: Pick<IncomeSource, 'frequency' | 'customEvery' | 'customUnit' | 'irregular' | 'nextPayDate'>): Schedule | null {
  if (source.irregular || !source.frequency || !source.nextPayDate) return null;
  return { frequency: source.frequency, customEvery: source.customEvery ?? null, customUnit: source.customUnit ?? null };
}

/** Scheduled paydays in [from, to], including ones before the next payday. */
export function scheduledPaydays(source: IncomeSource, from: ISODate, to: ISODate): ISODate[] {
  const schedule = incomeSchedule(source);
  if (!schedule || from > to) return [];
  return occurrencesInRange(source.nextPayDate, schedule, from, to);
}

/** The next scheduled payday on or after `from` (null for irregular or a past one-off). */
export function nextScheduledPayday(source: IncomeSource, from: ISODate): ISODate | null {
  const schedule = incomeSchedule(source);
  return schedule ? nextOccurrence(source.nextPayDate, schedule, from) : null;
}

/** The nth payday counted from the next payday (n can be negative). Regular income only. */
export function nthPayday(source: IncomeSource, n: number): ISODate | null {
  const schedule = incomeSchedule(source);
  return schedule ? nthOccurrence(source.nextPayDate, schedule, n) : null;
}

/** Times a year an income source pays (for per-paycheck budgets); irregular counts as monthly. */
export function paysPerYear(source: IncomeSource): number {
  const schedule = incomeSchedule(source);
  if (!schedule) return 12;
  switch (schedule.frequency) {
    case 'weekly': return 52;
    case 'biweekly': return 26;
    case 'semimonthly': return 24;
    case 'every4weeks': return 13;
    case 'monthly': return 12;
    case 'quarterly': return 4;
    case 'yearly': return 1;
    case 'once': return 1;
    case 'custom': {
      const every = Math.max(1, schedule.customEvery ?? 1);
      return schedule.customUnit === 'days' ? 365.25 / every : schedule.customUnit === 'weeks' ? 52 / every : 12 / every;
    }
    default: return 12;
  }
}

export const projectedKey = (sourceId: string, date: ISODate) => `${sourceId}:${date}`;

export interface PaycheckView {
  /** The record id once stored; `sourceId:date` while it is only on the schedule. */
  key: string;
  record: Paycheck | null;
  source: IncomeSource | null;
  name: string;
  expectedDate: ISODate;
  expectedCents: Cents;
  received: boolean;
  transaction: Transaction | null;
  receivedDate: ISODate | null;
  receivedCents: Cents | null;
  accountId: string | null;
  /** What can be assigned: the amount received, or (only as a plan) the amount expected. */
  amountCents: Cents;
  allocations: PaycheckAllocation[];
  allocatedCents: Cents;
  /** Amount minus allocated. Negative means more is assigned than the paycheck. */
  unallocatedCents: Cents;
  status: PaycheckStatus;
  finalized: boolean;
  /** Not received yet: every figure is a plan, not money you have. */
  isProjected: boolean;
}

/** The income entry for a paycheck: the linked one, or one logged against the same payday. */
export function paycheckTransaction(data: Pick<FinanceData, 'transactions'>, record: Paycheck | null, sourceId: string | null, date: ISODate): Transaction | null {
  const live = data.transactions.filter((t) => !t.archived && t.kind === 'income');
  if (record?.transactionId) {
    const linked = live.find((t) => t.id === record.transactionId);
    if (linked) return linked;
  }
  if (!sourceId) return null;
  return live.find((t) => t.linkedTable === 'incomeSources' && t.linkedId === sourceId && t.linkedDate === date) ?? null;
}

function statusOf(received: boolean, record: Paycheck | null, amount: Cents, allocated: Cents): PaycheckStatus {
  if (record?.reconciledAt) return 'reconciled';
  if (!received) return 'upcoming';
  if (allocated <= 0) return 'received';
  if (allocated < amount && !record?.finalizedAt) return 'partial';
  return 'allocated';
}

function view(data: FinanceData, record: Paycheck | null, source: IncomeSource | null, date: ISODate, byPaycheck: Map<string, PaycheckAllocation[]>): PaycheckView {
  const transaction = paycheckTransaction(data, record, source?.id ?? record?.incomeSourceId ?? null, date);
  const expected = record?.expectedCents ?? source?.amountCents ?? 0;
  const received = Boolean(transaction);
  const receivedCents = transaction ? transaction.amountCents : null;
  const amount = receivedCents ?? expected;
  const allocations = record ? byPaycheck.get(record.id) ?? [] : [];
  const allocated = sumCents(allocations.map((a) => a.amountCents));
  return {
    key: record?.id ?? projectedKey(source!.id, date),
    record, source,
    name: source?.name ?? record?.name ?? 'Income',
    expectedDate: date,
    expectedCents: expected,
    received, transaction,
    receivedDate: transaction?.date ?? null,
    receivedCents,
    accountId: transaction?.accountId ?? record?.accountId ?? source?.accountId ?? null,
    amountCents: amount,
    allocations, allocatedCents: allocated, unallocatedCents: amount - allocated,
    status: statusOf(received, record, amount, allocated),
    finalized: Boolean(record?.finalizedAt),
    isProjected: !received,
  };
}

export function allocationsByPaycheck(allocations: PaycheckAllocation[]): Map<string, PaycheckAllocation[]> {
  const map = new Map<string, PaycheckAllocation[]>();
  for (const a of allocations) if (!a.archived) map.set(a.paycheckId, [...(map.get(a.paycheckId) ?? []), a]);
  return map;
}

/**
 * Every paycheck expected in [from, to]: scheduled paydays, expected paychecks you added and
 * one-off income, merged so each payday appears once. Skipped paychecks are left out unless asked for.
 */
export function paycheckViews(data: FinanceData, from: ISODate, to: ISODate, options: { includeSkipped?: boolean } = {}): PaycheckView[] {
  const records = data.paychecks.filter((p) => !p.archived);
  const byPaycheck = allocationsByPaycheck(data.paycheckAllocations);
  const sources = new Map(data.incomeSources.map((s) => [s.id, s]));
  const out: PaycheckView[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (record.expectedDate < from || record.expectedDate > to) continue;
    const source = record.incomeSourceId ? sources.get(record.incomeSourceId) ?? null : null;
    seen.add(projectedKey(record.incomeSourceId ?? record.id, record.expectedDate));
    if (record.skipped && !options.includeSkipped) continue;
    out.push(view(data, record, source, record.expectedDate, byPaycheck));
  }
  for (const source of data.incomeSources.filter((s) => !s.archived)) {
    for (const date of scheduledPaydays(source, from, to)) {
      if (seen.has(projectedKey(source.id, date))) continue;
      out.push(view(data, null, source, date, byPaycheck));
    }
  }
  return out.sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.name.localeCompare(b.name));
}

/** One paycheck by key (record id or `sourceId:date`). */
export function findPaycheck(data: FinanceData, key: string): PaycheckView | null {
  const record = data.paychecks.find((p) => p.id === key && !p.archived);
  if (record) {
    const source = record.incomeSourceId ? data.incomeSources.find((s) => s.id === record.incomeSourceId) ?? null : null;
    return view(data, record, source, record.expectedDate, allocationsByPaycheck(data.paycheckAllocations));
  }
  const i = key.lastIndexOf(':');
  if (i < 0) return null;
  const sourceId = key.slice(0, i);
  const date = key.slice(i + 1);
  const source = data.incomeSources.find((s) => s.id === sourceId);
  if (!source) return null;
  const stored = data.paychecks.find((p) => !p.archived && p.incomeSourceId === sourceId && p.expectedDate === date);
  return view(data, stored ?? null, source, date, allocationsByPaycheck(data.paycheckAllocations));
}

/** Paydays (any income, not skipped) in [from, to], sorted and without repeats. */
export function allPaydays(data: FinanceData, from: ISODate, to: ISODate): ISODate[] {
  return [...new Set(paycheckViews(data, from, to).map((p) => p.expectedDate))].sort();
}

/** The first payday strictly after `date`, or null when none is known within a year. */
export function nextPaydayAfter(data: FinanceData, date: ISODate): ISODate | null {
  return allPaydays(data, addDays(date, 1), addDays(date, 366))[0] ?? null;
}

/** Ids of stored paychecks that have arrived (their income entry exists). */
export function receivedPaycheckIds(data: FinanceData): Set<string> {
  const ids = new Set<string>();
  for (const p of data.paychecks) {
    if (!p.archived && paycheckTransaction(data, p, p.incomeSourceId, p.expectedDate)) ids.add(p.id);
  }
  return ids;
}
