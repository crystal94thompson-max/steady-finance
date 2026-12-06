import type { AppSettings, ChecklistItem } from '../db/settings';
import type { ISODate } from '../lib/dates';
import { monthKeyOf, weekStart } from './period';

export type RoutineKind = 'daily' | 'weekly' | 'monthly';

export const ROUTINE_LABELS: Record<RoutineKind, { title: string; when: string }> = {
  daily: { title: 'Daily reset', when: 'A few minutes each day' },
  weekly: { title: 'Weekly reset', when: 'Once a week' },
  monthly: { title: 'Monthly reset', when: 'Once a month' },
};

export function periodFor(kind: RoutineKind, today: ISODate, weekStartsOn: 0 | 1): string {
  if (kind === 'daily') return today;
  if (kind === 'weekly') return weekStart(today, weekStartsOn);
  return monthKeyOf(today);
}

/** Items and the ones completed in the current period. Old progress is ignored, so routines reset on their own. */
export function routineState(settings: AppSettings, kind: RoutineKind, today: ISODate): { items: ChecklistItem[]; done: string[]; period: string } {
  const period = periodFor(kind, today, settings.weekStartsOn);
  if (kind === 'daily') {
    return { items: settings.checkin.items, done: settings.checkin.progress.date === period ? settings.checkin.progress.done : [], period };
  }
  const routine = settings.routines[kind];
  return { items: routine.items, done: routine.progress.period === period ? routine.progress.done : [], period };
}

/** Settings patch that marks one item done / not done for the current period. */
export function toggleRoutineItem(settings: AppSettings, kind: RoutineKind, today: ISODate, itemId: string, checked: boolean) {
  const { done, period } = routineState(settings, kind, today);
  const next = checked ? [...new Set([...done, itemId])] : done.filter((d) => d !== itemId);
  if (kind === 'daily') return { checkin: { progress: { date: period, done: next } } };
  return { routines: { [kind]: { progress: { period, done: next } } } };
}
