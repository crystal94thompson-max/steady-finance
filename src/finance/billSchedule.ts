import { isMissing } from './dataStatus';
import type { Bill, BillOccurrence, BillPayment, Transaction } from '../db/types';
import { addDays, daysBetween, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { adjustForWeekend, monthlyEquivalent, occurrencesBetween, yearlyEquivalent, type Schedule } from '../lib/recurrence';

/**
 * Pure bill logic: which dates a bill is due on, and the status of each time it is due.
 * Nothing here reads or writes the database, so it is easy to test.
 */

/** How far ahead due dates are created. */
export const BILL_HORIZON_DAYS = 62;
/** A bill added today with a first due date long ago starts this many days back, so old dates are not invented. */
export const BILL_LOOKBACK_DAYS = 45;

export function billSchedule(bill: Pick<Bill, 'frequency' | 'customEvery' | 'customUnit'>): Schedule {
  return { frequency: bill.frequency, customEvery: bill.customEvery ?? null, customUnit: bill.customUnit ?? null };
}

export function isBillActive(bill: Bill): boolean {
  return !bill.archived && (bill.status ?? 'active') === 'active';
}

export function billMonthly(bill: Bill): Cents {
  return monthlyEquivalent(bill.amountCents, billSchedule(bill));
}

export function billYearly(bill: Bill): Cents {
  return yearlyEquivalent(bill.amountCents, billSchedule(bill));
}

export interface ExpectedDate {
  scheduledDate: ISODate;
  dueDate: ISODate;
}

/**
 * The dates a bill should have, from its first due date up to `to`. Dates more than
 * BILL_LOOKBACK_DAYS before the bill was added are left out (the person did not ask about them),
 * except the first due date itself. The weekend rule moves the due date, never the scheduled date.
 */
export function expectedDates(bill: Bill, to: ISODate): ExpectedDate[] {
  // A due date still to be confirmed creates no due dates (nothing is guessed).
  if (isMissing(bill, 'dueDate')) return [];
  const created = bill.createdAt ? bill.createdAt.slice(0, 10) : bill.dueDate;
  const lookback = addDays(created, -BILL_LOOKBACK_DAYS);
  const from = bill.dueDate > lookback ? bill.dueDate : lookback;
  const until = bill.endDate && bill.endDate < to ? bill.endDate : to;
  const dates = occurrencesBetween(bill.dueDate, billSchedule(bill), from, until, 400);
  if (bill.dueDate < from && bill.dueDate <= until && !dates.includes(bill.dueDate)) dates.unshift(bill.dueDate);
  return dates.map((d) => ({ scheduledDate: d, dueDate: adjustForWeekend(d, bill.weekendRule) }));
}

export type OccurrenceStatus = 'upcoming' | 'due-today' | 'overdue' | 'scheduled' | 'partial' | 'paid' | 'skipped';

export const OCCURRENCE_STATUS_LABEL: Record<OccurrenceStatus, string> = {
  upcoming: 'Upcoming',
  'due-today': 'Due today',
  overdue: 'Overdue',
  scheduled: 'Scheduled',
  partial: 'Partly paid',
  paid: 'Paid',
  skipped: 'Skipped',
};

/** Statuses that still need money or a confirmation. */
export const OPEN_STATUSES: OccurrenceStatus[] = ['upcoming', 'due-today', 'overdue', 'scheduled', 'partial'];

export function paymentsFor(occurrence: BillOccurrence, payments: BillPayment[]): BillPayment[] {
  return payments.filter((p) => !p.archived && p.occurrenceId === occurrence.id);
}

export function paidAmount(occurrence: BillOccurrence, payments: BillPayment[]): Cents {
  return sumCents(paymentsFor(occurrence, payments).map((p) => p.amountCents));
}

/**
 * The status of one due date. Autopay alone never makes a bill "paid": until a payment is
 * recorded it shows as "Scheduled", and once the date has passed it asks to be confirmed.
 */
export function occurrenceStatus(occurrence: BillOccurrence, bill: Pick<Bill, 'autopay'> | undefined, paid: Cents, today: ISODate): OccurrenceStatus {
  if (occurrence.skipped) return 'skipped';
  if (paid > 0 && paid >= occurrence.amountDueCents) return 'paid';
  if (paid > 0) return 'partial';
  if (occurrence.dueDate < today) return 'overdue';
  if (occurrence.paymentScheduledFor || bill?.autopay) return 'scheduled';
  if (occurrence.dueDate === today) return 'due-today';
  return 'upcoming';
}

/** An occurrence is "untouched" when the person has not acted on it, so a schedule change may replace it. */
export function isUntouched(occurrence: BillOccurrence, payments: BillPayment[]): boolean {
  return !occurrence.skipped && !occurrence.manual && !occurrence.paymentScheduledFor && !occurrence.carriedToMonth && paymentsFor(occurrence, payments).length === 0;
}

/** Which month's checklist an occurrence belongs to: the month it was rolled into, or the month it is due. */
export function checklistMonthOf(occurrence: BillOccurrence): string {
  return occurrence.carriedToMonth ?? occurrence.dueDate.slice(0, 7);
}

/** Entries that look like a bill payment already recorded (same amount, within 4 days, not linked to anything). */
export function matchingTransactions(transactions: Transaction[], input: { amountCents: Cents; date: ISODate; accountId?: string | null }, usedIds: Set<string> = new Set()): Transaction[] {
  return transactions
    .filter((t) => !t.archived && !t.linkedId && !usedIds.has(t.id) && (t.kind === 'expense' || t.kind === 'transfer') && t.amountCents === input.amountCents
      && Math.abs(daysBetween(t.date, input.date)) <= 4 && (!input.accountId || t.accountId === input.accountId))
    .sort((a, b) => Math.abs(daysBetween(a.date, input.date)) - Math.abs(daysBetween(b.date, input.date)));
}
