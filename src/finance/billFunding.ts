import type { IncomeSource } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { active, type FinanceData } from './data';
import { scheduledPaydays } from './income';
import { allocationStates, obligationKey, type AllocationState } from './allocations';
import { isOpen, openBillsThrough, type RecurringItem } from './recurring';

/**
 * Paycheck allocation: a bill assigned to a paycheck is set aside from that paycheck (or split
 * evenly across the last N paychecks before it is due, such as half the rent from each).
 * Money set aside from a paycheck that has arrived is "reserved": it is not free to spend.
 */

export interface FundingShare {
  paydayDate: ISODate;
  amountCents: Cents;
  /** The paycheck has arrived, so this share should already be set aside. */
  arrived: boolean;
  /** The income it comes from. */
  incomeSourceId: string | null;
}

export interface BillFunding {
  item: RecurringItem;
  /** The income the bill is assigned to (null when it is funded by paycheck allocations only). */
  income: IncomeSource | null;
  shares: FundingShare[];
  /** Funded by allocations you approved in the Paycheck Planner (rather than the automatic split). */
  planned: boolean;
  /** Set aside from paychecks that have arrived, not yet paid out. */
  reservedCents: Cents;
  /** Still to come from later paychecks. */
  stillToReserveCents: Cents;
  fullyFunded: boolean;
}

/** Paydays of one income source in a date range (earlier ones are worked out from the schedule). */
export function paydaysBetween(income: IncomeSource, from: ISODate, to: ISODate): ISODate[] {
  return scheduledPaydays(income, from, to);
}

/** Split an amount into n even parts; the last one takes any odd cent. */
export function splitEvenly(amount: Cents, n: number): Cents[] {
  const part = Math.floor(amount / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? amount - part * (n - 1) : part));
}

export function fundingFor(item: RecurringItem, income: IncomeSource, today: ISODate): BillFunding {
  const n = item.paycheckSplit;
  const paydays = paydaysBetween(income, addDays(item.date, -45 * n - 31), item.date).slice(-n);
  const amounts = splitEvenly(item.amountDueCents, Math.max(1, paydays.length));
  const shares: FundingShare[] = paydays.map((d, i) => ({ paydayDate: d, amountCents: amounts[i], arrived: d <= today, incomeSourceId: income.id }));
  // No payday before it is due: the whole amount comes from the closest paycheck before it… which does not exist yet.
  if (shares.length === 0) shares.push({ paydayDate: item.date, amountCents: item.amountDueCents, arrived: item.date <= today, incomeSourceId: income.id });
  const arrived = sumCents(shares.filter((s) => s.arrived).map((s) => s.amountCents));
  // Payments use up what was set aside first.
  const reserved = isOpen(item) ? Math.min(item.remainingCents, Math.max(0, arrived - item.paidCents)) : 0;
  const still = isOpen(item) ? item.remainingCents - reserved : 0;
  return { item, income, shares, planned: false, reservedCents: reserved, stillToReserveCents: still, fullyFunded: still === 0 };
}

/** Funding from allocations you approved: reserved once their paycheck has arrived, used up by payments. */
function plannedFunding(item: RecurringItem, income: IncomeSource | null, states: AllocationState[]): BillFunding {
  const reserved = isOpen(item) ? Math.min(item.remainingCents, sumCents(states.map((s) => s.reservedCents))) : 0;
  const still = isOpen(item) ? Math.max(0, item.remainingCents - reserved) : 0;
  return {
    item, income, planned: true, reservedCents: reserved, stillToReserveCents: still, fullyFunded: still === 0,
    shares: states.map((s) => ({ paydayDate: s.paycheckDate, amountCents: s.allocation.amountCents, arrived: s.received, incomeSourceId: s.paycheck?.incomeSourceId ?? null }))
      .sort((a, b) => a.paydayDate.localeCompare(b.paydayDate)),
  };
}

/** Funding for every open bill assigned to a paycheck and due on or before `to`. */
export function billFunding(data: FinanceData, today: ISODate, to: ISODate = addDays(today, 62)): BillFunding[] {
  const incomes = new Map(active(data.incomeSources).map((s) => [s.id, s]));
  const byKey = new Map<string, AllocationState[]>();
  for (const s of allocationStates(data, today).values()) if (s.allocation.dueKey) byKey.set(s.allocation.dueKey, [...(byKey.get(s.allocation.dueKey) ?? []), s]);
  return openBillsThrough(data, to, today).flatMap((i) => {
    const income = i.incomeSourceId ? incomes.get(i.incomeSourceId) ?? null : null;
    // Allocations you approved replace the automatic split, so the same money is never counted twice.
    const planned = byKey.get(obligationKey(i));
    if (planned?.length) return [plannedFunding(i, income, planned)];
    return income ? [fundingFor(i, income, today)] : [];
  });
}

export interface FundingSummary {
  reservedCents: Cents;
  stillToReserveCents: Cents;
  fullyFunded: number;
  total: number;
}

export function fundingSummary(list: BillFunding[]): FundingSummary {
  return {
    reservedCents: sumCents(list.map((f) => f.reservedCents)),
    stillToReserveCents: sumCents(list.map((f) => f.stillToReserveCents)),
    fullyFunded: list.filter((f) => f.fullyFunded).length,
    total: list.length,
  };
}

export interface PaycheckPlan {
  income: IncomeSource;
  date: ISODate;
  expectedCents: Cents;
  shares: Array<{ item: RecurringItem; amountCents: Cents }>;
  setAsideCents: Cents;
  leftCents: Cents;
}

/** Upcoming paychecks with the bill money each one should set aside. */
export function paycheckPlans(data: FinanceData, today: ISODate, count = 4): PaycheckPlan[] {
  const funding = billFunding(data, today, addDays(today, 120));
  const plans: PaycheckPlan[] = [];
  for (const income of active(data.incomeSources)) {
    for (const date of paydaysBetween(income, today, addDays(today, 90)).slice(0, count)) {
      const shares = funding
        .flatMap((f) => f.shares.filter((s) => s.paydayDate === date && s.incomeSourceId === income.id).map((s) => ({ item: f.item, amountCents: s.amountCents })));
      const setAside = sumCents(shares.map((s) => s.amountCents));
      plans.push({ income, date, expectedCents: income.amountCents, shares, setAsideCents: setAside, leftCents: income.amountCents - setAside });
    }
  }
  return plans.sort((a, b) => a.date.localeCompare(b.date) || a.income.name.localeCompare(b.income.name));
}
