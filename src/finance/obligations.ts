import { dueStatus, type DueStatus } from '../lib/calculations';
import { addDays, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { occurrencesBetween } from '../lib/recurrence';
import { incomeSchedule, paycheckTransaction } from './income';
import { active, type FinanceData } from './data';
import { isOpen, recurringItems } from './recurring';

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
  /** Bills: the due date (occurrence) this is for. */
  occurrenceId?: string | null;
  /** Part of it is already paid; amountCents is what is left. */
  partial?: boolean;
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

  // Bills and debt payments come from the shared recurring list, so nothing is counted twice.
  for (const item of recurringItems(data, addDays(today, -120), weekEnd, today, { sources: ['bill', 'debt'] })) {
    if (!isOpen(item)) continue;
    const group = groupFor(item.date, today, weekEnd);
    if (!group) continue;
    const isBill = item.source === 'bill';
    items.push({
      key: item.key, kind: isBill ? 'bill' : 'debt', group, title: item.title, date: item.date, amountCents: item.remainingCents,
      status: dueStatus(item.date, today), autopay: item.autopay, required: !item.autopay || item.date < today,
      sourceTable: isBill ? 'bills' : 'debts', sourceId: item.sourceId, occurrenceId: item.occurrence?.id ?? null, partial: item.status === 'partial',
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
  for (const item of recurringItems(data, today, lookahead, today, { sources: ['subscription'] })) {
    const sub = data.subscriptions.find((x) => x.id === item.sourceId);
    items.push({
      key: item.key, kind: 'subscription', group: 'subscriptions', title: item.title, date: item.date, amountCents: item.amountDueCents,
      status: dueStatus(item.date, today), autopay: true, required: sub?.status === 'trial', sourceTable: 'subscriptions', sourceId: item.sourceId,
    });
  }
  // Last days to cancel, so a planned cancellation is not missed.
  for (const sub of active(data.subscriptions).filter((s) => s.cancelDeadline && !['cancelled', 'expired', 'paused'].includes(s.status))) {
    if (sub.cancelDeadline! < today || sub.cancelDeadline! > lookahead) continue;
    items.push({
      key: `sub-deadline-${sub.id}`, kind: 'subscription', group: 'subscriptions', title: `Last day to cancel ${sub.name}`, date: sub.cancelDeadline!, amountCents: null,
      status: dueStatus(sub.cancelDeadline!, today), autopay: false, required: sub.status === 'considering' || sub.status === 'cancel_scheduled' || sub.status === 'trial', sourceTable: 'subscriptions', sourceId: sub.id,
    });
  }
  for (const income of active(data.incomeSources)) {
    const schedule = incomeSchedule(income);
    // Irregular income: only the expected paychecks you added that have not arrived yet.
    const dates = schedule
      ? occurrencesBetween(income.nextPayDate, schedule, income.nextPayDate, lookahead)
      : (data.paychecks ?? []).filter((p) => !p.archived && !p.skipped && p.incomeSourceId === income.id && p.expectedDate <= lookahead && !paycheckTransaction(data, p, income.id, p.expectedDate)).map((p) => p.expectedDate);
    for (const date of dates) {
      items.push({
        key: `pay-${income.id}-${date}`, kind: 'payday', group: 'paydays', title: income.name, date, amountCents: income.amountCents,
        status: date < today ? 'overdue' : dueStatus(date, today), autopay: false, required: date <= today, sourceTable: 'incomeSources', sourceId: income.id,
      });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
