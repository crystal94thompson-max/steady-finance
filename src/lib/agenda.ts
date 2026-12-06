import type { Bill, Debt, IncomeSource, Reminder, Subscription } from '../db/types';
import { dueStatus, type DueStatus } from './calculations';
import { addDays, type ISODate } from './dates';
import { occurrencesBetween } from './recurrence';

export type AgendaKind = 'bill' | 'subscription' | 'income' | 'debt' | 'reminder';

export interface AgendaItem {
  key: string;
  date: ISODate;
  kind: AgendaKind;
  title: string;
  amountCents: number | null;
  status: DueStatus;
  /** Required actions are separated from optional information in the UI. */
  required: boolean;
  autopay?: boolean;
  sourceTable: string;
  sourceId: string;
}

export interface AgendaSources {
  bills?: Bill[];
  subscriptions?: Subscription[];
  incomeSources?: IncomeSource[];
  debts?: Debt[];
  reminders?: Reminder[];
}

/**
 * Builds a single date-ordered list of everything happening between two dates.
 * Overdue one-off items (dates before `from`) are included so nothing is silently missed.
 */
export function buildAgenda(sources: AgendaSources, from: ISODate, days: number, soonDays = 3): AgendaItem[] {
  const to = addDays(from, days);
  const items: AgendaItem[] = [];
  const active = <T extends { archived: number }>(rows: T[] = []) => rows.filter((r) => !r.archived);

  for (const bill of active(sources.bills)) {
    // A bill's dueDate is the next unpaid due date; if it is in the past, it is overdue.
    const dates = bill.dueDate < from ? [bill.dueDate, ...occurrencesBetween(bill.dueDate, bill.frequency, from, to).filter((d) => d !== bill.dueDate)] : occurrencesBetween(bill.dueDate, bill.frequency, from, to);
    for (const date of dates) {
      items.push({
        key: `bill-${bill.id}-${date}`, date, kind: 'bill', title: bill.name, amountCents: bill.amountCents,
        status: dueStatus(date, from, { soonDays }), required: !bill.autopay, autopay: bill.autopay, sourceTable: 'bills', sourceId: bill.id,
      });
    }
  }
  for (const sub of active(sources.subscriptions).filter((s) => s.status === 'active' || s.status === 'trial')) {
    for (const date of occurrencesBetween(sub.nextRenewalDate, sub.frequency, from, to)) {
      items.push({
        key: `sub-${sub.id}-${date}`, date, kind: 'subscription', title: sub.status === 'trial' ? `${sub.name} (trial ends)` : sub.name,
        amountCents: sub.amountCents, status: dueStatus(date, from, { soonDays }), required: sub.status === 'trial', sourceTable: 'subscriptions', sourceId: sub.id,
      });
    }
  }
  for (const income of active(sources.incomeSources)) {
    for (const date of occurrencesBetween(income.nextPayDate, income.frequency, from, to)) {
      items.push({ key: `inc-${income.id}-${date}`, date, kind: 'income', title: income.name, amountCents: income.amountCents, status: 'upcoming', required: false, sourceTable: 'incomeSources', sourceId: income.id });
    }
  }
  for (const debt of active(sources.debts)) {
    if (!debt.nextDueDate || debt.nextDueDate > to) continue;
    items.push({
      key: `debt-${debt.id}`, date: debt.nextDueDate, kind: 'debt', title: `${debt.name} payment`, amountCents: debt.minimumPaymentCents,
      status: dueStatus(debt.nextDueDate, from, { soonDays }), required: true, sourceTable: 'debts', sourceId: debt.id,
    });
  }
  for (const reminder of active(sources.reminders).filter((r) => !r.done)) {
    if (reminder.dueDate > to) continue;
    items.push({
      key: `rem-${reminder.id}`, date: reminder.dueDate, kind: 'reminder', title: reminder.title, amountCents: null,
      status: dueStatus(reminder.dueDate, from, { soonDays }), required: reminder.isRequired, sourceTable: 'reminders', sourceId: reminder.id,
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || Number(b.required) - Number(a.required) || a.title.localeCompare(b.title));
}
