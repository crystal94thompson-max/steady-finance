import type { Bill, BillOccurrence, Subscription } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { occurrencesBetween } from '../lib/recurrence';
import { BILL_HORIZON_DAYS, expectedDates, isBillActive, occurrenceStatus, OPEN_STATUSES, type OccurrenceStatus } from './billSchedule';
import { active, type FinanceData } from './data';
import { debtViews, isPaymentEntry } from './debtMath';
import { chargeAmount, chargeDates, hasMonthlyLimit, isCharging } from './subscriptions';

/**
 * One shared list of everything that recurs: bill due dates, subscription renewals and debt
 * payments. A subscription or debt that a bill already covers ("the same payment as") is left
 * out, so nothing is counted twice anywhere this list is used (calendar, dashboard, reports,
 * safe-to-spend, paycheck plan).
 */

export type RecurringSource = 'bill' | 'subscription' | 'debt';

export interface RecurringItem {
  key: string;
  source: RecurringSource;
  sourceId: string;
  title: string;
  /** The date it is due (after any weekend move or manual change). */
  date: ISODate;
  /** The date the schedule gave, before any move. */
  scheduledDate: ISODate;
  amountDueCents: Cents;
  paidCents: Cents;
  remainingCents: Cents;
  status: OccurrenceStatus;
  autopay: boolean;
  variable: boolean;
  essential: boolean;
  categoryId: string | null;
  accountId: string | null;
  incomeSourceId: string | null;
  /** How many paychecks share this (1 = one paycheck). */
  paycheckSplit: number;
  /** The stored occurrence, when there is one (bills only). Projected dates have none. */
  occurrence: BillOccurrence | null;
  bill: Bill | null;
}

export const isOpen = (item: Pick<RecurringItem, 'status'>) => OPEN_STATUSES.includes(item.status);

/** Subscriptions and debts that a bill already stands for. */
export function coveredKeys(bills: Bill[]): Set<string> {
  return new Set(active(bills).filter((b) => b.coversTable && b.coversId).map((b) => `${b.coversTable}:${b.coversId}`));
}

function billItem(bill: Bill, occ: BillOccurrence | null, scheduledDate: ISODate, dueDate: ISODate, amountDue: Cents, paid: Cents, today: ISODate): RecurringItem {
  const fakeOcc = occ ?? ({ id: '', billId: bill.id, scheduledDate, dueDate, amountDueCents: amountDue } as BillOccurrence);
  return {
    key: occ ? `occ-${occ.id}` : `bill-${bill.id}-${scheduledDate}`,
    source: 'bill', sourceId: bill.id, title: bill.name, date: dueDate, scheduledDate,
    amountDueCents: amountDue, paidCents: paid, remainingCents: fakeOcc.skipped ? 0 : Math.max(0, amountDue - paid),
    status: occurrenceStatus(fakeOcc, bill, paid, today),
    autopay: bill.autopay, variable: bill.isVariableAmount, essential: bill.isEssential,
    categoryId: bill.categoryId ?? null, accountId: bill.accountId ?? null, incomeSourceId: bill.incomeSourceId ?? null,
    paycheckSplit: Math.max(1, Math.min(4, Number(bill.paycheckSplit) || 1)),
    occurrence: occ, bill,
  };
}

/**
 * Every bill due date between `from` and `to`. Stored occurrences are used as they are;
 * dates past the stored ones (or for a bill with none stored yet) are projected from the schedule.
 */
export function billItems(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): RecurringItem[] {
  const payments = data.billPayments.filter((p) => !p.archived);
  const paidByOcc = new Map<string, Cents>();
  for (const p of payments) if (p.occurrenceId) paidByOcc.set(p.occurrenceId, (paidByOcc.get(p.occurrenceId) ?? 0) + p.amountCents);
  const occsByBill = new Map<string, BillOccurrence[]>();
  for (const o of data.billOccurrences ?? []) if (!o.archived) occsByBill.set(o.billId, [...(occsByBill.get(o.billId) ?? []), o]);
  const items: RecurringItem[] = [];
  for (const bill of data.bills.filter((b) => !b.archived)) {
    const stored = occsByBill.get(bill.id) ?? [];
    for (const o of stored) {
      if (o.dueDate < from || o.dueDate > to) continue;
      items.push(billItem(bill, o, o.scheduledDate, o.dueDate, o.amountDueCents, paidByOcc.get(o.id) ?? 0, today));
    }
    if (!isBillActive(bill)) continue;
    // Project further dates from the schedule (never ones already stored).
    const last = stored.reduce<ISODate | null>((m, o) => (m && m > o.scheduledDate ? m : o.scheduledDate), null);
    const have = new Set(stored.map((o) => o.scheduledDate));
    const projectTo = to > addDays(today, BILL_HORIZON_DAYS) || !last ? to : null;
    if (!projectTo) continue;
    for (const e of expectedDates(bill, projectTo)) {
      if (have.has(e.scheduledDate) || (last && e.scheduledDate <= last) || e.dueDate < from || e.dueDate > to) continue;
      // Payments recorded before occurrences existed are matched by their due date.
      const paid = sumCents(payments.filter((p) => !p.occurrenceId && p.billId === bill.id && p.dueDate === e.dueDate).map((p) => p.amountCents));
      items.push(billItem(bill, null, e.scheduledDate, e.dueDate, bill.amountCents, paid, today));
    }
  }
  return items;
}

function subscriptionItems(subs: Subscription[], covered: Set<string>, from: ISODate, to: ISODate, today: ISODate): RecurringItem[] {
  const items: RecurringItem[] = [];
  // A subscription with a monthly limit is funded as a monthly allowance (see allocations.ts), not per charge.
  for (const sub of subs.filter((s) => isCharging(s) && !covered.has(`subscriptions:${s.id}`) && !hasMonthlyLimit(s))) {
    // Subscriptions renew on their own, so only renewals from today onward are listed.
    const amount = chargeAmount(sub);
    for (const date of chargeDates(sub, from > today ? from : today, to)) {
      items.push({
        key: `sub-${sub.id}-${date}`, source: 'subscription', sourceId: sub.id, title: sub.status === 'trial' && date === sub.nextRenewalDate ? `${sub.name} (free trial ends)` : sub.name,
        date, scheduledDate: date, amountDueCents: amount, paidCents: 0, remainingCents: amount,
        status: date === today ? 'due-today' : 'scheduled', autopay: true, variable: false, essential: sub.importance === 'essential',
        categoryId: sub.categoryId ?? null, accountId: sub.accountId ?? null, incomeSourceId: null, paycheckSplit: 1, occurrence: null, bill: null,
      });
    }
  }
  return items;
}

/**
 * Debt payments due: each unpaid installment for a payment plan, otherwise the required payment
 * monthly from the next due date (less anything already paid toward it). An overdue one is listed once.
 */
function debtItems(data: FinanceData, covered: Set<string>, from: ISODate, to: ISODate, today: ISODate): RecurringItem[] {
  const items: RecurringItem[] = [];
  const statusOf = (date: ISODate): RecurringItem['status'] => (date < today ? 'overdue' : date === today ? 'due-today' : 'upcoming');
  for (const view of debtViews(data, today)) {
    const debt = view.debt;
    if (!view.active || covered.has(`debts:${debt.id}`)) continue;
    const base = {
      source: 'debt' as const, sourceId: debt.id, autopay: Boolean(debt.autopay), variable: false, essential: true,
      categoryId: null, accountId: debt.accountId ?? null, incomeSourceId: debt.incomeSourceId ?? null, paycheckSplit: 1, occurrence: null, bill: null,
    };
    if (view.installments.length) {
      const open = view.installments.filter((i) => !i.paid);
      for (const [n, inst] of open.entries()) {
        if (inst.dueDate > to || (inst.dueDate < from && !(n === 0 && inst.dueDate < today))) continue;
        items.push({
          ...base, key: `debt-${debt.id}-${inst.dueDate}`, title: `${debt.name} payment ${inst.seq} of ${view.installments.length}`,
          date: inst.dueDate, scheduledDate: inst.dueDate, amountDueCents: inst.amountCents, paidCents: inst.paidCents, remainingCents: inst.remainingCents, status: statusOf(inst.dueDate),
        });
      }
      continue;
    }
    if (!debt.nextDueDate) continue;
    const amount = Math.min(debt.minimumPaymentCents, view.balanceCents);
    if (amount <= 0) continue;
    const dates = occurrencesBetween(debt.nextDueDate, 'monthly', debt.nextDueDate < from ? debt.nextDueDate : from, to);
    for (const date of dates) {
      if (date < from && !(date === debt.nextDueDate && date < today)) continue;
      const paid = date === debt.nextDueDate ? Math.min(amount, sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === debt.id && p.dueDate === date && isPaymentEntry(p)).map((p) => p.amountCents))) : 0;
      items.push({
        ...base, key: `debt-${debt.id}-${date}`, title: `${debt.name} payment`,
        date, scheduledDate: date, amountDueCents: amount, paidCents: paid, remainingCents: amount - paid, status: statusOf(date),
      });
    }
  }
  return items;
}

/** Bills, subscriptions and debt payments due between two dates, with nothing counted twice. */
export function recurringItems(data: FinanceData, from: ISODate, to: ISODate, today: ISODate, options: { sources?: RecurringSource[] } = {}): RecurringItem[] {
  const sources = options.sources ?? ['bill', 'subscription', 'debt'];
  const covered = coveredKeys(data.bills);
  return [
    ...(sources.includes('bill') ? billItems(data, from, to, today) : []),
    ...(sources.includes('subscription') ? subscriptionItems(data.subscriptions, covered, from, to, today) : []),
    ...(sources.includes('debt') ? debtItems(data, covered, from, to, today) : []),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/** Open bill items that are due on or before a date (including any still open from earlier). */
export function openBillsThrough(data: FinanceData, to: ISODate, today: ISODate, lookbackDays = 120): RecurringItem[] {
  return billItems(data, addDays(today, -lookbackDays), to, today).filter(isOpen).sort((a, b) => a.date.localeCompare(b.date));
}
