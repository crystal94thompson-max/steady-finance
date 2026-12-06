import type { AppSettings } from '../db/settings';
import { addDays, daysBetween, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import type { FinanceData } from './data';
import { openBillsThrough, type RecurringItem } from './recurring';

/**
 * One calm summary of bills coming up, instead of a separate alert for each.
 * Each bill can set how many days ahead it is mentioned, or turn reminders off.
 * A single reminder can be dismissed or snoozed.
 */

export interface ReminderSummary {
  items: RecurringItem[];
  totalCents: Cents;
  /** Short sentence for a notification or banner. */
  text: string;
}

export const MAX_REMINDER_DAYS = 30;

export function reminderWindow(item: RecurringItem, defaultDays: number): number {
  const days = item.bill?.reminderDaysBefore;
  return Math.min(MAX_REMINDER_DAYS, Math.max(0, days == null ? defaultDays : days));
}

export function billReminderSummary(data: FinanceData, settings: Pick<AppSettings, 'reminders'>, today: ISODate): ReminderSummary {
  const defaultDays = settings.reminders.dueSoonDays;
  if (!settings.reminders.enabled) return { items: [], totalCents: 0, text: '' };
  const items = openBillsThrough(data, addDays(today, MAX_REMINDER_DAYS), today).filter((item) => {
    if (item.bill?.remindersEnabled === false) return false;
    const occ = item.occurrence;
    if (occ?.reminderDismissed) return false;
    if (occ?.snoozedUntil && occ.snoozedUntil > today) return false;
    return daysBetween(today, item.date) <= reminderWindow(item, defaultDays);
  });
  const total = sumCents(items.map((i) => i.remainingCents));
  return { items, totalCents: total, text: summaryText(items) };
}

function summaryText(items: RecurringItem[]): string {
  if (items.length === 0) return '';
  const past = items.filter((i) => i.status === 'overdue').length;
  const confirm = items.filter((i) => i.autopay && i.status !== 'overdue').length;
  const parts = [`${items.length} ${items.length === 1 ? 'bill' : 'bills'} coming up`];
  if (past) parts.push(`${past} past the due date`);
  if (confirm) parts.push(`${confirm} on autopay to confirm`);
  return `${parts.join(', ')}.`;
}
