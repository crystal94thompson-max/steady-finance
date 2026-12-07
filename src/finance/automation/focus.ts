import type { FocusSession } from '../../db/settings';
import type { FinancialRoutine } from '../../db/types';
import type { SmartPriority } from './priorityEngine';

/**
 * Focus mode works through one task at a time: today's priorities, or the steps of one routine.
 * Progress is saved after every task, so you can leave and pick up where you were.
 */

export interface FocusTask {
  key: string;
  title: string;
  detail: string;
  why: string;
  minutes: number;
  priority?: SmartPriority;
  routineStep?: { routineId: string; scheduledDate: string; stepId: string };
}

export function priorityTasks(list: SmartPriority[]): FocusTask[] {
  return list.map((p) => ({ key: p.id, title: p.title, detail: p.detail, why: p.why, minutes: p.minutes, priority: p }));
}

export function routineTasks(routine: FinancialRoutine, scheduledDate: string): FocusTask[] {
  const per = routine.durationMinutes && routine.steps.length ? Math.max(1, Math.round(routine.durationMinutes / routine.steps.length)) : 3;
  return routine.steps.map((s, i) => ({
    key: `${routine.id}:${s.id}`, title: s.label, detail: `Step ${i + 1} of ${routine.steps.length} in ${routine.name}.`, why: 'Part of a routine you set up.', minutes: per,
    routineStep: { routineId: routine.id, scheduledDate, stepId: s.id },
  }));
}

export interface FocusState {
  current: FocusTask | null;
  /** Tasks finished or skipped in this session. */
  handled: number;
  total: number;
  remainingMinutes: number;
  /** Saved for later and shown again at the end. */
  later: FocusTask[];
  finished: boolean;
}

/**
 * The current task: the first one not yet done, skipped or saved for later, then (if chosen) the
 * saved-for-later ones. New tasks that appeared since the session started are added at the end.
 */
export function focusState(tasks: FocusTask[], session: Pick<FocusSession, 'keys' | 'done' | 'skipped' | 'later'>, laterAtEnd: boolean): FocusState {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const order = [...session.keys.filter((k) => byKey.has(k) || session.done.includes(k)), ...tasks.map((t) => t.key).filter((k) => !session.keys.includes(k))];
  const handledSet = new Set([...session.done, ...session.skipped]);
  const open = order.filter((k) => byKey.has(k) && !handledSet.has(k) && !session.later.includes(k)).map((k) => byKey.get(k)!);
  const later = session.later.filter((k) => byKey.has(k) && !handledSet.has(k)).map((k) => byKey.get(k)!);
  const queue = laterAtEnd ? [...open, ...later] : open;
  const total = new Set([...order.filter((k) => byKey.has(k) || handledSet.has(k))]).size;
  const handled = order.filter((k) => handledSet.has(k)).length;
  return {
    current: queue[0] ?? null, handled, total, later,
    remainingMinutes: queue.reduce((s, t) => s + t.minutes, 0), finished: queue.length === 0,
  };
}
