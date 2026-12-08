import type { AllocationGroup } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { allocationStates, GROUP_LABELS, type AllocationState } from './allocations';
import type { FinanceData } from './data';
import { paycheckViews, type PaycheckView } from './income';
import { hasMonthlyLimit, isCharging, monthlyLimitView, type MonthlyLimitView } from './subscriptions';

/**
 * What is still left from recent and upcoming paychecks: money not assigned yet, and money
 * assigned but not used yet (by purpose). Information only; nothing here moves money.
 */
export interface PaycheckRemaining {
  paycheck: PaycheckView;
  /** Not assigned to anything yet (negative: more assigned than the paycheck). */
  unassignedCents: Cents;
  /** Assigned and still held or planned, by group. */
  byGroup: Array<{ group: AllocationGroup; label: string; leftCents: Cents; assignedCents: Cents }>;
  leftCents: Cents;
}

export interface PaycheckRemainingSummary {
  paychecks: PaycheckRemaining[];
  limits: Array<{ name: string; id: string; view: MonthlyLimitView }>;
}

const open = (s: AllocationState) => s.reservedCents + s.plannedCents;

/** The latest paycheck that has come (or was due) and the next one, within about a month. */
export function paycheckRemaining(data: FinanceData, today: ISODate): PaycheckRemainingSummary {
  const views = paycheckViews(data, addDays(today, -31), addDays(today, 31));
  const past = views.filter((p) => p.expectedDate <= today).slice(-1);
  const next = views.filter((p) => p.expectedDate > today).slice(0, 1);
  const states = [...allocationStates(data, today).values()];
  const paychecks = [...past, ...next].map((p) => {
    const mine = states.filter((s) => p.record && s.allocation.paycheckId === p.record.id);
    const groups = new Map<AllocationGroup, { left: Cents; assigned: Cents }>();
    for (const s of mine) {
      const g = groups.get(s.allocation.group) ?? { left: 0, assigned: 0 };
      g.left += open(s);
      g.assigned += s.allocation.amountCents;
      groups.set(s.allocation.group, g);
    }
    const byGroup = [...groups.entries()].map(([group, g]) => ({ group, label: GROUP_LABELS[group], leftCents: g.left, assignedCents: g.assigned }));
    return { paycheck: p, unassignedCents: p.unallocatedCents, byGroup, leftCents: sumCents(byGroup.map((g) => g.leftCents)) };
  });
  const month = today.slice(0, 7);
  const limits = data.subscriptions
    .filter((s) => !s.archived && hasMonthlyLimit(s) && isCharging(s))
    .map((s) => ({ name: s.name, id: s.id, view: monthlyLimitView(s, data.transactions, month)! }));
  return { paychecks, limits };
}
