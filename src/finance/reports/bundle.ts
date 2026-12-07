import type { ReportConfig } from '../../db/settings';
import type { ISODate } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import type { FinanceData } from '../data';
import { budgetReport, debtReport, incomeReport, netWorthReport, savingsReport, spendingReport, subscriptionReport, type BudgetReport, type DebtReport, type IncomeReport, type NetWorthReport, type SavingsReportData, type SpendingReport, type SubscriptionReport } from './areas';
import { generateInsights, type Insight } from './insights';
import { comparisonRange, resolvePeriod, type ReportRange } from './periods';
import { isFullScope, moneyFlows, scopeFrom, type MoneyFlows, type ReportScope } from './scope';

export interface ReportContext {
  today: ISODate;
  weekStartsOn: 0 | 1;
  warnAtBps: number;
  money: (c: Cents) => string;
  locale?: string;
}

/** The headline figures of a period, used for side-by-side comparison. */
export interface PeriodFigures {
  range: ReportRange;
  incomeCents: Cents;
  expectedIncomeCents: Cents;
  flows: MoneyFlows;
}

export interface ReportBundle {
  range: ReportRange;
  compare: PeriodFigures | null;
  current: PeriodFigures;
  scope: ReportScope;
  filtered: boolean;
  income: IncomeReport;
  spending: SpendingReport;
  budgets: BudgetReport;
  subscriptions: SubscriptionReport;
  debt: DebtReport;
  savings: SavingsReportData;
  netWorth: NetWorthReport;
  insights: Insight[];
}

export function periodFigures(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope): PeriodFigures {
  const income = incomeReport(data, range, today, scope);
  return { range, incomeCents: income.receivedCents, expectedIncomeCents: income.expectedCents, flows: moneyFlows(data, range.from, range.to, scope) };
}

/** Every report for the chosen period and filters, worked out from the records. */
export function buildReports(data: FinanceData, config: ReportConfig, ctx: ReportContext): ReportBundle {
  const pctx = { weekStartsOn: ctx.weekStartsOn, incomeSources: data.incomeSources, locale: ctx.locale };
  const anchor = config.anchor && /^\d{4}-\d{2}-\d{2}$/.test(config.anchor) ? config.anchor : ctx.today;
  const range = resolvePeriod(config.period, anchor, ctx.today, pctx, { from: config.customFrom, to: config.customTo });
  const other = comparisonRange(range, config.compare, ctx.today, pctx, { from: config.compareFrom, to: config.compareTo });
  const scope = scopeFrom(config);
  const income = incomeReport(data, range, ctx.today, scope);
  return {
    range, scope, filtered: !isFullScope(scope),
    current: { range, incomeCents: income.receivedCents, expectedIncomeCents: income.expectedCents, flows: moneyFlows(data, range.from, range.to, scope) },
    compare: other ? periodFigures(data, other, ctx.today, scope) : null,
    income,
    spending: spendingReport(data, range, ctx.today, scope),
    budgets: budgetReport(data, range, ctx.today, { weekStartsOn: ctx.weekStartsOn, warnAtBps: ctx.warnAtBps }, scope),
    subscriptions: subscriptionReport(data, range, ctx.today, scope),
    debt: debtReport(data, range, ctx.today, scope),
    savings: savingsReport(data, range, ctx.today),
    netWorth: netWorthReport(data, range, ctx.today, scope),
    insights: generateInsights(data, ctx.today, { weekStartsOn: ctx.weekStartsOn, warnAtBps: ctx.warnAtBps, money: ctx.money }),
  };
}

/** Change from one figure to another, in words that do not judge. */
export function changeText(now: Cents, before: Cents, money: (c: Cents) => string): string {
  const diff = now - before;
  if (diff === 0) return 'the same as before';
  const pct = before !== 0 ? Math.round((Math.abs(diff) / Math.abs(before)) * 100) : null;
  return `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}${pct !== null && pct < 1000 ? ` (${pct}%)` : ''}`;
}
