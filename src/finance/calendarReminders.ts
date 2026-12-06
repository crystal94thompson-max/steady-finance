import type { CalendarReminderPrefs } from '../db/settings';
import { addDays, daysBetween, type ISODate } from '../lib/dates';
import type { FinancialEvent } from './calendar';

/**
 * Calendar reminders. They are worked out whenever Steady is open and shown in the app; a device
 * notification is only possible while Steady is open in a browser tab. Nothing is sent when the
 * app is closed: there is no background delivery.
 */

export const REMINDER_DAY_CHOICES = [0, 1, 3, 7] as const;

export function offsetLabel(days: number): string {
  return days === 0 ? 'On the day' : days === 1 ? '1 day before' : `${days} days before`;
}

export interface CalendarReminder {
  event: FinancialEvent;
  /** The reminder day that applies now. */
  offset: number;
  /** When the reminder started showing. */
  fromDate: ISODate;
  /** "Due today", "Due in 3 days", "Overdue by 2 days". */
  when: string;
}

const DATE_TYPES: ReadonlySet<FinancialEvent['type']> = new Set(['trial', 'cancel_deadline', 'promo', 'sinking', 'goal', 'custom']);

const WHEN = (date: ISODate, today: ISODate) => {
  const days = daysBetween(today, date);
  return days < 0 ? `Overdue by ${-days} ${days === -1 ? 'day' : 'days'}` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
};

/** "HH:MM" to minutes after midnight. */
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : NaN;
};

/** Inside quiet hours (which may run past midnight, like 21:00 to 08:00)? */
export function isQuietTime(time: string, start: string, end: string): boolean {
  if (!start || !end) return false;
  const t = minutes(time);
  const s = minutes(start);
  const e = minutes(end);
  if ([t, s, e].some(Number.isNaN) || s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

/**
 * Reminders that apply on `today`, at `nowIso`: each open event whose reminder day has come (the
 * latest one that applies), plus anything overdue that still needs doing. Snoozed, dismissed and
 * turned-off reminders are left out. Sorted with the soonest first.
 */
export function dueReminders(events: FinancialEvent[], prefs: Pick<CalendarReminderPrefs, 'enabled'>, today: ISODate, nowIso: string = new Date().toISOString()): CalendarReminder[] {
  if (!prefs.enabled) return [];
  const out: CalendarReminder[] = [];
  for (const e of events) {
    if (e.completed || e.estimate || e.remindersOff) continue;
    // Information-only events get reminders only when they are dates worth acting on.
    if (e.paymentStatus === 'none' && !e.isTask && !DATE_TYPES.has(e.type)) continue;
    if (e.snoozedUntil && e.snoozedUntil > nowIso) continue;
    const days = daysBetween(today, e.date);
    let offset: number | null = null;
    if (days < 0) {
      // Overdue: payments and tasks still need doing; dates that have passed do not.
      if (!e.overdue) continue;
      offset = 0;
    } else {
      const applying = e.reminderOffsets.filter((o) => o >= days);
      if (applying.length === 0) continue;
      // The most recent reminder day that has come (e.g. 1 day before, once 3 days before has passed).
      offset = Math.min(...applying);
    }
    const fromDate = days < 0 ? e.date : addDays(e.date, -offset);
    if (e.dismissedAt && e.dismissedAt.slice(0, 10) >= fromDate) continue;
    out.push({ event: e, offset, fromDate, when: WHEN(e.date, today) });
  }
  return out.sort((a, b) => a.event.date.localeCompare(b.event.date) || a.event.title.localeCompare(b.event.title));
}

export interface ReminderDigest {
  /** Shown now, up to the daily limit. */
  shown: CalendarReminder[];
  /** Waiting because of the daily limit (still listed, just not pushed). */
  waiting: CalendarReminder[];
  /** One line for a summary, when summaries are on (and it is the summary day, for weekly). */
  summary: string | null;
}

/** Applies the daily limit and builds the daily or weekly summary line. */
export function reminderDigest(reminders: CalendarReminder[], prefs: Pick<CalendarReminderPrefs, 'summary' | 'summaryWeekday' | 'maxPerDay'>, today: ISODate): ReminderDigest {
  const limit = Math.max(1, prefs.maxPerDay || 1);
  const shown = reminders.slice(0, limit);
  const waiting = reminders.slice(limit);
  let summary: string | null = null;
  const weekday = new Date(`${today}T12:00:00`).getDay();
  if (reminders.length && (prefs.summary === 'daily' || (prefs.summary === 'weekly' && weekday === prefs.summaryWeekday))) {
    const overdue = reminders.filter((r) => r.event.date < today).length;
    const todayCount = reminders.filter((r) => r.event.date === today).length;
    const later = reminders.length - overdue - todayCount;
    const parts = [overdue ? `${overdue} overdue` : '', todayCount ? `${todayCount} today` : '', later ? `${later} coming up` : ''].filter(Boolean);
    summary = `${prefs.summary === 'weekly' ? 'This week' : 'Today'}: ${parts.join(', ')}.`;
  }
  return { shown, waiting, summary };
}

/** "HH:MM" for a Date, in local time. */
export const localTime = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** An ISO date-time `hours` from now (for snoozing). */
export const snoozeUntil = (hours: number, now: Date = new Date()) => new Date(now.getTime() + hours * 3_600_000).toISOString();

/** Tomorrow at 9:00 local time, as an ISO date-time. */
export function tomorrowMorning(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0);
  return d.toISOString();
}
