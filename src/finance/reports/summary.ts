import type { MonthlyReview } from '../../db/types';
import type { ISODate } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { active, type FinanceData } from '../data';
import { isBalanceStale } from '../ledger';
import { reviewInbox } from '../spending';
import type { BudgetReport, IncomeReport, SpendingReport } from './areas';
import type { Insight } from './insights';
import type { ReportRange } from './periods';
import { suggestedReviewMonth } from './review';

export interface SummaryItem { text: string; href?: string }

export interface NextStep { title: string; detail: string; href: string; linkLabel: string }

/** The short monthly summary: at most three lines in each of three sections, and one next step. */
export interface SimpleSummary {
  wentWell: SummaryItem[];
  needsAttention: SummaryItem[];
  next: NextStep | null;
}

const MAX = 3;

export function simpleSummary(input: {
  data: FinanceData;
  range: ReportRange;
  today: ISODate;
  income: IncomeReport;
  spending: SpendingReport;
  budgets: BudgetReport;
  insights: Insight[];
  reviews: MonthlyReview[];
  money: (c: Cents) => string;
}): SimpleSummary {
  const { data, today, income, spending, budgets, insights, money } = input;
  const flows = spending.flows;
  const well: SummaryItem[] = [];
  for (const i of insights.filter((x) => x.tone === 'win' && x.confidence === 'verified')) well.push({ text: i.title, href: i.href });
  if (flows.savingsContributionsCents > 0) well.push({ text: `You added ${money(flows.savingsContributionsCents)} to savings.`, href: '/savings' });
  if (flows.debtPrincipalCents > 0) well.push({ text: `You paid down ${money(flows.debtPrincipalCents)} of debt principal.`, href: '/debt' });
  if (income.expectedCount > 0 && income.receivedCents >= income.expectedCents && income.receivedCents > 0) well.push({ text: 'All the income you expected arrived.', href: '/paycheck' });
  if (budgets.lines.length > 0 && budgets.over.length === 0) well.push({ text: 'Every budget is within its amount.', href: '/spending' });

  const attention: SummaryItem[] = [];
  const looks = insights.filter((x) => x.tone === 'attention');
  for (const i of [...looks.filter((x) => x.confidence === 'verified'), ...looks.filter((x) => x.confidence === 'possible')]) attention.push({ text: i.title, href: i.href });
  if (budgets.over.length) attention.push({ text: `${budgets.over.length} budget${budgets.over.length === 1 ? ' is' : 's are'} over: ${budgets.over.map((l) => l.status.category.name).join(', ')}.`, href: '/spending' });
  const stale = active(data.accounts).filter((a) => isBalanceStale(a, today));
  if (stale.length) attention.push({ text: `${stale.length} account balance${stale.length === 1 ? ' may be' : 's may be'} out of date.`, href: '/accounts' });

  return { wentWell: dedupe(well).slice(0, MAX), needsAttention: dedupe(attention).slice(0, MAX), next: nextStep(input, stale.length) };
}

function dedupe(items: SummaryItem[]): SummaryItem[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.text) ? false : (seen.add(i.text), true)));
}

/** One thing to do next, picked in a fixed order so it is predictable. */
function nextStep(input: { data: FinanceData; today: ISODate; insights: Insight[]; reviews: MonthlyReview[]; budgets: BudgetReport }, staleCount: number): NextStep | null {
  const { data, today, insights, reviews, budgets } = input;
  const shortfall = insights.find((i) => i.kind === 'funding_shortfall');
  if (shortfall) return { title: 'Check the upcoming payments', detail: shortfall.detail, href: shortfall.href, linkLabel: 'Open the Calendar' };
  const dup = insights.find((i) => i.kind === 'possible_duplicate');
  if (dup) return { title: 'Check a possible duplicate charge', detail: dup.title, href: dup.href, linkLabel: 'Open the charge' };
  const inbox = reviewInbox(data.transactions).length;
  if (inbox > 0) return { title: 'Sort transactions waiting for review', detail: `${inbox} transaction${inbox === 1 ? ' is' : 's are'} waiting.`, href: '/spending', linkLabel: 'Open Spending' };
  if (staleCount > 0) return { title: 'Update account balances', detail: 'Confirm balances with your bank so the reports are accurate.', href: '/accounts', linkLabel: 'Open Accounts' };
  const month = suggestedReviewMonth(reviews, today);
  const review = active(reviews).find((r) => r.month === month);
  if (month < today.slice(0, 7) && !review?.completedAt) return { title: review ? 'Finish your monthly review' : 'Start your monthly review', detail: 'Nine short steps; you can stop and come back any time.', href: '/reports?view=review', linkLabel: review ? 'Continue the review' : 'Start the review' };
  const suggestion = budgets.lines.find((l) => l.suggestionCents);
  if (suggestion) return { title: `Look at the ${suggestion.status.category.name} budget`, detail: 'It has been different from actual spending for several periods.', href: '/reports#budgets', linkLabel: 'See budget history' };
  return null;
}
