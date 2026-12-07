import type { CalendarTypeKey, NotificationPrefs } from '../../db/settings';
import type { AppNotification, NotificationCategory, NotificationKind, RecordRef, ScheduledReminder } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import { EVENT_TYPE_LABELS, type FinancialEvent } from '../calendar';
import { isQuietTime, localTime } from '../calendarReminders';
import { KIND_FOR_TYPE } from './definitions';

/**
 * Reminder planning. Each reminder is planned once, for a set time, with a key made from the event
 * and the number of days before it. A key is never planned or delivered twice, so the same
 * reminder can never arrive twice, even if Steady is open in two tabs or was closed for weeks.
 */

export interface ReminderPlan {
  dedupeKey: string;
  kind: NotificationKind;
  eventType: CalendarTypeKey;
  title: string;
  href: string | null;
  eventKey: string;
  eventDate: ISODate;
  offsetDays: number;
  fireAt: string;
  source: RecordRef | null;
  amountCents: number | null;
}

/** Information-only events still get reminders when they are dates worth acting on. */
const DATE_TYPES: ReadonlySet<CalendarTypeKey> = new Set(['trial', 'cancel_deadline', 'promo', 'sinking', 'goal', 'custom']);

export const reminderKey = (eventKey: string, offset: number | string) => `rem|${eventKey}|${offset}`;

/** The event key inside a reminder key. */
export function eventKeyOf(dedupeKey: string): string | null {
  const parts = dedupeKey.split('|');
  return parts[0] === 'rem' && parts.length >= 3 ? parts[1] : null;
}

/** A local date and "HH:MM" as an instant. Uses the device's time zone, so a reminder for 9:00 shows at 9:00 wherever you are. */
export function localInstant(date: ISODate, time: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (/^\d{2}:\d{2}$/.test(time) ? time : '09:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
}

export interface PlanInput {
  events: FinancialEvent[];
  types: CalendarTypeKey[];
  prefs: Pick<NotificationPrefs, 'reminderTime' | 'repeatOverdue'>;
  /** Preferred time per routine id. */
  routineTimes?: Map<string, string>;
  /** Routines whose reminders are turned off. */
  routinesOff?: Set<string>;
  today: ISODate;
}

/**
 * Reminders for the given kinds of events. For each open event: one reminder for each reminder day
 * still to come, plus the latest one that has already come (earlier ones it replaces are not
 * planned). An overdue payment or task gets one reminder, and one a day only if you chose that.
 */
export function planReminders(input: PlanInput): ReminderPlan[] {
  const { events, prefs, today } = input;
  const types = new Set(input.types);
  const out: ReminderPlan[] = [];
  for (const e of events) {
    const type = e.type as CalendarTypeKey;
    if (!types.has(type)) continue;
    if (e.completed || e.estimate || e.remindersOff || e.reminderOffsets.length === 0) continue;
    if (e.paymentStatus === 'none' && !e.isTask && !DATE_TYPES.has(type)) continue;
    if (e.routine && input.routinesOff?.has(e.routine.routineId)) continue;
    const time = (e.routine && input.routineTimes?.get(e.routine.routineId)) || prefs.reminderTime;
    const days = daysBetween(today, e.date);
    const base = {
      kind: KIND_FOR_TYPE[type], eventType: type, title: e.title, href: e.source?.href ?? null, eventKey: e.key, eventDate: e.date,
      source: e.source ? { table: e.source.table, id: e.source.id } : null, amountCents: e.expectedCents ?? null,
    };
    const after = (iso: string) => (e.snoozedUntil && e.snoozedUntil > iso ? e.snoozedUntil : iso);
    const dismissedOn = e.dismissedAt ? e.dismissedAt.slice(0, 10) : null;
    if (days < 0) {
      // Past its date: only payments and tasks that still need doing.
      if (!e.overdue) continue;
      if (!dismissedOn || dismissedOn < e.date) out.push({ ...base, dedupeKey: reminderKey(e.key, 0), offsetDays: 0, fireAt: after(localInstant(e.date, time)) });
      if (prefs.repeatOverdue && (!dismissedOn || dismissedOn < today)) out.push({ ...base, dedupeKey: reminderKey(e.key, `od-${today}`), offsetDays: -daysBetween(e.date, today), fireAt: after(localInstant(today, time)) });
      continue;
    }
    const offsets = [...new Set(e.reminderOffsets)].filter((o) => o >= 0).sort((a, b) => a - b);
    const come = offsets.filter((o) => o >= days);
    const latestCome = come.length ? Math.min(...come) : null;
    for (const o of offsets) {
      if (o > days && o !== latestCome) continue; // an earlier reminder day already replaced by a later one
      const fireDate = addDays(e.date, -o);
      if (dismissedOn && dismissedOn >= fireDate) continue;
      out.push({ ...base, dedupeKey: reminderKey(e.key, o), offsetDays: o, fireAt: after(localInstant(fireDate, time)) });
    }
  }
  return out;
}

/** "Due today", "Due in 3 days", "3 days overdue" — worked out when the message is made. */
export function whenText(eventDate: ISODate, today: ISODate, type: CalendarTypeKey): string {
  const days = daysBetween(today, eventDate);
  const word = type === 'payday' ? 'Expected' : type === 'trial' ? 'Ends' : type === 'cancel_deadline' ? 'Last day' : type === 'routine' || type === 'task' || type === 'custom' ? 'Planned for' : 'Due';
  if (days < 0) return `${-days} ${days === -1 ? 'day' : 'days'} past its date`;
  if (days === 0) return `${word} today`;
  if (days === 1) return `${word} tomorrow`;
  return `${word} in ${days} days`;
}

const PAYMENT_TYPES: ReadonlySet<CalendarTypeKey> = new Set(['bill', 'debt', 'installment', 'task', 'routine', 'custom']);

/** Needs doing now (due or past due), coming up, or for information. */
export function categoryFor(type: CalendarTypeKey, eventDate: ISODate, today: ISODate): NotificationCategory {
  if (eventDate <= today && PAYMENT_TYPES.has(type)) return 'action';
  if (type === 'payday' && eventDate < today) return 'review';
  if (type === 'promo' || type === 'goal') return 'info';
  return 'upcoming';
}

/** The inbox message for a reminder that has come. The wording stays true as days pass: "due in N days" is shown live from the date. */
export function messageFor(r: Pick<ScheduledReminder, 'title' | 'eventDate' | 'href' | 'kind'> & { eventType: CalendarTypeKey; amountText?: string }, today: ISODate): Pick<AppNotification, 'title' | 'body' | 'category' | 'href'> {
  const label = EVENT_TYPE_LABELS[r.eventType];
  const note = r.eventType === 'payday'
    ? ' Confirm it once the money arrives; Steady never marks income as received.'
    : r.eventType === 'bill' || r.eventType === 'debt' || r.eventType === 'installment'
      ? ' This is a reminder only: nothing has been paid.'
      : r.eventType === 'subscription' || r.eventType === 'trial' || r.eventType === 'cancel_deadline'
        ? ' Steady cannot renew or cancel it for you.'
        : '';
  return {
    title: r.title,
    body: `${label}${r.amountText ? `, ${r.amountText}` : ''}, on ${r.eventDate}.${note}`,
    category: categoryFor(r.eventType, r.eventDate, today),
    href: r.href,
  };
}

/** A calendar type that stands for each kind (for wording). */
export const TYPE_FOR_KIND: Record<NotificationKind, CalendarTypeKey> = {
  bill: 'bill', payday: 'payday', subscription: 'subscription', trial: 'trial', debt: 'debt', savings: 'savings', routine: 'routine', custom: 'custom',
  allocation: 'custom', budget: 'custom', shortfall: 'custom', reconcile: 'custom', categorize: 'custom', system: 'custom',
};

/** The live "when" line for a message about a date, or null. */
export function notificationWhen(n: Pick<AppNotification, 'eventDate' | 'kind'>, today: ISODate): string | null {
  if (!n.eventDate || !['bill', 'payday', 'subscription', 'trial', 'debt', 'savings', 'routine', 'custom'].includes(n.kind)) return null;
  return whenText(n.eventDate, today, TYPE_FOR_KIND[n.kind]);
}

/**
 * Of the reminders whose time has come, the one to deliver for each event (the most recent) and
 * the ones it replaces. Used after Steady was closed for a while, so you get one reminder per item
 * instead of a pile.
 */
export function dueToDeliver(pending: ScheduledReminder[], nowIso: string): { deliver: ScheduledReminder[]; replaced: ScheduledReminder[] } {
  const due = pending.filter((r) => r.status === 'pending' && r.fireAt <= nowIso);
  const byEvent = new Map<string, ScheduledReminder[]>();
  for (const r of due) byEvent.set(r.eventKey, [...(byEvent.get(r.eventKey) ?? []), r]);
  const deliver: ScheduledReminder[] = [];
  const replaced: ScheduledReminder[] = [];
  for (const list of byEvent.values()) {
    const sorted = [...list].sort((a, b) => b.fireAt.localeCompare(a.fireAt) || a.dedupeKey.localeCompare(b.dedupeKey));
    deliver.push(sorted[0]);
    replaced.push(...sorted.slice(1));
  }
  return { deliver, replaced };
}

// ---------------------------------------------------------------- device notifications

export interface DeviceNotice {
  title: string;
  body: string;
  tag: string;
  ids: string[];
}

export interface DevicePlanInput {
  notifications: AppNotification[];
  level: NotificationPrefs['level'];
  maxPerDay: number;
  quietStart: string;
  quietEnd: string;
  /** "off" | "daily" | "weekly" (the calendar summary setting). */
  summary: 'off' | 'daily' | 'weekly';
  summaryWeekday: number;
  /** Already shown today (counts toward the daily limit). */
  shownToday: number;
  lastSummaryDate: string;
  now: Date;
  today: ISODate;
}

/**
 * Device notifications to show now (only while Steady is open). Nothing in quiet hours; nothing
 * snoozed, dismissed or already shown; at most the daily limit; and one summary instead of separate
 * notices when a summary is chosen. Inbox messages are never lost: they wait in the inbox.
 */
export function devicePlan(input: DevicePlanInput): DeviceNotice[] {
  if (isQuietTime(localTime(input.now), input.quietStart, input.quietEnd)) return [];
  const nowIso = input.now.toISOString();
  const waiting = input.notifications.filter((n) => !n.archived && n.status === 'open' && !n.deliveredAt && (!n.snoozedUntil || n.snoozedUntil <= nowIso)
    && (input.level === 'all' ? n.category !== 'info' : n.category === 'action' || (input.level === 'summary' && n.category === 'upcoming')));
  if (waiting.length === 0) return [];
  const weekday = new Date(`${input.today}T12:00:00`).getDay();
  const summaryDay = input.summary === 'daily' || (input.summary === 'weekly' && weekday === input.summaryWeekday);
  if (input.level === 'summary' || (input.summary !== 'off' && summaryDay)) {
    if (input.lastSummaryDate === input.today) return [];
    const action = waiting.filter((n) => n.category === 'action').length;
    const upcoming = waiting.length - action;
    const parts = [action ? `${action} to do` : '', upcoming ? `${upcoming} coming up` : ''].filter(Boolean);
    return [{ title: 'Steady', body: `${input.summary === 'weekly' && input.level !== 'summary' ? 'This week' : 'Today'}: ${parts.join(', ')}. Open the inbox to see them.`, tag: `steady-summary-${input.today}`, ids: waiting.map((n) => n.id) }];
  }
  const room = Math.max(0, Math.max(1, input.maxPerDay) - input.shownToday);
  return waiting
    .sort((a, b) => (a.category === 'action' ? 0 : 1) - (b.category === 'action' ? 0 : 1) || (a.eventDate ?? '').localeCompare(b.eventDate ?? ''))
    .slice(0, room)
    .map((n) => {
      const when = notificationWhen(n, input.today);
      return { title: when ? `${n.title}: ${when.charAt(0).toLowerCase()}${when.slice(1)}` : n.title, body: n.body, tag: `steady-${n.dedupeKey}`, ids: [n.id] };
    });
}
