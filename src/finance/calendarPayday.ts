import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { allocationStates, obligationFunding, type ObligationFunding } from './allocations';
import type { FinanceData } from './data';
import { nextPaydayAfter, paycheckViews, type PaycheckView } from './income';

export interface PaydayLine {
  id: string;
  label: string;
  dueDate: ISODate | null;
  amountCents: Cents;
  /** Held from pay that arrived. */
  reservedCents: Cents;
  /** Planned from this paycheck before it arrives (a plan only). */
  plannedCents: Cents;
  /** Already paid or moved. */
  usedCents: Cents;
}

export interface PaydayBreakdown {
  paycheck: PaycheckView;
  /** The amount received, or the amount expected while it has not arrived. */
  amountCents: Cents;
  received: boolean;
  /** Up to the day before the next payday. */
  periodEnd: ISODate;
  assigned: PaydayLine[];
  reservedCents: Cents;
  plannedCents: Cents;
  unallocatedCents: Cents;
  /** Due before the next payday and not fully covered by money set aside or planned. */
  shortfalls: ObligationFunding[];
  shortfallCents: Cents;
  /** Due in this pay period but not given to any paycheck yet. */
  unassigned: ObligationFunding[];
}

/** What a paycheck is for: its plan in the Paycheck Planner, what is held and what is still short. */
export function paydayBreakdown(data: FinanceData, paycheck: PaycheckView, today: ISODate): PaydayBreakdown {
  const states = allocationStates(data, today);
  const next = nextPaydayAfter(data, paycheck.expectedDate);
  const periodEnd = next ? addDays(next, -1) : addDays(paycheck.expectedDate, 30);
  const assigned: PaydayLine[] = paycheck.allocations.filter((a) => !a.archived).map((a) => {
    const s = states.get(a.id);
    return {
      id: a.id, label: a.label, dueDate: a.dueDate ?? null, amountCents: a.amountCents,
      reservedCents: s?.reservedCents ?? 0, plannedCents: s?.plannedCents ?? 0, usedCents: s?.usedCents ?? 0,
    };
  }).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.label.localeCompare(b.label));
  const due = obligationFunding(data, today, paycheck.expectedDate, periodEnd, states);
  const shortfalls = due.filter((f) => f.stillNeededCents > 0);
  return {
    paycheck, amountCents: paycheck.amountCents, received: paycheck.received, periodEnd, assigned,
    reservedCents: sumCents(assigned.map((a) => a.reservedCents)), plannedCents: sumCents(assigned.map((a) => a.plannedCents)),
    unallocatedCents: paycheck.unallocatedCents, shortfalls, shortfallCents: sumCents(shortfalls.map((f) => f.stillNeededCents)),
    unassigned: due.filter((f) => f.paychecks.length === 0),
  };
}

/** Paychecks in a range with their breakdowns, for the paycheck timeline. */
export function paydayTimeline(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): PaydayBreakdown[] {
  return paycheckViews(data, from, to).map((p) => paydayBreakdown(data, p, today));
}
