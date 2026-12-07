import { logActivity } from '../db/activity';
import { db } from '../db/database';
import type { CalendarEventState, ChecklistLog, CustomCalendarEvent, FinancialRoutine, FinancialRoutineKind, RoutineRun, RoutineStep } from '../db/types';
import { buildRecord } from '../db/repository';
import { addDays, daysBetween, isValidISODate, type ISODate } from '../lib/dates';
import { createId } from '../lib/ids';
import type { Cents } from '../lib/money';
import type { CustomUnit, Frequency } from '../lib/recurrence';
import { actionTables, change, completeReminder, DuplicateError, insert, type UndoInfo } from './actions';
import { EVENT_TYPE_LABELS, generateEvents, type FinancialEvent } from './calendar';
import { ROUTINE_TEMPLATES } from './calendarRoutines';
import { loadFinanceData } from './data';

type Created = UndoInfo['created'];
type Previous = UndoInfo['previous'];

function tx<T>(fn: (created: Created, previous: Previous) => Promise<T>): Promise<T> {
  return db.transaction('rw', actionTables(), async () => fn([], []));
}

// ---------------------------------------------------------------- custom events

export interface CustomEventInput {
  title: string;
  date: ISODate;
  frequency?: Frequency;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  endDate?: ISODate | null;
  direction?: 'in' | 'out' | 'none';
  amountCents?: Cents | null;
  accountId?: string | null;
  categoryId?: string | null;
  color?: string | null;
  reminderOffsets?: number[] | null;
  inForecast?: boolean;
  isTask?: boolean;
  notes?: string;
}

export function validateCustomEvent(input: CustomEventInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.title?.trim()) errors.title = 'Give the event a name.';
  if (!isValidISODate(input.date)) errors.date = 'Choose a date.';
  const direction = input.direction ?? 'none';
  if (direction !== 'none' && (input.amountCents == null || !Number.isInteger(input.amountCents) || input.amountCents <= 0)) errors.amountCents = 'Enter an amount greater than zero, or choose “No money”.';
  if (input.frequency === 'custom' && (!input.customEvery || input.customEvery < 1)) errors.customEvery = 'Enter how often it repeats.';
  if (input.endDate && isValidISODate(input.date) && input.endDate < input.date) errors.endDate = 'The last date cannot be before the first date.';
  if (input.reminderOffsets?.some((d) => !Number.isInteger(d) || d < 0 || d > 60)) errors.reminderOffsets = 'Reminder days must be whole numbers from 0 to 60.';
  return errors;
}

const OBLIGATION_TYPES: ReadonlySet<FinancialEvent['type']> = new Set(['bill', 'subscription', 'debt', 'installment', 'payday']);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Custom events never stand in for a bill, subscription, debt payment or paycheck that is already
 * on the calendar: that would count the same money twice. Returns a reason when it looks like one.
 */
export async function findDuplicateObligation(input: CustomEventInput, ignoreId: string | null = null): Promise<string | null> {
  const data = await loadFinanceData();
  const title = norm(input.title);
  const sameCustom = data.calendarEvents.find((e) => !e.archived && e.id !== ignoreId && e.date === input.date && norm(e.title) === title);
  if (sameCustom) return `“${sameCustom.title}” is already on the calendar on this date.`;
  if ((input.direction ?? 'none') === 'none') return null;
  const nearby = generateEvents(data, addDays(input.date, -3), addDays(input.date, 3), input.date).filter((e) => OBLIGATION_TYPES.has(e.type));
  const match = nearby.find((e) => {
    const sameName = norm(e.title).includes(title) || title.includes(norm(e.title).replace(/ payday$| paycheck$/, ''));
    const sameAmount = input.amountCents != null && (e.expectedCents === input.amountCents || e.actualCents === input.amountCents);
    return sameName || (sameAmount && Math.abs(daysBetween(e.date, input.date)) <= 1);
  });
  if (!match) return null;
  const where = match.source?.href === '/bills' ? 'Bills' : match.source?.href === '/subscriptions' ? 'Subscriptions' : match.source?.href === '/debt' ? 'Debt Management' : 'the Paycheck Planner';
  return `“${match.title}” (${EVENT_TYPE_LABELS[match.type].toLowerCase()}) is already on the calendar from ${where}. Adding it here would count the same money twice.`;
}

export async function saveCustomEvent(input: CustomEventInput, existingId: string | null = null, options: { allowDuplicate?: boolean } = {}): Promise<{ event: CustomCalendarEvent; undo: UndoInfo }> {
  const errors = validateCustomEvent(input);
  if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
  if (!options.allowDuplicate) {
    const dup = await findDuplicateObligation(input, existingId);
    if (dup) throw new DuplicateError(dup, true);
  }
  const direction = input.direction ?? 'none';
  const values = {
    title: input.title.trim(), date: input.date, frequency: input.frequency ?? 'once', customEvery: input.frequency === 'custom' ? input.customEvery ?? 1 : null,
    customUnit: input.frequency === 'custom' ? input.customUnit ?? 'months' : null, endDate: (input.frequency ?? 'once') === 'once' ? null : input.endDate || null,
    direction, amountCents: direction === 'none' ? null : input.amountCents ?? null, accountId: input.accountId || null, categoryId: input.categoryId || null,
    color: input.color || null, reminderOffsets: input.reminderOffsets ?? null, inForecast: direction !== 'none' && Boolean(input.inForecast), isTask: Boolean(input.isTask), notes: input.notes ?? '',
  };
  return tx(async (created, previous) => {
    let event: CustomCalendarEvent;
    if (existingId) {
      const old = await db.calendarEvents.get(existingId);
      if (!old) throw new Error('That event no longer exists.');
      event = await change('calendarEvents', old, values, previous);
    } else {
      event = await insert<CustomCalendarEvent>('calendarEvents', values, created);
    }
    await logActivity({ action: existingId ? 'update' : 'create', table: 'calendarEvents', recordId: event.id, label: `${existingId ? 'Changed' : 'Added'} calendar event: ${event.title}` });
    return { event, undo: { label: existingId ? `Changed ${event.title}` : `Added ${event.title}`, created, previous } };
  });
}

export async function archiveCustomEvent(id: string): Promise<UndoInfo> {
  return tx(async (_created, previous) => {
    const ev = await db.calendarEvents.get(id);
    if (!ev) throw new Error('That event no longer exists.');
    await change('calendarEvents', ev, { archived: 1, archivedAt: new Date().toISOString() }, previous);
    await logActivity({ action: 'archive', table: 'calendarEvents', recordId: id, label: `Removed calendar event: ${ev.title}` });
    return { label: `Removed ${ev.title}`, created: [], previous };
  });
}

// ---------------------------------------------------------------- what you did with an event

type EventRef = Pick<FinancialEvent, 'key' | 'type' | 'date' | 'originalDate'>;

async function upsertState(ev: EventRef, patch: Partial<CalendarEventState>, created: Created, previous: Previous): Promise<CalendarEventState> {
  const existing = await db.calendarEventStates.where('eventKey').equals(ev.key).first();
  if (existing) return change('calendarEventStates', existing, { ...patch, archived: 0, archivedAt: null }, previous);
  return insert<CalendarEventState>('calendarEventStates', { eventKey: ev.key, eventType: ev.type, eventDate: ev.originalDate, ...patch }, created);
}

export async function setEventNote(ev: EventRef, note: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await upsertState(ev, { notes: note.trim() }, created, previous);
    return { label: 'Note saved', created, previous };
  });
}

/** Snoozes the reminder for one event. The event itself, and any due date, stays where it is. */
export async function snoozeEvent(ev: EventRef, untilIso: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await upsertState(ev, { snoozedUntil: untilIso }, created, previous);
    return { label: 'Reminder snoozed', created, previous };
  });
}

export async function dismissEventReminder(ev: EventRef, nowIso: string = new Date().toISOString()): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await upsertState(ev, { dismissedAt: nowIso }, created, previous);
    return { label: 'Reminder dismissed', created, previous };
  });
}

/** Reminder days for one event (null = back to the setting for its kind), or reminders off. */
export async function setEventReminders(ev: EventRef, offsets: number[] | null, off = false): Promise<UndoInfo> {
  if (offsets?.some((d) => !Number.isInteger(d) || d < 0 || d > 60)) throw new Error('Reminder days must be whole numbers from 0 to 60.');
  return tx(async (created, previous) => {
    await upsertState(ev, { reminderOffsets: offsets ? [...new Set(offsets)].sort((a, b) => b - a) : null, remindersOff: off, dismissedAt: null, snoozedUntil: null }, created, previous);
    return { label: off ? 'Reminders off for this event' : 'Reminder days saved', created, previous };
  });
}

/** Ticks off a task, a routine or a custom task. Payments are recorded with their own forms instead. */
export async function completeEvent(ev: FinancialEvent): Promise<UndoInfo> {
  if (ev.type === 'task' && ev.source) return completeReminder(ev.source.id);
  if (ev.type === 'routine' && ev.routine) {
    const r = ev.routine;
    return upsertRun(r.routineId, r.scheduledDate, (run) => ({ done: r.steps.map((s) => s.id), completedAt: new Date().toISOString(), skipped: false, dueDate: run?.dueDate ?? ev.date }), `Finished ${ev.title}`);
  }
  if (ev.type === 'custom' && ev.isTask) {
    return tx(async (created, previous) => {
      await upsertState(ev, { completedAt: new Date().toISOString() }, created, previous);
      return { label: `Done: ${ev.title}`, created, previous };
    });
  }
  throw new Error('This event is not something to tick off. Record the payment or contribution instead.');
}

export async function reopenEvent(ev: FinancialEvent): Promise<UndoInfo> {
  if (ev.type === 'routine' && ev.routine) {
    const r = ev.routine;
    return upsertRun(r.routineId, r.scheduledDate, () => ({ completedAt: null, skipped: false }), `Reopened ${ev.title}`);
  }
  if (ev.type === 'custom') {
    return tx(async (created, previous) => {
      await upsertState(ev, { completedAt: null }, created, previous);
      return { label: `Reopened ${ev.title}`, created, previous };
    });
  }
  throw new Error('This event cannot be reopened here.');
}

/**
 * Moves an unfinished task to another day, keeping its progress. Only tasks, routines and custom
 * tasks can move. A bill, subscription, debt payment or paycheck date is never changed from here:
 * snooze its reminder instead, or change the record itself.
 */
export async function postponeTask(ev: FinancialEvent, to: ISODate): Promise<UndoInfo> {
  if (!isValidISODate(to)) throw new Error('Choose a date.');
  if (ev.type === 'routine' && ev.routine) {
    return upsertRun(ev.routine.routineId, ev.routine.scheduledDate, () => ({ dueDate: to }), `Moved ${ev.title} to ${to}`);
  }
  if (ev.type === 'task' && ev.source) {
    return tx(async (_created, previous) => {
      const reminder = await db.reminders.get(ev.source!.id);
      if (!reminder) throw new Error('That task no longer exists.');
      await change('reminders', reminder, { dueDate: to }, previous);
      return { label: `Moved ${ev.title} to ${to}`, created: [], previous };
    });
  }
  if (ev.type === 'custom' && ev.isTask) {
    return tx(async (created, previous) => {
      await upsertState(ev, { postponedTo: to }, created, previous);
      return { label: `Moved ${ev.title} to ${to}`, created, previous };
    });
  }
  throw new Error('Due dates are not moved from the calendar. Snooze the reminder, or change the date on the record itself.');
}

// ---------------------------------------------------------------- routines

export interface RoutineInput {
  name: string;
  kind: FinancialRoutineKind;
  steps: Array<string | RoutineStep>;
  weekday?: number | null;
  monthDay?: number | null;
  incomeSourceId?: string | null;
  startDate: ISODate;
  frequency?: Frequency | null;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  reminderOffsets?: number[] | null;
  color?: string | null;
  notes?: string;
  preferredTime?: string | null;
  durationMinutes?: number | null;
  remindersOn?: boolean | null;
  templateId?: string | null;
}

const DAY_OF_MONTH_KINDS: FinancialRoutineKind[] = ['monthly', 'quarterly', 'annual'];

export function validateRoutine(input: RoutineInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.name?.trim()) errors.name = 'Give the routine a name.';
  if (!input.steps.some((s) => (typeof s === 'string' ? s : s.label).trim())) errors.steps = 'Add at least one step.';
  if (!isValidISODate(input.startDate)) errors.startDate = 'Choose a start date.';
  if (input.kind === 'weekly' && (input.weekday == null || input.weekday < 0 || input.weekday > 6)) errors.weekday = 'Choose a day of the week.';
  if (input.kind === 'monthly' && (!input.monthDay || input.monthDay < 1 || input.monthDay > 31)) errors.monthDay = 'Choose a day from 1 to 31.';
  if (input.monthDay != null && (input.monthDay < 1 || input.monthDay > 31)) errors.monthDay = 'Choose a day from 1 to 31.';
  if (input.preferredTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.preferredTime)) errors.preferredTime = 'Use a time like 09:30.';
  if (input.durationMinutes != null && (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 600)) errors.durationMinutes = 'Enter minutes from 1 to 600.';
  if (input.kind === 'custom' && !input.frequency) errors.frequency = 'Choose how often it repeats.';
  return errors;
}

function stepsFrom(list: Array<string | RoutineStep>, old: RoutineStep[] = []): RoutineStep[] {
  return list
    .map((s) => (typeof s === 'string' ? { id: old.find((o) => o.label === s.trim())?.id ?? createId(), label: s.trim() } : { id: s.id || createId(), label: s.label.trim() }))
    .filter((s) => s.label);
}

export async function saveRoutine(input: RoutineInput, existingId: string | null = null): Promise<{ routine: FinancialRoutine; undo: UndoInfo }> {
  const errors = validateRoutine(input);
  if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
  return tx(async (created, previous) => {
    const old = existingId ? await db.financialRoutines.get(existingId) : undefined;
    if (existingId && !old) throw new Error('That routine no longer exists.');
    const values = {
      name: input.name.trim(), kind: input.kind, steps: stepsFrom(input.steps, old?.steps), weekday: input.kind === 'weekly' ? input.weekday ?? 1 : null,
      monthDay: DAY_OF_MONTH_KINDS.includes(input.kind) ? input.monthDay ?? (input.kind === 'monthly' ? 1 : Number(input.startDate.slice(8, 10))) : null, incomeSourceId: input.kind === 'payday' ? input.incomeSourceId || null : null, startDate: input.startDate,
      frequency: input.kind === 'custom' ? input.frequency ?? 'monthly' : null, customEvery: input.kind === 'custom' && input.frequency === 'custom' ? input.customEvery ?? 1 : null,
      customUnit: input.kind === 'custom' && input.frequency === 'custom' ? input.customUnit ?? 'weeks' : null,
      reminderOffsets: input.reminderOffsets ?? null, color: input.color ?? null, notes: input.notes ?? '',
      preferredTime: input.preferredTime || null, durationMinutes: input.durationMinutes ?? null,
      remindersOn: input.remindersOn ?? old?.remindersOn ?? true, templateId: input.templateId ?? old?.templateId ?? null,
    };
    const routine = old
      ? await change('financialRoutines', old, values, previous)
      : await insert<FinancialRoutine>('financialRoutines', { ...values, status: 'active', pausedUntil: null, sortOrder: await db.financialRoutines.count() }, created);
    await logActivity({ action: old ? 'update' : 'create', table: 'financialRoutines', recordId: routine.id, label: `${old ? 'Changed' : 'Added'} routine: ${routine.name}` });
    return { routine, undo: { label: old ? `Changed ${routine.name}` : `Added ${routine.name}`, created, previous } };
  });
}

/** Adds one of the ready-made routines (it can be edited afterwards). */
export async function addRoutineTemplate(kind: Exclude<FinancialRoutineKind, 'custom'>, startDate: ISODate, options: { weekday?: number; monthDay?: number; incomeSourceId?: string | null } = {}) {
  const t = ROUTINE_TEMPLATES[kind];
  return saveRoutine({ name: t.name, kind, steps: t.steps, startDate, weekday: options.weekday ?? 1, monthDay: options.monthDay ?? 1, incomeSourceId: options.incomeSourceId ?? null });
}

/** Pause (optionally until a date), turn off, or turn back on. History is always kept. */
export async function setRoutineStatus(id: string, status: FinancialRoutine['status'], pausedUntil: ISODate | null = null): Promise<UndoInfo> {
  return tx(async (_created, previous) => {
    const r = await db.financialRoutines.get(id);
    if (!r) throw new Error('That routine no longer exists.');
    await change('financialRoutines', r, { status, pausedUntil: status === 'paused' ? pausedUntil : null }, previous);
    const word = status === 'active' ? 'is on again' : status === 'paused' ? (pausedUntil ? `is paused until ${pausedUntil}` : 'is paused') : 'is turned off';
    return { label: `${r.name} ${word}. Its history is kept.`, created: [], previous };
  });
}

export async function archiveRoutine(id: string): Promise<UndoInfo> {
  return tx(async (_created, previous) => {
    const r = await db.financialRoutines.get(id);
    if (!r) throw new Error('That routine no longer exists.');
    await change('financialRoutines', r, { archived: 1, archivedAt: new Date().toISOString() }, previous);
    return { label: `Removed ${r.name}`, created: [], previous };
  });
}

type LogEntry = { stepId: string; action: ChecklistLog['action'] };

async function upsertRun(routineId: string, scheduledDate: ISODate, patch: (run: RoutineRun | undefined) => Partial<RoutineRun>, label: string, log?: LogEntry): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const routine = await db.financialRoutines.get(routineId);
    if (!routine) throw new Error('That routine no longer exists.');
    const run = await db.routineRuns.where('[routineId+scheduledDate]').equals([routineId, scheduledDate]).first();
    const values = patch(run);
    if (run) await change('routineRuns', run, { ...values, archived: 0, archivedAt: null }, previous);
    else await insert<RoutineRun>('routineRuns', { routineId, scheduledDate, dueDate: scheduledDate, done: [], completedAt: null, skipped: false, ...values }, created);
    // The checklist history: every tick, untick and skip, kept even if the routine changes later.
    if (log) {
      const stepLabel = log.stepId === '*' ? routine.name : routine.steps.find((s) => s.id === log.stepId)?.label ?? 'Step';
      const entry = buildRecord<ChecklistLog>({ routineId, scheduledDate, stepId: log.stepId, stepLabel, action: log.action, at: new Date().toISOString() }, routine.isDemo);
      await db.checklistLogs.add(entry);
      created.push({ table: 'checklistLogs', id: entry.id });
    }
    return { label, created, previous };
  });
}

/** Ticks one step. When every step is ticked the run is finished. */
export async function toggleRoutineStep(routineId: string, scheduledDate: ISODate, stepId: string, done: boolean): Promise<UndoInfo> {
  const routine = await db.financialRoutines.get(routineId);
  return upsertRun(routineId, scheduledDate, (run) => {
    const list = run?.done ?? [];
    const next = done ? [...new Set([...list, stepId])] : list.filter((s) => s !== stepId);
    const all = Boolean(routine?.steps.length) && routine!.steps.every((s) => next.includes(s.id));
    return { done: next, completedAt: all ? run?.completedAt ?? new Date().toISOString() : null };
  }, done ? 'Step done' : 'Step not done', { stepId, action: done ? 'done' : 'undone' });
}

/** Moves one run to another day; ticks already made are kept. */
export async function rescheduleRoutineRun(routineId: string, scheduledDate: ISODate, dueDate: ISODate): Promise<UndoInfo> {
  if (!isValidISODate(dueDate)) throw new Error('Choose a date.');
  return upsertRun(routineId, scheduledDate, () => ({ dueDate }), `Moved to ${dueDate}`);
}

export async function skipRoutineRun(routineId: string, scheduledDate: ISODate, skipped = true): Promise<UndoInfo> {
  return upsertRun(routineId, scheduledDate, () => ({ skipped }), skipped ? 'Skipped this time' : 'Back on the list', skipped ? { stepId: '*', action: 'skipped' } : undefined);
}

