import { sumCents, type Cents } from '../lib/money';
import { active, type FinanceData } from './data';
import { everydaySpendingAmount, isSpending, spendingAmount } from './ledger';
import type { MonthlyOverview } from './overview';
import { addMonthsToKey, inMonth, type MonthKey } from './period';

export interface AllocationPart {
  key: 'bills' | 'savings' | 'debts' | 'spending';
  label: string;
  amount: Cents;
}

/** Fixed order — colour follows the part, never its size. */
export function incomeAllocation(overview: MonthlyOverview): { income: Cents; parts: AllocationPart[]; unallocated: Cents; overBy: Cents } {
  const parts: AllocationPart[] = [
    { key: 'bills', label: 'Bills', amount: overview.bills.total },
    { key: 'savings', label: 'Savings', amount: overview.savings.allocated },
    { key: 'debts', label: 'Debt payments', amount: overview.debts.total },
    { key: 'spending', label: 'Everyday spending', amount: overview.spending },
  ];
  const assigned = sumCents(parts.map((p) => p.amount));
  return { income: overview.totalIncome, parts, unallocated: Math.max(0, overview.totalIncome - assigned), overBy: Math.max(0, assigned - overview.totalIncome) };
}

export interface BudgetRow {
  id: string;
  name: string;
  budget: Cents | null;
  actual: Cents;
  isEssential: boolean;
}

export function budgetVsActual(data: FinanceData, month: MonthKey): BudgetRow[] {
  const spending = data.transactions.filter((t) => isSpending(t) && inMonth(t.date, month));
  const byCategory = new Map<string, Cents>();
  for (const tx of spending) byCategory.set(tx.categoryId ?? '', (byCategory.get(tx.categoryId ?? '') ?? 0) + spendingAmount(tx));
  const rows: BudgetRow[] = active(data.categories)
    .filter((c) => c.kind === 'expense' && ((c.monthlyBudgetCents ?? 0) > 0 || (byCategory.get(c.id) ?? 0) > 0))
    .map((c) => ({ id: c.id, name: c.name, budget: c.monthlyBudgetCents ?? null, actual: byCategory.get(c.id) ?? 0, isEssential: Boolean(c.isEssential) }));
  const known = new Set(rows.map((r) => r.id));
  const other = sumCents([...byCategory.entries()].filter(([id]) => !known.has(id)).map(([, v]) => v));
  if (other > 0) rows.push({ id: '', name: 'No category', budget: null, actual: other, isEssential: false });
  return rows.sort((a, b) => (b.budget ?? 0) - (a.budget ?? 0) || b.actual - a.actual);
}

export interface DebtProgressRow {
  id: string;
  name: string;
  starting: Cents;
  balance: Cents;
  paid: Cents;
  progress: number;
  estimated: boolean;
}

export function debtProgress(data: FinanceData): DebtProgressRow[] {
  return active(data.debts).map((d) => {
    const paidRecorded = sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === d.id).map((p) => p.amountCents));
    const starting = d.originalBalanceCents ?? d.balanceCents + paidRecorded;
    const paid = Math.max(0, starting - d.balanceCents);
    return { id: d.id, name: d.name, starting, balance: d.balanceCents, paid, progress: starting > 0 ? Math.min(1, paid / starting) : 1, estimated: d.originalBalanceCents == null };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export interface SavingsRow {
  id: string;
  name: string;
  saved: Cents;
  target: Cents;
  progress: number;
  monthly: Cents | null;
  targetDate: string | null;
}

export function savingsProgress(data: FinanceData): SavingsRow[] {
  return active(data.goals).map((g) => ({
    id: g.id, name: g.name, saved: g.savedCents, target: g.targetCents,
    progress: g.targetCents > 0 ? Math.min(1, g.savedCents / g.targetCents) : 0,
    monthly: g.monthlyContributionCents ?? null, targetDate: g.targetDate ?? null,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export interface TrendPoint {
  month: MonthKey;
  amount: Cents;
}

/** Everyday spending for the `months` months ending with `endMonth`. */
export function spendingTrend(data: FinanceData, endMonth: MonthKey, months = 6): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const month = addMonthsToKey(endMonth, -i);
    points.push({ month, amount: Math.max(0, sumCents(data.transactions.filter((t) => inMonth(t.date, month)).map(everydaySpendingAmount))) });
  }
  return points;
}
