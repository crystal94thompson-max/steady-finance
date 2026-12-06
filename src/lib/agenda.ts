import type { Bill, BillOccurrence, BillPayment, Debt, IncomeSource, Reminder, Subscription } from '../db/types';
import { EMPTY_FINANCE_DATA, type FinanceData } from '../finance/data';
import { isOpen, recurringItems } from '../finance/recurring';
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
  /** Bills: the due date (occurrence) this is for, when stored. */
  occurrenceId?: string | null;
  /** Bills: part of it is paid; amountCents is what is left. */
  partial?: boolean;
}

export interface AgendaSources {
  bills?: Bill[];
  billOccurrences?: BillOccurrence[];
  billPayments?: BillPayment[];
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

  // Bills, subscriptions and debt payments come from the shared recurring list, so a subscription
  // or debt that a bill stands for appears once. Unpaid bills from before `from` are included.
  const data: FinanceData = {
    ...EMPTY_FINANCE_DATA, bills: sources.bills ?? [], billOccurrences: sources.billOccurrences ?? [], billPayments: sources.billPayments ?? [],
    subscriptions: sources.subscriptions ?? [], debts: sources.debts ?? [],
  };
  for (const item of recurringItems(data, addDays(from, -120), to, from)) {
    if (item.source === 'bill' && !isOpen(item)) continue;
    if (item.source === 'debt' && item.date < from && item.date !== data.debts.find((d) => d.id === item.sourceId)?.nextDueDate) continue;
    const kind: AgendaKind = item.source;
    const sub = item.source === 'subscription' ? data.subscriptions.find((x) => x.id === item.sourceId) : undefined;
    items.push({
      key: item.key, date: item.date, kind, title: sub?.status === 'trial' ? `${sub.name} (trial ends)` : item.title,
      amountCents: item.source === 'bill' ? item.remainingCents : item.amountDueCents,
      status: dueStatus(item.date, from, { soonDays }),
      required: item.source === 'bill' ? !item.autopay || item.date < from : item.source === 'subscription' ? sub?.status === 'trial' : true,
      autopay: item.source === 'bill' ? item.autopay : undefined,
      sourceTable: item.source === 'bill' ? 'bills' : item.source === 'debt' ? 'debts' : 'subscriptions', sourceId: item.sourceId,
      occurrenceId: item.occurrence?.id ?? null, partial: item.status === 'partial',
    });
  }
  for (const income of active(sources.incomeSources)) {
    for (const date of occurrencesBetween(income.nextPayDate, income.frequency, from, to)) {
      items.push({ key: `inc-${income.id}-${date}`, date, kind: 'income', title: income.name, amountCents: income.amountCents, status: 'upcoming', required: false, sourceTable: 'incomeSources', sourceId: income.id });
    }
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
