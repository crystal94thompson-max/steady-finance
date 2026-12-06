import { dueStatus, type DueStatus } from '../lib/calculations';
import { addDays, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { occurrencesBetween } from '../lib/recurrence';
import { active, type FinanceData } from './data';

export type ObligationKind = 'bill' | 'debt' | 'subscription' | 'payday' | 'reminder';
export type ObligationGroup = 'overdue' | 'today' | 'week' | 'subscriptions' | 'paydays';

export interface Obligation {
  key: string;
  kind: ObligationKind;
  group: ObligationGroup;
  title: string;
  date: ISODate;
  amountCents: Cents | null;
  status: DueStatus;
  autopay: boolean;
  /** Needs the person to do something (not autopay). */
  required: boolean;
  sourceTable: 'bills' | 'debts' | 'subscriptions' | 'incomeSources' | 'reminders';
  sourceId: string;
}

export const GROUP_LABELS: Record<ObligationGroup, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Due in the next 7 days',
  subscriptions: 'Upcoming subscriptions',
  paydays: 'Upcoming paydays',
};

function groupFor(date: ISODate, today: ISODate, weekEnd: ISODate): ObligationGroup | null {
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  if (date <= weekEnd) return 'week';
  return null;
}

/** Everything coming up, grouped for the dashboard. Subscriptions and paydays look 14 days ahead. */
export function buildObligations(data: FinanceData, today: ISODate, options: { weekDays?: number; lookaheadDays?: number } = {}): Obligation[] {
  const weekEnd = addDays(today, options.weekDays ?? 7);
  const lookahead = addDays(today, options.lookaheadDays ?? 14);
  const items: Obligation[] = [];

  for (const bill of active(data.bills)) {
    for (const date of occurrencesBetween(bill.dueDate, bill.frequency, bill.dueDate, weekEnd)) {
      const group = groupFor(date, today, weekEnd);
      if (!group) continue;
      items.push({
        key: `bill-${bill.id}-${date}`, kind: 'bill', group, title: bill.name, date, amountCents: bill.amountCents,
        status: dueStatus(date, today), autopay: bill.autopay, required: !bill.autopay, sourceTable: 'bills', sourceId: bill.id,
      });
    }
  }
  for (const debt of active(data.debts).filter((d) => d.balanceCents > 0 && d.nextDueDate)) {
    const group = groupFor(debt.nextDueDate!, today, weekEnd);
    if (!group) continue;
    items.push({
      key: `debt-${debt.id}-${debt.nextDueDate}`, kind: 'debt', group, title: `${debt.name} payment`, date: debt.nextDueDate!,
      amountCents: Math.min(debt.minimumPaymentCents, debt.balanceCents), status: dueStatus(debt.nextDueDate, today), autopay: false, required: true, sourceTable: 'debts', sourceId: debt.id,
    });
  }
  for (const reminder of active(data.reminders).filter((r) => !r.done && r.isRequired)) {
    const group = groupFor(reminder.dueDate, today, weekEnd);
    if (!group) continue;
    items.push({
      key: `rem-${reminder.id}`, kind: 'reminder', group, title: reminder.title, date: reminder.dueDate, amountCents: null,
      status: dueStatus(reminder.dueDate, today), autopay: false, required: true, sourceTable: 'reminders', sourceId: reminder.id,
    });
  }
  for (const sub of active(data.subscriptions).filter((s) => s.status === 'active' || s.status === 'trial')) {
    // Subscriptions renew on their own, so only renewals from today onward are shown.
    for (const date of occurrencesBetween(sub.nextRenewalDate, sub.frequency, today, lookahead)) {
      items.push({
        key: `sub-${sub.id}-${date}`, kind: 'subscription', group: 'subscriptions',
        title: sub.status === 'trial' ? `${sub.name} (free trial ends)` : sub.name, date, amountCents: sub.amountCents,
        status: dueStatus(date, today), autopay: true, required: sub.status === 'trial', sourceTable: 'subscriptions', sourceId: sub.id,
      });
    }
  }
  for (const income of active(data.incomeSources)) {
    for (const date of occurrencesBetween(income.nextPayDate, income.frequency, income.nextPayDate, lookahead)) {
      items.push({
        key: `pay-${income.id}-${date}`, kind: 'payday', group: 'paydays', title: income.name, date, amountCents: income.amountCents,
        status: date < today ? 'overdue' : dueStatus(date, today), autopay: false, required: date <= today, sourceTable: 'incomeSources', sourceId: income.id,
      });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
