import type { AllocationGroup } from '../db/types';
import { addDays, addMonths, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { GROUP_ORDER } from './allocations';
import type { FinanceData } from './data';
import { paycheckViews } from './income';

export interface IncomeMonth {
  month: string;
  /** Pay that was due by today (projected for later dates is left out). */
  expectedCents: Cents;
  receivedCents: Cents;
  paychecks: number;
  receivedCount: number;
}

/**
 * Income expected and received for recent months, and where received pay was assigned.
 * Only paychecks that arrived count as received; expected pay never counts as money.
 */
export function paycheckReport(data: FinanceData, today: ISODate, months = 3) {
  const first = `${addMonths(`${today.slice(0, 7)}-01`, -(months - 1)).slice(0, 7)}-01`;
  // A schedule date before the income's next payday that was never logged is history from before
  // you started, not missed pay, so it is left out.
  const views = paycheckViews(data, first, today).filter((p) => p.received || p.record || (p.source && !p.source.irregular && p.expectedDate >= p.source.nextPayDate));
  const byMonth: IncomeMonth[] = [];
  for (let i = 0; i < months; i++) {
    const month = addMonths(first, i).slice(0, 7);
    const list = views.filter((p) => p.expectedDate.startsWith(month));
    const received = list.filter((p) => p.received);
    byMonth.push({
      month, paychecks: list.length, receivedCount: received.length,
      expectedCents: sumCents(list.map((p) => p.expectedCents ?? 0)), receivedCents: sumCents(received.map((p) => p.receivedCents ?? 0)),
    });
  }
  const received = views.filter((p) => p.received);
  const totals = new Map<AllocationGroup, Cents>();
  for (const p of received) for (const a of p.allocations) totals.set(a.group, (totals.get(a.group) ?? 0) + a.amountCents);
  const receivedCents = sumCents(received.map((p) => p.receivedCents ?? 0));
  const assignedCents = sumCents([...totals.values()]);
  return {
    from: first, to: today, byMonth,
    groups: GROUP_ORDER.filter((g) => totals.get(g)).map((g) => ({ group: g, amountCents: totals.get(g)! })),
    receivedCents, assignedCents, unassignedCents: Math.max(0, receivedCents - assignedCents),
    /** Expected pay whose date passed without arriving (not skipped). */
    late: views.filter((p) => !p.received && p.expectedDate < today && p.expectedDate >= addDays(today, -31)),
  };
}
