import { addDays, addMonths, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { billMonthly, billYearly, isBillActive } from './billSchedule';
import { paycheckPlans, type PaycheckPlan } from './billFunding';
import { active, type FinanceData } from './data';
import { monthKeyOf } from './period';
import { coveredKeys, recurringItems, type RecurringItem } from './recurring';
import { monthlyEquivalent, yearlyEquivalent } from '../lib/recurrence';

/** Bill reports: what is committed, what is paid, how variable bills change, and the yearly cost of everything that recurs. */

export interface MonthBillReport {
  month: string;
  committedCents: Cents;
  paidCents: Cents;
  remainingCents: Cents;
  count: number;
  paidCount: number;
  skippedCount: number;
  items: RecurringItem[];
}

function monthRange(month: string): [ISODate, ISODate] {
  const start = `${month}-01`;
  return [start, addDays(addMonths(start, 1), -1)];
}

/** One month's bills: committed (what was due), paid and still to pay. Skipped ones are not counted as owed. */
export function monthBillReport(data: FinanceData, month: string, today: ISODate): MonthBillReport {
  const [start, end] = monthRange(month);
  const items = recurringItems(data, start, end, today, { sources: ['bill'] });
  const counted = items.filter((i) => i.status !== 'skipped');
  return {
    month,
    committedCents: sumCents(counted.map((i) => i.amountDueCents)),
    paidCents: sumCents(items.map((i) => i.paidCents)),
    remainingCents: sumCents(counted.map((i) => i.remainingCents)),
    count: counted.length,
    paidCount: counted.filter((i) => i.status === 'paid').length,
    skippedCount: items.length - counted.length,
    items,
  };
}

export interface VariableBillStats {
  billId: string;
  name: string;
  expectedCents: Cents;
  averageCents: Cents | null;
  lowestCents: Cents | null;
  highestCents: Cents | null;
  samples: number;
  history: Array<{ date: ISODate; amountCents: Cents }>;
}

/** History of what each bill actually came to, from stored due dates that were paid or given a real amount. */
function billHistory(data: FinanceData, billId: string): Array<{ date: ISODate; amountCents: Cents }> {
  const paidByOcc = new Map<string, Cents>();
  for (const p of data.billPayments) if (!p.archived && p.occurrenceId) paidByOcc.set(p.occurrenceId, (paidByOcc.get(p.occurrenceId) ?? 0) + p.amountCents);
  return (data.billOccurrences ?? [])
    .filter((o) => !o.archived && !o.skipped && o.billId === billId && (o.amountIsActual || (paidByOcc.get(o.id) ?? 0) >= o.amountDueCents))
    .map((o) => ({ date: o.dueDate, amountCents: o.amountDueCents }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function variableBillStats(data: FinanceData): VariableBillStats[] {
  return active(data.bills).filter((b) => b.isVariableAmount).map((b) => {
    const history = billHistory(data, b.id);
    const amounts = history.map((h) => h.amountCents);
    return {
      billId: b.id, name: b.name, expectedCents: b.amountCents, history, samples: amounts.length,
      averageCents: amounts.length ? Math.round(sumCents(amounts) / amounts.length) : null,
      lowestCents: amounts.length ? Math.min(...amounts) : null,
      highestCents: amounts.length ? Math.max(...amounts) : null,
    };
  });
}

export interface BillChange {
  billId: string;
  name: string;
  firstCents: Cents;
  latestCents: Cents;
  changeCents: Cents;
  /** Basis points (100 = 1%). */
  changeBps: number;
  since: ISODate;
}

/** Bills whose amount has gone up (or down) compared with the earliest amount on record. */
export function billChanges(data: FinanceData): BillChange[] {
  const out: BillChange[] = [];
  for (const b of active(data.bills)) {
    const history = billHistory(data, b.id);
    if (history.length < 2) continue;
    const first = history[0];
    const latest = history[history.length - 1];
    const change = latest.amountCents - first.amountCents;
    if (change === 0) continue;
    out.push({ billId: b.id, name: b.name, firstCents: first.amountCents, latestCents: latest.amountCents, changeCents: change, changeBps: Math.round((change / first.amountCents) * 10_000), since: first.date });
  }
  return out.sort((a, b) => b.changeCents - a.changeCents);
}

export interface AnnualCostLine {
  source: 'bill' | 'subscription' | 'debt';
  id: string;
  name: string;
  monthlyCents: Cents;
  yearlyCents: Cents;
}

/** The yearly cost of everything that recurs. A subscription or debt a bill already covers is counted once. */
export function annualRecurringCosts(data: FinanceData): { lines: AnnualCostLine[]; monthlyCents: Cents; yearlyCents: Cents } {
  const covered = coveredKeys(data.bills);
  const lines: AnnualCostLine[] = [
    ...data.bills.filter((b) => isBillActive(b) && b.frequency !== 'once').map((b) => ({ source: 'bill' as const, id: b.id, name: b.name, monthlyCents: billMonthly(b), yearlyCents: billYearly(b) })),
    ...active(data.subscriptions).filter((s) => (s.status === 'active' || s.status === 'trial') && !covered.has(`subscriptions:${s.id}`))
      .map((s) => ({ source: 'subscription' as const, id: s.id, name: s.name, monthlyCents: monthlyEquivalent(s.amountCents, s.frequency), yearlyCents: yearlyEquivalent(s.amountCents, s.frequency) })),
    ...active(data.debts).filter((d) => d.balanceCents > 0 && !covered.has(`debts:${d.id}`))
      .map((d) => ({ source: 'debt' as const, id: d.id, name: `${d.name} payment`, monthlyCents: Math.min(d.minimumPaymentCents, d.balanceCents), yearlyCents: Math.min(d.minimumPaymentCents * 12, d.balanceCents) })),
  ].sort((a, b) => b.yearlyCents - a.yearlyCents);
  return { lines, monthlyCents: sumCents(lines.map((l) => l.monthlyCents)), yearlyCents: sumCents(lines.map((l) => l.yearlyCents)) };
}

export interface BillReports {
  thisMonth: MonthBillReport;
  variable: VariableBillStats[];
  changes: BillChange[];
  annual: ReturnType<typeof annualRecurringCosts>;
  byPaycheck: PaycheckPlan[];
}

export function billReports(data: FinanceData, today: ISODate): BillReports {
  return {
    thisMonth: monthBillReport(data, monthKeyOf(today), today),
    variable: variableBillStats(data),
    changes: billChanges(data),
    annual: annualRecurringCosts(data),
    byPaycheck: paycheckPlans(data, today),
  };
}
