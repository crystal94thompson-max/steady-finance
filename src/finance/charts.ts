import { isMissing } from './dataStatus';
import { sumCents, type Cents } from '../lib/money';
import { active, type FinanceData } from './data';
import type { GoalStatus } from '../db/types';
import type { ISODate } from '../lib/dates';
import { goalViews, savingsOverview } from './savingsMath';
import { everydaySpendingAmount } from './ledger';
import { monthlyBudgetEquivalent, spendingRows } from './spending';
import type { MonthlyOverview } from './overview';
import { addMonthsToKey, inMonth, monthRange, type MonthKey } from './period';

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

/**
 * Spending by main category for a month against each budget, shown per month (weekly, paycheck
 * and custom budgets are converted to a monthly amount). Subcategories roll up to their category;
 * refunds reduce the category they were refunded to.
 */
export function budgetVsActual(data: FinanceData, month: MonthKey): BudgetRow[] {
  const { start, end } = monthRange(month);
  const byCategory = new Map<string, Cents>();
  for (const row of spendingRows(data.transactions, data.categories, start, end)) byCategory.set(row.categoryId ?? '', (byCategory.get(row.categoryId ?? '') ?? 0) + row.amount);
  const rows: BudgetRow[] = active(data.categories)
    .filter((c) => c.kind === 'expense' && !c.parentId)
    .map((c) => ({ c, budget: monthlyBudgetEquivalent(c, data) }))
    .filter(({ c, budget }) => budget > 0 || (byCategory.get(c.id) ?? 0) > 0)
    .map(({ c, budget }) => ({ id: c.id, name: c.name, budget: budget || null, actual: byCategory.get(c.id) ?? 0, isEssential: Boolean(c.isEssential) }));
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
  /** Why no progress is shown yet (balance needed, or deferred). */
  pending?: string | null;
}

export function debtProgress(data: FinanceData): DebtProgressRow[] {
  return active(data.debts).map((d) => {
    const paidRecorded = sumCents(data.debtPayments.filter((p) => !p.archived && p.debtId === d.id).map((p) => p.amountCents));
    const starting = d.originalBalanceCents ?? d.balanceCents + paidRecorded;
    const paid = Math.max(0, starting - d.balanceCents);
    // A balance still to be entered, or a loan not in repayment yet, has no progress to show (never "paid off").
    const pending = isMissing(d, 'balanceCents') ? 'Balance needed' : d.repaymentStatus === 'deferred' ? `Deferred${d.repaymentStartDate ? ` until ${d.repaymentStartDate}` : ''}` : null;
    return { id: d.id, name: d.name, starting, balance: d.balanceCents, paid, progress: pending ? 0 : starting > 0 ? Math.min(1, paid / starting) : 1, estimated: d.originalBalanceCents == null, pending };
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
  status?: GoalStatus;
}

/**
 * Goals in the person's own order, with the target in use (an emergency fund counted in months is worked out)
 * and spending on the goal's purpose counted as progress. With `focusOnly`, just the one goal to focus on.
 */
export function savingsProgress(data: FinanceData, today: ISODate, focusOnly = false): SavingsRow[] {
  const views = goalViews(data, today);
  const focus = savingsOverview(views).focus;
  const shown = focusOnly && focus ? [focus] : views.filter((v) => v.status !== 'completed');
  return shown.map((v) => ({
    id: v.goal.id, name: v.goal.name, saved: v.savedCents, target: v.targetCents, progress: v.share,
    monthly: v.monthlyPlanCents || null, targetDate: v.goal.targetDate ?? null, status: v.status,
  }));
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
