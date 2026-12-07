import type { HabitEntry, HabitId } from '../../db/types';
import { addDays, addMonths, type ISODate } from '../../lib/dates';
import { active, type FinanceData } from '../data';
import { weekStart } from '../period';

export type HabitCadence = 'week' | 'month';

export interface HabitDef {
  id: HabitId;
  label: string;
  cadence: HabitCadence;
  /** What counts, in plain words. */
  counts: string;
}

export const HABITS: HabitDef[] = [
  { id: 'logging', label: 'Log transactions', cadence: 'week', counts: 'A week counts when you add or review at least one transaction.' },
  { id: 'weekly_review', label: 'Weekly money check-in', cadence: 'week', counts: 'A week counts when you finish a weekly routine on the Calendar, or mark it done here.' },
  { id: 'payday_planning', label: 'Plan each payday', cadence: 'month', counts: 'A month counts when you assign money from a paycheck.' },
  { id: 'budget_prep', label: 'Prepare the monthly budget', cadence: 'month', counts: 'A month counts when you finish a monthly review, or mark it done here.' },
  { id: 'savings', label: 'Add to savings', cadence: 'month', counts: 'A month counts when you add money to a savings goal.' },
  { id: 'debt_recording', label: 'Record debt payments', cadence: 'month', counts: 'A month counts when you record a debt payment or balance.' },
  { id: 'subscription_review', label: 'Review subscriptions', cadence: 'month', counts: 'A month counts when you review at least one subscription.' },
];

export const habitDef = (id: HabitId) => HABITS.find((h) => h.id === id)!;

/** The key of the week ("YYYY-MM-DD" of its first day) or month ("YYYY-MM") that holds a date. */
export function habitPeriodKey(cadence: HabitCadence, date: ISODate, weekStartsOn: 0 | 1): string {
  return cadence === 'week' ? weekStart(date, weekStartsOn) : date.slice(0, 7);
}

function periodRange(cadence: HabitCadence, key: string): { from: ISODate; to: ISODate } {
  if (cadence === 'week') return { from: key, to: addDays(key, 6) };
  return { from: `${key}-01`, to: addDays(addMonths(`${key}-01`, 1), -1) };
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

/** Dates on which the records show the habit was done (not counting demo records). */
function recordDates(data: FinanceData, habit: HabitId): ISODate[] {
  const real = <T extends { isDemo: 0 | 1; archived: number }>(rows: T[]) => active(rows).filter((r) => !r.isDemo);
  switch (habit) {
    case 'logging': return real(data.transactions).map((t) => day(t.createdAt));
    case 'weekly_review': {
      const weekly = new Set(data.financialRoutines.filter((r) => r.kind === 'weekly').map((r) => r.id));
      return real(data.routineRuns).filter((r) => weekly.has(r.routineId) && r.completedAt && !r.skipped).map((r) => day(r.completedAt));
    }
    case 'payday_planning': return real(data.paycheckAllocations).map((a) => day(a.createdAt));
    case 'budget_prep': return real(data.monthlyReviews).filter((r) => r.completedAt).map((r) => day(r.completedAt));
    case 'savings': return real(data.goalContributions).filter((e) => (e.kind ?? 'regular') !== 'reallocation_in' && (e.kind ?? 'regular') !== 'reallocation_out' && !['withdrawal', 'expense'].includes(e.kind ?? 'regular')).map((e) => e.date);
    case 'debt_recording': return [...real(data.debtPayments).map((p) => p.date), ...real(data.debtBalances).map((b) => day(b.createdAt))];
    case 'subscription_review': return real(data.subscriptionReviews).map((r) => day(r.createdAt));
  }
}

export interface HabitPeriod { key: string; from: ISODate; to: ISODate; done: boolean; byHand: boolean; current: boolean }

export interface HabitView {
  def: HabitDef;
  periods: HabitPeriod[];
  /** Done in the periods shown. */
  doneCount: number;
  /** Every period ever done: an accomplishment is never taken away by a missed period. */
  totalDone: number;
  doneThisPeriod: boolean;
  /** Can be marked by hand for this period (not already shown by your records). */
  canMark: boolean;
  entryThisPeriod: HabitEntry | null;
}

/**
 * Consistency over the last `count` weeks or months. Missing a period never resets the total:
 * it only shows as a period not done.
 */
export function habitView(data: FinanceData, habit: HabitId, today: ISODate, weekStartsOn: 0 | 1, count?: number): HabitView {
  const def = habitDef(habit);
  const n = count ?? (def.cadence === 'week' ? 12 : 6);
  const keyOf = (d: ISODate) => habitPeriodKey(def.cadence, d, weekStartsOn);
  const fromRecords = new Set(recordDates(data, habit).filter((d) => d && d <= today).map(keyOf));
  const entries = active(data.habitEntries).filter((e) => e.habit === habit);
  const byHand = new Map(entries.map((e) => [e.periodKey, e]));
  const nowKey = keyOf(today);
  const periods: HabitPeriod[] = [];
  let key = nowKey;
  for (let i = 0; i < n; i++) {
    const r = periodRange(def.cadence, key);
    const auto = fromRecords.has(key);
    periods.unshift({ key, ...r, done: auto || byHand.has(key), byHand: !auto && byHand.has(key), current: key === nowKey });
    key = def.cadence === 'week' ? addDays(key, -7) : addMonths(`${key}-01`, -1).slice(0, 7);
  }
  const allDone = new Set([...fromRecords, ...byHand.keys()]);
  return {
    def, periods,
    doneCount: periods.filter((p) => p.done).length,
    totalDone: [...allDone].filter((k) => k <= nowKey).length,
    doneThisPeriod: allDone.has(nowKey),
    canMark: !fromRecords.has(nowKey),
    entryThisPeriod: byHand.get(nowKey) ?? null,
  };
}

export function habitViews(data: FinanceData, enabled: HabitId[], today: ISODate, weekStartsOn: 0 | 1): HabitView[] {
  return HABITS.filter((h) => enabled.includes(h.id)).map((h) => habitView(data, h.id, today, weekStartsOn));
}
