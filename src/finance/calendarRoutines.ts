import type { FinancialRoutine, FinancialRoutineKind, RoutineRun } from '../db/types';
import { addDays, daysInMonth, fromISODate, type ISODate } from '../lib/dates';
import { occurrencesBetween } from '../lib/recurrence';
import { active, type FinanceData } from './data';
import { paycheckViews } from './income';
import type { FinancialEvent } from './calendar';

/** Ready-made routines. Each is only a starting point: names, steps and timing can all be changed. */
export const ROUTINE_TEMPLATES: Record<Exclude<FinancialRoutineKind, 'custom'>, { name: string; steps: string[] }> = {
  daily: { name: 'Daily money check', steps: ['Review upcoming obligations', 'Log outstanding transactions'] },
  weekly: { name: 'Weekly money review', steps: ['Review category spending', 'Reconcile account balances', 'Prepare for upcoming bills'] },
  payday: { name: 'Payday routine', steps: ['Confirm income received', 'Complete paycheck allocations', 'Review funding priorities'] },
  monthly: {
    name: 'Monthly money review',
    steps: ['Review subscriptions', 'Reconcile monthly spending', 'Update debt balances', 'Review savings goals', 'Prepare the next month’s budget'],
  },
  quarterly: { name: 'Quarterly check-in', steps: ['Look over the last three months in Reports', 'Review insurance and yearly bills coming up', 'Check progress on goals and debts'] },
  annual: { name: 'Yearly money check', steps: ['Download a backup file', 'Review every subscription', 'Gather tax documents', 'Set goals for the year ahead'] },
};

export const ROUTINE_KIND_LABELS: Record<FinancialRoutineKind, string> = {
  daily: 'Every day', weekly: 'Every week', payday: 'On payday', monthly: 'Every month', quarterly: 'Every three months', annual: 'Every year', custom: 'Your own schedule',
};

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Plain-language timing, e.g. "Every week on Monday". */
export function routineWhen(r: Pick<FinancialRoutine, 'kind' | 'weekday' | 'monthDay' | 'incomeSourceId'>, incomeName?: string | null): string {
  if (r.kind === 'weekly') return `Every week on ${WEEKDAY_NAMES[r.weekday ?? 1]}`;
  if (r.kind === 'monthly') return (r.monthDay ?? 1) >= 29 ? `Every month on day ${r.monthDay} (or the last day)` : `Every month on day ${r.monthDay ?? 1}`;
  if (r.kind === 'payday') return incomeName ? `On each ${incomeName} payday` : 'On every payday';
  if (r.kind === 'quarterly') return `Every three months on day ${r.monthDay ?? 1}`;
  if (r.kind === 'annual') return 'Every year';
  return ROUTINE_KIND_LABELS[r.kind];
}

/** Every date the schedule gives between two dates (ignoring pauses). Month-end days fall on the last day of shorter months. */
export function scheduleDates(r: FinancialRoutine, data: FinanceData, from: ISODate, to: ISODate): ISODate[] {
  const start = from > r.startDate ? from : r.startDate;
  if (start > to) return [];
  const out: ISODate[] = [];
  switch (r.kind) {
    case 'daily':
      for (let d = start; d <= to && out.length < 800; d = addDays(d, 1)) out.push(d);
      break;
    case 'weekly': {
      const target = r.weekday ?? fromISODate(r.startDate).getDay();
      let d = start;
      while (fromISODate(d).getDay() !== target) d = addDays(d, 1);
      for (; d <= to; d = addDays(d, 7)) out.push(d);
      break;
    }
    case 'monthly':
    case 'quarterly':
    case 'annual': {
      const want = Math.max(1, Math.min(31, r.monthDay ?? (r.kind === 'monthly' ? 1 : Number(r.startDate.slice(8, 10)))));
      // Quarterly and yearly runs count from the start month.
      const step = r.kind === 'monthly' ? 1 : r.kind === 'quarterly' ? 3 : 12;
      const anchor = fromISODate(`${r.startDate.slice(0, 7)}-01`);
      const startMonth = fromISODate(`${start.slice(0, 7)}-01`);
      const gap = (startMonth.getFullYear() - anchor.getFullYear()) * 12 + startMonth.getMonth() - anchor.getMonth();
      const skip = Math.max(0, Math.ceil(gap / step) - 1) * step;
      const first = new Date(anchor.getFullYear(), anchor.getMonth() + skip, 1);
      for (let i = 0; i < 400; i += step) {
        const m = new Date(first.getFullYear(), first.getMonth() + i, 1);
        const day = Math.min(want, daysInMonth(m.getFullYear(), m.getMonth()));
        const date = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (date > to) break;
        if (date >= start) out.push(date);
      }
      break;
    }
    case 'payday': {
      const dates = paycheckViews(data, start, to).filter((p) => !r.incomeSourceId || p.source?.id === r.incomeSourceId).map((p) => p.expectedDate);
      out.push(...[...new Set(dates)].sort());
      break;
    }
    case 'custom':
      out.push(...occurrencesBetween(r.startDate, { frequency: r.frequency ?? 'monthly', customEvery: r.customEvery ?? null, customUnit: r.customUnit ?? null }, start, to, 800));
      break;
  }
  return out;
}

/** Paused routines have no new dates until they pick up again; turned-off routines have none. Past runs are always kept. */
export function isPausedOn(r: FinancialRoutine, date: ISODate, today: ISODate): boolean {
  if (r.status === 'disabled') return true;
  if (r.status !== 'paused') return false;
  return date >= today && (!r.pausedUntil || date < r.pausedUntil);
}

export interface RoutineOccurrence {
  routine: FinancialRoutine;
  scheduledDate: ISODate;
  dueDate: ISODate;
  run: RoutineRun | null;
  done: string[];
  complete: boolean;
  skipped: boolean;
}

/**
 * Times each routine is due in a range. Earlier dates show only if you started or finished them,
 * plus the latest missed one (so it can still be done). A moved run shows on its new date, ticks kept.
 */
export function routineOccurrences(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): RoutineOccurrence[] {
  const runs = data.routineRuns.filter((x) => !x.archived);
  const out: RoutineOccurrence[] = [];
  for (const r of active(data.financialRoutines)) {
    const own = runs.filter((x) => x.routineId === r.id);
    const byDate = new Map(own.map((x) => [x.scheduledDate, x]));
    const lookback = addDays(from < today ? from : today, -62);
    const scheduled = r.status === 'disabled' ? [] : scheduleDates(r, data, lookback, to).filter((d) => !isPausedOn(r, d, today) || byDate.has(d));
    const pastOpen = scheduled.filter((d) => d < today && !byDate.has(d));
    const latestMissed = pastOpen.length ? pastOpen[pastOpen.length - 1] : null;
    const dates = new Set([...scheduled.filter((d) => d >= today || byDate.has(d) || d === latestMissed), ...own.map((x) => x.scheduledDate)]);
    for (const date of [...dates].sort()) {
      const run = byDate.get(date) ?? null;
      // A missed one is replaced by a newer date that has already come round.
      if (!run && date < today && date !== latestMissed) continue;
      if (!run && date === latestMissed && scheduled.some((d) => d > date && d <= today)) continue;
      const done = run?.done ?? [];
      const complete = Boolean(run?.completedAt) || (r.steps.length > 0 && r.steps.every((s) => done.includes(s.id)));
      const due = run?.dueDate ?? date;
      if (due < from || due > to) continue;
      out.push({ routine: r, scheduledDate: date, dueDate: due, run, done, complete, skipped: Boolean(run?.skipped) });
    }
  }
  return out;
}

export type RoutineDraft = Pick<FinancialEvent, 'key' | 'type' | 'title' | 'date' | 'paymentStatus' | 'completed' | 'overdue' | 'isTask' | 'source' | 'notes' | 'routine' | 'detail'>
  & { originalDate: ISODate; ownOffsets: number[] | null };

export function routineEvents(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): RoutineDraft[] {
  return routineOccurrences(data, from, to, today).map((o) => {
    const finished = o.complete || o.skipped;
    const overdue = !finished && o.dueDate < today;
    const doneCount = o.done.filter((id) => o.routine.steps.some((s) => s.id === id)).length;
    return {
      key: `routine-${o.routine.id}-${o.scheduledDate}`, type: 'routine', title: o.routine.name, date: o.dueDate, originalDate: o.scheduledDate,
      paymentStatus: o.skipped ? 'skipped' : o.complete ? 'done' : overdue ? 'overdue' : 'open', completed: finished, overdue, isTask: !finished,
      source: { table: 'financialRoutines', id: o.routine.id, href: '/calendar' }, notes: o.routine.notes ?? '', ownOffsets: o.routine.reminderOffsets ?? null,
      routine: { routineId: o.routine.id, scheduledDate: o.scheduledDate, steps: o.routine.steps, done: o.done, skipped: o.skipped },
      detail: o.routine.steps.length ? `${doneCount} of ${o.routine.steps.length} steps done${o.dueDate !== o.scheduledDate ? ' · moved' : ''}` : undefined,
    };
  });
}
