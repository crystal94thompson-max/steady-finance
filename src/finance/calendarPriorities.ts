import type { AppSettings } from '../db/settings';
import { addDays, type ISODate } from '../lib/dates';
import { generateEvents } from './calendar';
import { dueReminders, isQuietTime, localTime, reminderDigest } from './calendarReminders';
import type { FinanceData } from './data';
import type { PriorityTask } from './priorities';

/**
 * Calendar items for the Dashboard: routines and custom events whose reminder day has come. Bills,
 * paydays, subscriptions, debts, savings and tasks already have their own Dashboard reminders, so
 * they are left out here and nothing shows twice.
 */
export function calendarPriorityTasks(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask[] {
  const prefs = settings.calendar.reminders;
  if (!prefs.enabled || (data.financialRoutines.length === 0 && data.calendarEvents.length === 0)) return [];
  const events = generateEvents(data, addDays(today, -60), addDays(today, 60), today, { offsets: prefs.offsets }).filter((e) => e.type === 'routine' || e.type === 'custom');
  return dueReminders(events, prefs, today).slice(0, Math.max(1, prefs.maxPerDay)).map((r) => {
    const e = r.event;
    const progress = e.routine ? ` ${e.routine.done.length} of ${e.routine.steps.length} steps done.` : '';
    return {
      id: `cal-${e.key}`, title: e.title, date: e.date, href: '/calendar',
      detail: `${e.type === 'routine' ? 'Routine' : 'Calendar event'}: ${r.when.toLowerCase()}.${progress}`,
      tier: e.overdue ? 3 : e.date === today ? 4 : 6,
    };
  });
}

/**
 * The text of the day's calendar notification, or null when there is nothing to send, it is quiet
 * hours, one was already shown today, or notifications are off. Only used while Steady is open:
 * there is no background delivery.
 */
export function calendarNotification(data: FinanceData, settings: AppSettings, today: ISODate, now: Date = new Date()): string | null {
  const prefs = settings.calendar.reminders;
  if (!prefs.enabled || !prefs.notify || !settings.reminders.enabled || !settings.reminders.browserNotifications) return null;
  if (prefs.lastNotified === today) return null;
  if (isQuietTime(localTime(now), prefs.quietStart, prefs.quietEnd)) return null;
  const events = generateEvents(data, addDays(today, -60), addDays(today, 60), today, { offsets: prefs.offsets });
  const reminders = dueReminders(events, prefs, today, now.toISOString());
  if (reminders.length === 0) return null;
  const digest = reminderDigest(reminders, prefs, today);
  const names = digest.shown.map((r) => `${r.event.title} (${r.when.toLowerCase()})`).join('; ');
  const more = digest.waiting.length ? ` and ${digest.waiting.length} more` : '';
  return `${digest.summary ? `${digest.summary} ` : ''}${names}${more}. Open the calendar to see them.`;
}
