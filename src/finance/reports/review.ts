import type { MonthlyReview, ReportSnapshot, ReviewStepId, ReviewSummary } from '../../db/types';
import { addDays, addMonths, type ISODate } from '../../lib/dates';
import { sumCents, type Cents } from '../../lib/money';
import { monthBillReport } from '../billReports';
import { active, type FinanceData } from '../data';
import { debtOverview, debtViews, optionsFromStrategy, simDebtsFrom, simulatePayoff } from '../debtMath';
import { hasKnownBalance, isBalanceStale } from '../ledger';
import { computeNetWorth, netWorthHistory } from '../netWorth';
import { goalViews } from '../savingsMath';
import { budgetStatus, categoryTree, hasBudget, reviewInbox, spendingRows } from '../spending';
import { budgetReport, incomeReport, subscriptionReport } from './areas';
import { resolvePeriod, type PeriodContext } from './periods';
import { moneyFlows } from './scope';

export interface ReviewStep {
  id: ReviewStepId;
  title: string;
  /** What to do, in one or two short sentences. */
  help: string;
  /** Where to make changes. */
  href: string;
  linkLabel: string;
}

export const REVIEW_STEPS: ReviewStep[] = [
  { id: 'reconcile', title: 'Reconcile account balances', help: 'Check each account against your bank and update any balance that is out of date.', href: '/accounts', linkLabel: 'Open Accounts' },
  { id: 'income', title: 'Confirm income received', help: 'Make sure every paycheck and other income that arrived is recorded.', href: '/paycheck', linkLabel: 'Open Paycheck Planner' },
  { id: 'spending', title: 'Review actual spending', help: 'Look over what was spent by category and sort anything still waiting for review.', href: '/spending', linkLabel: 'Open Spending' },
  { id: 'bills', title: 'Review bills and subscriptions', help: 'Check that bills were paid and decide on any subscriptions you are unsure about.', href: '/bills', linkLabel: 'Open Bills' },
  { id: 'debts', title: 'Update debt balances', help: 'Record payments and enter the latest statement balances.', href: '/debt', linkLabel: 'Open Debt' },
  { id: 'savings', title: 'Review savings goals', help: 'See how each goal moved and whether the plan still fits.', href: '/savings', linkLabel: 'Open Savings' },
  { id: 'wins', title: 'Identify financial accomplishments', help: 'Write down what went well, however small.', href: '', linkLabel: '' },
  { id: 'improve', title: 'Identify one area for improvement', help: 'Pick just one thing to focus on next month.', href: '', linkLabel: '' },
  { id: 'budget', title: "Prepare next month's budget", help: 'Look at how budgets went and adjust next month’s amounts if you want to.', href: '/spending', linkLabel: 'Open Budgets' },
];

export const monthBounds = (month: string) => ({ from: `${month}-01`, to: addDays(addMonths(`${month}-01`, 1), -1) });

/** The figures kept with a completed review (frozen, so the record does not change later). */
export function reviewSummary(data: FinanceData, month: string, today: ISODate, ctx: { weekStartsOn: 0 | 1; warnAtBps: number }): ReviewSummary {
  const { from, to } = monthBounds(month);
  const end = to < today ? to : today;
  const flows = moneyFlows(data, from, end);
  const income = sumCents(data.transactions.filter((t) => !t.archived && t.kind === 'income' && t.status === 'cleared' && (t.incomeType ?? 'earned') === 'earned' && t.date >= from && t.date <= end).map((t) => t.amountCents));
  const known = data.accounts.some((a) => !a.archived && hasKnownBalance(a));
  const nw = netWorthHistory(data, month, today, 1)[0];
  const input = { transactions: data.transactions, categories: data.categories, budgetAdjustments: data.budgetAdjustments, incomeSources: data.incomeSources };
  const rows = spendingRows(data.transactions, data.categories, '0000-01-01', '9999-12-31');
  const over = categoryTree(data.categories).map((n) => n.category).filter(hasBudget)
    .map((c) => budgetStatus(c, input, { today, ...ctx }, end, rows)).filter((s) => s.level === 'over').length;
  return {
    incomeCents: income, spendingCents: flows.spendingCents, savedCents: flows.savingsContributionsCents - flows.savingsWithdrawalsCents,
    debtRepaidCents: flows.debtPrincipalCents, netWorthCents: known && nw ? nw.net : null, overBudgetCount: over,
  };
}

/** A fact to look at in a step, from the records (never a judgment). */
export interface ReviewCheck { text: string; tone: 'ok' | 'look'; href?: string }

/** What each step has to look at for the month. */
export function reviewChecks(data: FinanceData, month: string, today: ISODate, ctx: PeriodContext & { warnAtBps: number }, money: (c: Cents) => string): Record<ReviewStepId, ReviewCheck[]> {
  const { from } = monthBounds(month);
  const range = resolvePeriod('month', from, today, ctx);
  const accounts = active(data.accounts);
  const stale = accounts.filter((a) => isBalanceStale(a, today));
  const unknown = accounts.filter((a) => !hasKnownBalance(a));
  const income = incomeReport(data, range, today);
  const flows = moneyFlows(data, range.from, range.to);
  const inbox = reviewInbox(data.transactions).filter((t) => t.date >= range.from && t.date <= range.to);
  const subs = subscriptionReport(data, range, today);
  const unpaidBills = monthBillReport(data, month, today).items.filter((i) => i.status !== 'skipped' && i.status !== 'paid' && i.scheduledDate < today);
  const debts = debtViews(data, today).filter((v) => v.active);
  const oldDebts = debts.filter((v) => !v.linkedAccount && (!v.lastUpdated || v.lastUpdated < addDays(today, -35)));
  const goals = goalViews(data, today).filter((g) => g.status === 'active');
  const behind = goals.filter((g) => g.pace === 'needs_more' || g.pace === 'past_date');
  const budgets = budgetReport(data, range, today, ctx);
  const checks: Record<ReviewStepId, ReviewCheck[]> = {
    reconcile: [
      stale.length ? { text: `${stale.length} account balance${stale.length === 1 ? '' : 's'} may be out of date: ${stale.map((a) => a.name).join(', ')}.`, tone: 'look', href: '/accounts' } : { text: 'Every account balance was confirmed recently.', tone: 'ok' },
      ...(unknown.length ? [{ text: `${unknown.length} account${unknown.length === 1 ? ' has' : 's have'} no balance yet, so totals leave ${unknown.length === 1 ? 'it' : 'them'} out.`, tone: 'look' as const, href: '/accounts' }] : []),
    ],
    income: [
      { text: `Received ${money(income.receivedCents)} of earned income${income.expectedCount ? `; the schedule expected ${money(income.expectedCents)}` : ''}.`, tone: 'ok' },
      ...(income.pendingCents ? [{ text: `${money(income.pendingCents)} is still pending.`, tone: 'look' as const }] : []),
    ],
    spending: [
      { text: `Spending was ${money(flows.spendingCents)}${flows.refundsCents ? ` after ${money(flows.refundsCents)} in refunds` : ''}.`, tone: 'ok' },
      inbox.length ? { text: `${inbox.length} transaction${inbox.length === 1 ? ' is' : 's are'} waiting for review.`, tone: 'look', href: '/spending' } : { text: 'Nothing is waiting for review.', tone: 'ok' },
    ],
    bills: [
      unpaidBills.length ? { text: `${unpaidBills.length} bill${unpaidBills.length === 1 ? '' : 's'} due this month ${unpaidBills.length === 1 ? 'is' : 'are'} not marked paid.`, tone: 'look', href: '/bills' } : { text: 'Bills due so far are marked paid or skipped.', tone: 'ok' },
      { text: `Subscriptions cost about ${money(subs.monthlyCents)} a month.${subs.potential.length ? ` ${subs.potential.length} ${subs.potential.length === 1 ? 'is' : 'are'} marked as being considered.` : ''}`, tone: 'ok', href: '/subscriptions' },
    ],
    debts: debts.length === 0 ? [{ text: 'No debts are tracked.', tone: 'ok' }] : [
      { text: `Owed now: ${money(debtOverview(debts).balanceCents)}. Principal repaid this month: ${money(flows.debtPrincipalCents)}.`, tone: 'ok' },
      ...(oldDebts.length ? [{ text: `Not updated in over a month: ${oldDebts.map((d) => d.debt.name).join(', ')}.`, tone: 'look' as const, href: '/debt' }] : []),
    ],
    savings: goals.length === 0 ? [{ text: 'No active savings goals.', tone: 'ok' }] : [
      { text: `Added ${money(flows.savingsContributionsCents)} to savings goals this month${flows.savingsWithdrawalsCents ? `, took out ${money(flows.savingsWithdrawalsCents)}` : ''}.`, tone: 'ok' },
      ...(behind.length ? [{ text: `Would need more to reach the date: ${behind.map((g) => g.goal.name).join(', ')}.`, tone: 'look' as const, href: '/savings' }] : []),
    ],
    wins: [],
    improve: [],
    budget: budgets.lines.length === 0 ? [{ text: 'No budgets are set.', tone: 'ok', href: '/spending' }] : [
      { text: `${budgets.over.length} of ${budgets.lines.length} budgets went over.`, tone: budgets.over.length ? 'look' : 'ok' },
      ...budgets.lines.filter((l) => l.suggestionCents).map((l) => ({ text: `${l.status.category.name}: usually about ${money(l.suggestionCents!)}, budget ${money(l.status.baseCents)}.`, tone: 'look' as const })),
    ],
  };
  return checks;
}

export function reviewProgress(review: Pick<MonthlyReview, 'done'> | null | undefined): { done: number; total: number } {
  return { done: review ? REVIEW_STEPS.filter((s) => review.done.includes(s.id)).length : 0, total: REVIEW_STEPS.length };
}

/** The month a review is usually for: last month until it is reviewed, then this month. */
export function suggestedReviewMonth(reviews: MonthlyReview[], today: ISODate): string {
  const last = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const done = active(reviews).find((r) => r.month === last && r.completedAt);
  return done ? today.slice(0, 7) : last;
}

// ================================================================ snapshots

/** Month-end figures. For the current month they are the figures so far. */
export function buildSnapshot(data: FinanceData, month: string, today: ISODate, ctx: { weekStartsOn: 0 | 1; warnAtBps: number }): Omit<ReportSnapshot, keyof import('../../db/types').BaseRecord> {
  const { from, to } = monthBounds(month);
  const end = to < today ? to : today;
  const flows = moneyFlows(data, from, end);
  const point = netWorthHistory(data, month, today, 1)[0];
  const current = computeNetWorth(data);
  const views = debtViews(data, today);
  const strategy = data.debtStrategies.find((s) => s.active && !s.archived) ?? null;
  const sim = simulatePayoff(simDebtsFrom(views, today), optionsFromStrategy(strategy, today));
  const input = { transactions: data.transactions, categories: data.categories, budgetAdjustments: data.budgetAdjustments, incomeSources: data.incomeSources };
  const rows = spendingRows(data.transactions, data.categories, '0000-01-01', '9999-12-31');
  const budgets = categoryTree(data.categories).map((n) => n.category).filter(hasBudget).map((c) => {
    const s = budgetStatus(c, input, { today, ...ctx }, end, rows);
    return { categoryId: c.id, budgetedCents: s.budgetedCents, actualCents: s.actualCents + s.pendingCents };
  });
  const accounts = active(data.accounts);
  return {
    month, takenAt: new Date().toISOString(),
    netWorthCents: point?.net ?? current.net, assetsCents: point?.assets ?? current.assets, liabilitiesCents: point?.liabilities ?? current.liabilities,
    liquidCents: current.liquid, retirementCents: current.retirement, investmentCents: current.investments,
    incomeCents: sumCents(data.transactions.filter((t) => !t.archived && t.kind === 'income' && t.status === 'cleared' && (t.incomeType ?? 'earned') === 'earned' && t.date >= from && t.date <= end).map((t) => t.amountCents)),
    spendingCents: flows.spendingCents,
    savedCents: flows.savingsContributionsCents - flows.savingsWithdrawalsCents,
    debtBalanceCents: debtOverview(views).balanceCents,
    payoffEstimates: Object.fromEntries(sim.perDebt.map((d) => [d.id, d.payoffMonth])),
    debtFreeMonth: sim.debtFreeMonth,
    budgets,
    staleAccounts: accounts.filter((a) => isBalanceStale(a, today)).length,
    unknownAccounts: accounts.filter((a) => !hasKnownBalance(a)).length,
  };
}
