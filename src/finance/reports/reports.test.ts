// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { DEFAULT_SETTINGS } from '../../db/settings';
import type { Account, Category, Transaction } from '../../db/types';
import { buildPdf, pdfSafe } from '../../lib/pdf';
import { resetDb } from '../../test/resetDb';
import { loadFinanceData } from '../data';
import { budgetReport, debtReport, incomeReport, netWorthReport, savingsReport, spendingReport, subscriptionReport } from './areas';
import { buildReports, changeText } from './bundle';
import { reportCsv, reportDocument, reportPdfLines } from './exports';
import { habitView } from './habits';
import { generateInsights, withStates } from './insights';
import { comparisonRange, lastMonths, monthsIn, resolvePeriod, shiftPeriod } from './periods';
import { applyBudgetSuggestion, completeReview, deleteReportView, markHabit, refreshSnapshots, saveReportView, saveReview, setIncomeType, setInsightStatus, unmarkHabit } from './reportActions';
import { REVIEW_STEPS, reviewChecks, suggestedReviewMonth } from './review';
import { moneyFlows, scopeFrom } from './scope';
import { simpleSummary } from './summary';

const TODAY = '2027-03-15';
const CTX = { weekStartsOn: 1 as const, incomeSources: [] };
const SUM = { today: TODAY, weekStartsOn: 1 as const, warnAtBps: 8000 };
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const month = (kind: Parameters<typeof resolvePeriod>[0] = 'month', anchor = TODAY) => resolvePeriod(kind, anchor, TODAY, CTX);

async function account(name: string, type: string, opening = 0, over: Partial<Account> = {}): Promise<Account> {
  return repo('accounts').create({ name, type, openingBalanceCents: opening, openingDate: '2026-01-01', balanceAsOf: TODAY, includeInNetWorth: true, ...over } as never);
}
async function category(name: string, over: Partial<Category> = {}): Promise<Category> {
  return repo('categories').create({ name, kind: 'expense', ...over } as never);
}
async function tx(over: Partial<Transaction>): Promise<Transaction> {
  return repo('transactions').create({ date: TODAY, description: 'Entry', amountCents: 1_000, kind: 'expense', status: 'cleared', ...over } as never);
}

beforeEach(resetDb);

describe('reporting periods', () => {
  it('works out weeks, months, quarters, years, year to date and custom dates', () => {
    expect(month('week')).toMatchObject({ from: '2027-03-15', to: '2027-03-21', partial: true });
    expect(month('month')).toMatchObject({ from: '2027-03-01', to: '2027-03-31', partial: true });
    expect(month('quarter')).toMatchObject({ from: '2027-01-01', to: '2027-03-31', label: 'Q1 2027' });
    expect(month('year')).toMatchObject({ from: '2027-01-01', to: '2027-12-31' });
    expect(month('ytd')).toMatchObject({ from: '2027-01-01', to: TODAY });
    expect(resolvePeriod('custom', TODAY, TODAY, CTX, { from: '2027-02-10', to: '2027-02-20' })).toMatchObject({ from: '2027-02-10', to: '2027-02-20', partial: false });
    // Dates that do not make sense fall back to the month of the start date.
    expect(resolvePeriod('custom', TODAY, TODAY, CTX, { from: '2027-02-10', to: '2027-01-01' })).toMatchObject({ from: '2027-02-10', to: '2027-02-28' });
  });

  it('uses the month for paycheck periods when there is no regular income, and says so', () => {
    const r = month('paycheck');
    expect(r.kind).toBe('month');
    expect(r.fallback).toMatch(/no regular paycheck/);
  });

  it('moves between periods and compares a period not yet over with the same number of days', () => {
    expect(shiftPeriod(month(), -1, TODAY, CTX)).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
    expect(shiftPeriod(month('quarter'), 1, TODAY, CTX)).toMatchObject({ from: '2027-04-01', to: '2027-06-30' });
    const cmp = comparisonRange(month(), 'previous', TODAY, CTX)!;
    expect(cmp).toMatchObject({ from: '2027-02-01', to: '2027-02-15' });
    expect(cmp.label).toMatch(/first 15 days/);
    expect(comparisonRange(resolvePeriod('month', '2027-01-10', TODAY, CTX), 'previous', TODAY, CTX)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(comparisonRange(resolvePeriod('month', '2027-01-10', TODAY, CTX), 'year_ago', TODAY, CTX)).toMatchObject({ from: '2026-01-01', to: '2026-01-31' });
    expect(comparisonRange(month(), 'none', TODAY, CTX)).toBeNull();
    expect(comparisonRange(month(), 'custom', TODAY, CTX, { from: '2026-05-01', to: '2026-05-31' })).toMatchObject({ from: '2026-05-01', to: '2026-05-31' });
    expect(monthsIn('2027-01-20', '2027-03-02')).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(lastMonths(TODAY, 3)).toEqual(['2027-01', '2027-02', '2027-03']);
  });
});

describe('money flows are kept apart', () => {
  it('separates spending, cash outflows, transfers, debt principal and savings, counting each once', async () => {
    const checking = await account('Checking', 'checking', 500_000);
    const savingsA = await account('Savings A', 'savings', 100_000);
    const savingsB = await account('Savings B', 'savings', 0);
    const card = await account('Card', 'credit_card', 50_000);
    const food = await category('Food');
    await tx({ description: 'Grocer', amountCents: 10_000, accountId: checking.id, categoryId: food.id, date: '2027-03-02' });
    const onCard = await tx({ description: 'Shoes', amountCents: 6_000, accountId: card.id, categoryId: food.id, date: '2027-03-03' });
    await tx({ description: 'Shoes refund', amountCents: 2_000, kind: 'refund', refundOfId: onCard.id, accountId: card.id, date: '2027-03-05' });
    await tx({ description: 'To savings', amountCents: 30_000, kind: 'transfer', accountId: checking.id, transferAccountId: savingsA.id, date: '2027-03-04' });
    await tx({ description: 'Between savings', amountCents: 50_000, kind: 'transfer', accountId: savingsA.id, transferAccountId: savingsB.id, date: '2027-03-06' });
    await tx({ description: 'Card payment', amountCents: 20_000, kind: 'transfer', accountId: checking.id, transferAccountId: card.id, date: '2027-03-07' });
    await tx({ description: 'Pay', amountCents: 200_000, kind: 'income', accountId: checking.id, date: '2027-03-01' });
    const goal = await repo('goals').create({ name: 'Trip', goalType: 'vacation', targetCents: 100_000, savedCents: 30_000 } as never);
    const goal2 = await repo('goals').create({ name: 'Car', goalType: 'custom', targetCents: 100_000, savedCents: 0 } as never);
    await repo('goalContributions').create({ goalId: goal.id, date: '2027-03-04', amountCents: 30_000, kind: 'regular', effectCents: 30_000 } as never);
    // A move between goals is not new saving.
    await repo('goalContributions').create({ goalId: goal.id, date: '2027-03-08', amountCents: 5_000, kind: 'reallocation_out', effectCents: -5_000 } as never);
    await repo('goalContributions').create({ goalId: goal2.id, date: '2027-03-08', amountCents: 5_000, kind: 'reallocation_in', effectCents: 5_000 } as never);

    const f = moneyFlows(await loadFinanceData(), '2027-03-01', '2027-03-31');
    expect(f.spendingCents).toBe(14_000); // 100 + 60 - 20
    expect(f.refundsCents).toBe(2_000);
    expect(f.internalTransfersCents).toBe(80_000); // checking→savings and savings→savings, neither is spending
    expect(f.debtPrincipalCents).toBe(20_000);
    expect(f.cashOutflowsCents).toBe(30_000); // grocer + card payment from checking
    expect(f.savingsContributionsCents).toBe(30_000);
    expect(f.savingsWithdrawalsCents).toBe(0);

    // Limiting to the card account leaves out what happened only in checking.
    const scoped = moneyFlows(await loadFinanceData(), '2027-03-01', '2027-03-31', scopeFrom({ accountIds: [card.id], excludedAccounts: [], categoryIds: [] }));
    expect(scoped.spendingCents).toBe(4_000);
    expect(scoped.internalTransfersCents).toBe(0);
  });

  it('does not count a debt payment twice when a debt entry and its transaction both exist', async () => {
    const checking = await account('Checking', 'checking', 500_000);
    const debt = await repo('debts').create({ name: 'Loan', debtType: 'personal_loan', balanceCents: 100_000, startingBalanceCents: 100_000, minimumPaymentCents: 10_000, aprBps: 1000 } as never);
    const t = await tx({ description: 'Loan payment', amountCents: 10_000, kind: 'expense', linkedTable: 'debts', linkedId: debt.id, interestCents: 1_000, accountId: checking.id, date: '2027-03-10' });
    await repo('debtPayments').create({ debtId: debt.id, date: '2027-03-10', amountCents: 10_000, kind: 'minimum', effectCents: -9_000, principalCents: 9_000, interestCents: 1_000, feeCents: 0, transactionId: t.id } as never);
    const f = moneyFlows(await loadFinanceData(), '2027-03-01', '2027-03-31');
    expect(f.debtPrincipalCents).toBe(9_000);
    expect(f.debtInterestCents).toBe(1_000);
    expect(f.spendingCents).toBe(1_000); // only the interest is spending
  });
});

describe('income report', () => {
  it('counts earned income only, and lists reimbursements, borrowed money, refunds and transfers apart', async () => {
    const checking = await account('Checking', 'checking', 0);
    const savings = await account('Savings', 'savings', 0);
    const src = await repo('incomeSources').create({ name: 'Job', amountCents: 150_000, isVariableAmount: false, frequency: 'monthly', nextPayDate: '2027-03-01', incomeType: 'employment' } as never);
    const gig = await repo('incomeSources').create({ name: 'Gigs', amountCents: 0, isVariableAmount: true, frequency: 'monthly', nextPayDate: '2027-03-01', irregular: true, incomeType: 'self_employment' } as never);
    await tx({ description: 'Pay', amountCents: 150_000, kind: 'income', linkedTable: 'incomeSources', linkedId: src.id, accountId: checking.id, date: '2027-03-01' });
    await tx({ description: 'Gig', amountCents: 20_000, kind: 'income', linkedTable: 'incomeSources', linkedId: gig.id, accountId: checking.id, date: '2027-03-05' });
    const expense = await tx({ description: 'Work travel back', amountCents: 8_000, kind: 'income', accountId: checking.id, date: '2027-03-06' });
    await setIncomeType(expense.id, 'reimbursement');
    await tx({ description: 'Loan from family', amountCents: 50_000, kind: 'income', incomeType: 'borrowed', accountId: checking.id, date: '2027-03-07' });
    await tx({ description: 'Still pending', amountCents: 5_000, kind: 'income', status: 'pending', accountId: checking.id, date: '2027-03-08' });
    await tx({ description: 'Refund', amountCents: 3_000, kind: 'refund', accountId: checking.id, date: '2027-03-09' });
    await tx({ description: 'Move', amountCents: 10_000, kind: 'transfer', accountId: checking.id, transferAccountId: savings.id, date: '2027-03-09' });

    const r = incomeReport(await loadFinanceData(), month(), TODAY);
    expect(r.receivedCents).toBe(170_000);
    expect(r.pendingCents).toBe(5_000);
    expect(r.regular.cents).toBe(150_000);
    expect(r.irregular.cents).toBe(20_000);
    expect(r.bySource.map((b) => b.label)).toEqual(['Job', 'Gigs']);
    const not = Object.fromEntries(r.notIncome.map((n) => [n.key, n.cents]));
    expect(not).toMatchObject({ reimbursement: 8_000, borrowed: 50_000, refund: 3_000, transfer: 10_000 });
    expect(r.expectedCents).toBeGreaterThanOrEqual(150_000);
    expect(r.trend).toHaveLength(12);
    await expect(setIncomeType((await tx({ kind: 'expense' })).id, 'gift')).rejects.toThrow(/Only money received/);
  });
});

describe('spending report', () => {
  it('groups by category, subcategory, merchant and account, with the transactions behind each figure', async () => {
    const checking = await account('Checking', 'checking', 100_000);
    const card = await account('Card', 'credit_card', 0);
    const food = await category('Food', { isEssential: true });
    const takeout = await category('Takeout', { parentId: null });
    const sub = await category('Groceries', { parentId: food.id });
    const a = await tx({ description: 'Grocer', amountCents: 5_000, accountId: checking.id, categoryId: food.id, subcategoryId: sub.id, date: '2027-03-02' });
    await tx({ description: 'GROCER ', amountCents: 7_000, accountId: checking.id, categoryId: food.id, date: '2027-03-09' });
    await tx({ description: 'Pizza', amountCents: 3_000, accountId: card.id, categoryId: takeout.id, necessity: 'discretionary', planned: 'unplanned', date: '2027-03-10' });
    await tx({ description: 'Old', amountCents: 9_999, accountId: checking.id, categoryId: food.id, date: '2027-02-10' });

    const r = spendingReport(await loadFinanceData(), month(), TODAY);
    expect(r.totalCents).toBe(15_000);
    expect(r.byCategory[0]).toMatchObject({ label: 'Food', cents: 12_000, count: 2 });
    expect(r.byCategory[0].children?.[0]).toMatchObject({ label: 'Groceries', cents: 5_000, ids: [a.id] });
    expect(r.byMerchant[0]).toMatchObject({ cents: 12_000, count: 2 });
    expect(r.byAccount.map((b) => b.label)).toEqual(['Checking', 'Card']);
    expect(r.necessity.find((b) => b.key === 'essential')?.cents).toBe(12_000);
    expect(r.planned.find((b) => b.key === 'unplanned')?.cents).toBe(3_000);
    expect(r.largest[0]).toMatchObject({ description: 'GROCER ', cents: 7_000 });
    expect(r.averageDailyCents).toBe(1_000); // 15,000 over 15 days so far
    expect(r.trend.find((t) => t.month === '2027-02')?.cents).toBe(9_999);

    const excluded = spendingReport(await loadFinanceData(), month(), TODAY, scopeFrom({ accountIds: [], excludedAccounts: [card.id], categoryIds: [] }));
    expect(excluded.totalCents).toBe(12_000);
    const onlyFood = spendingReport(await loadFinanceData(), month(), TODAY, scopeFrom({ accountIds: [], excludedAccounts: [], categoryIds: [takeout.id] }));
    expect(onlyFood.totalCents).toBe(3_000);
  });
});

describe('budget performance', () => {
  async function overBudgetHistory() {
    const cat = await category('Dining', { budgetCents: 10_000, budgetPeriod: 'monthly' });
    await db.categories.update(cat.id, { createdAt: '2026-06-01T12:00:00.000Z' });
    for (const m of ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02']) await tx({ description: 'Dinner', amountCents: m < '2026-12' ? 9_000 : 15_000, categoryId: cat.id, date: `${m}-12` });
    await tx({ description: 'Dinner', amountCents: 4_000, categoryId: cat.id, date: '2027-03-03' });
    return cat;
  }

  it('shows budgeted against actual, history, and a recurring difference with a suggestion', async () => {
    const cat = await overBudgetHistory();
    const r = budgetReport(await loadFinanceData(), month(), TODAY, SUM);
    expect(r.lines).toHaveLength(1);
    const line = r.lines[0];
    expect(line.status).toMatchObject({ budgetedCents: 10_000, actualCents: 4_000, remainingCents: 6_000 });
    expect(line.history.map((h) => h.label)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
    expect(line.overCount).toBe(3);
    expect(line.pattern).toBe('often_over');
    expect(line.suggestionCents).toBe(12_000); // the median of what was spent, rounded to $5
    // The suggestion is not applied by itself.
    expect((await db.categories.get(cat.id))!.budgetCents).toBe(10_000);
  });

  it('changes the budget from now on only when asked, keeping what past months had', async () => {
    const cat = await overBudgetHistory();
    await applyBudgetSuggestion(cat.id, 12_000, SUM);
    expect((await db.categories.get(cat.id))!.budgetCents).toBe(12_000);
    const r = budgetReport(await loadFinanceData(), month(), TODAY, SUM);
    expect(r.lines[0].status.budgetedCents).toBe(12_000);
    // Six earlier months were saved before the change, so their history still shows $100.
    expect(r.lines[0].history.every((h) => h.fromSnapshot && h.budgetedCents === 10_000)).toBe(true);
    await expect(applyBudgetSuggestion(cat.id, 0, SUM)).rejects.toThrow(/greater than zero/);
  });
});

describe('subscription report', () => {
  it('keeps estimated savings apart from verified savings', async () => {
    await repo('subscriptions').create({ name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2027-03-20', status: 'active' } as never);
    await repo('subscriptions').create({ name: 'Video', amountCents: 2_000, frequency: 'monthly', nextRenewalDate: '2027-03-25', status: 'considering' } as never);
    await repo('subscriptions').create({ name: 'Gym', amountCents: 3_000, frequency: 'monthly', nextRenewalDate: '2027-01-05', status: 'cancelled', cancelledOn: '2027-01-01', lastChargeDate: '2026-12-05' } as never);
    const r = subscriptionReport(await loadFinanceData(), month(), TODAY);
    expect(r.monthlyCents).toBe(3_000); // active and considering still charge
    expect(r.potentialCents).toBe(24_000); // twelve Video charges: an estimate
    expect(r.verifiedCents).toBe(9_000); // Jan, Feb and Mar Gym charges did not happen
    expect(r.canceled.map((c) => c.sub.name)).toEqual(['Gym']);
    expect(r.upcoming.map((u) => u.sub.name)).toContain('Music');
  });
});

describe('debt report', () => {
  it('tells payments apart from the change in what is owed', async () => {
    const debt = await repo('debts').create({ name: 'Card', debtType: 'credit_card', balanceCents: 100_000, startingBalanceCents: 100_000, minimumPaymentCents: 5_000, aprBps: 2000 } as never);
    await repo('debtPayments').create({ debtId: debt.id, date: '2027-03-05', amountCents: 10_000, kind: 'minimum', effectCents: -10_000, principalCents: 8_000, interestCents: 2_000, feeCents: 0 } as never);
    await repo('debtPayments').create({ debtId: debt.id, date: '2027-03-06', amountCents: 4_000, kind: 'charge', effectCents: 4_000 } as never);
    await repo('debtPayments').create({ debtId: debt.id, date: '2027-03-07', amountCents: 1_500, kind: 'interest_charge', effectCents: 1_500 } as never);
    const r = debtReport(await loadFinanceData(), month(), TODAY);
    expect(r.paymentsCents).toBe(10_000);
    expect(r.principalCents).toBe(8_000);
    expect(r.interestCents).toBe(2_000);
    expect(r.newDebtCents).toBe(4_000);
    expect(r.chargedCents).toBe(1_500);
    expect(r.balanceChangeCents).toBe(-4_500); // −10,000 + 4,000 + 1,500
    expect(r.lines[0].name).toBe('Card');
  });
});

describe('savings report', () => {
  it('counts contributions and withdrawals, not moves between goals or savings accounts', async () => {
    const goal = await repo('goals').create({ name: 'Emergency', goalType: 'emergency', targetCents: 300_000, savedCents: 40_000 } as never);
    await repo('goalContributions').create({ goalId: goal.id, date: '2027-03-02', amountCents: 50_000, kind: 'regular', effectCents: 50_000 } as never);
    await repo('goalContributions').create({ goalId: goal.id, date: '2027-03-09', amountCents: 10_000, kind: 'withdrawal', effectCents: -10_000 } as never);
    await repo('goalContributions').create({ goalId: goal.id, date: '2027-03-10', amountCents: 7_000, kind: 'reallocation_in', effectCents: 7_000 } as never);
    const r = savingsReport(await loadFinanceData(), month(), TODAY);
    expect(r).toMatchObject({ contributionsCents: 50_000, withdrawalsCents: 10_000, netCents: 40_000 });
    expect(r.emergency?.name).toBe('Emergency');
    expect(r.trend.find((t) => t.month === '2027-03')?.cents).toBe(40_000);
  });
});

describe('net worth report', () => {
  it('lists balances that may be out of date and accounts with no balance', async () => {
    await account('Checking', 'checking', 100_000);
    await account('Old savings', 'savings', 50_000, { balanceAsOf: '2026-10-01' });
    await account('Not finished', 'savings', null as never);
    await account('Card', 'credit_card', 30_000);
    const r = netWorthReport(await loadFinanceData(), month(), TODAY);
    expect(r).toMatchObject({ assetsCents: 150_000, liabilitiesCents: 30_000, netCents: 120_000, liquidCents: 150_000 });
    expect(r.stale.map((s) => s.name)).toEqual(['Old savings']);
    expect(r.unknown.map((s) => s.name)).toEqual(['Not finished']);
    expect(r.history).toHaveLength(12);
    expect(r.history[r.history.length - 1].month).toBe('2027-03');
  });
});

describe('insights', () => {
  it('flags possible duplicates for review and verified price increases, each with its records', async () => {
    const checking = await account('Checking', 'checking', 100_000);
    const a = await tx({ description: 'Coffee Shop', amountCents: 450, accountId: checking.id, date: '2027-03-10' });
    const b = await tx({ description: 'COFFEE SHOP', amountCents: 450, accountId: checking.id, date: '2027-03-11' });
    await tx({ description: 'Coffee Shop', amountCents: 450, accountId: checking.id, date: '2027-03-01' }); // too far apart
    const sub = await repo('subscriptions').create({ name: 'Music', amountCents: 1_200, frequency: 'monthly', nextRenewalDate: '2027-03-20', status: 'active' } as never);
    await repo('subscriptionPrices').create({ subscriptionId: sub.id, effectiveDate: '2026-06-01', amountCents: 1_000 } as never);
    await repo('subscriptionPrices').create({ subscriptionId: sub.id, effectiveDate: '2027-02-01', amountCents: 1_200 } as never);

    const list = generateInsights(await loadFinanceData(), TODAY, { weekStartsOn: 1, warnAtBps: 8000, money });
    const dup = list.find((i) => i.kind === 'possible_duplicate')!;
    expect(dup.confidence).toBe('possible');
    expect(dup.evidence.map((e) => e.id).sort()).toEqual([a.id, b.id].sort());
    const up = list.find((i) => i.kind === 'recurring_increase')!;
    expect(up.confidence).toBe('verified');
    expect(up.detail).toContain('$10.00');
    expect(up.evidence.length).toBeGreaterThan(0);
    for (const i of list) {
      expect(i.evidence.length).toBeGreaterThan(0);
      expect(`${i.title} ${i.detail}`).not.toMatch(/\b(bad|fail|failed|should have|wasted|irresponsible|careless|shame)\b/i);
    }

    // Hidden insights stay hidden; the choice is kept.
    await setInsightStatus(dup, 'dismissed', TODAY);
    const states = (await loadFinanceData()).insightStates;
    expect(withStates(list, states).some((i) => i.key === dup.key)).toBe(false);
    expect(withStates(list, states, true).find((i) => i.key === dup.key)?.status).toBe('dismissed');
  });

  it('notes wins: steady saving, lower discretionary spending', async () => {
    const goal = await repo('goals').create({ name: 'Trip', goalType: 'vacation', targetCents: 300_000, savedCents: 0 } as never);
    for (const m of ['2026-12', '2027-01', '2027-02']) await repo('goalContributions').create({ goalId: goal.id, date: `${m}-05`, amountCents: 5_000, kind: 'regular', effectCents: 5_000 } as never);
    for (const [m, c] of [['2026-11', 20_000], ['2026-12', 20_000], ['2027-01', 20_000], ['2027-02', 10_000]] as const) await tx({ description: 'Fun', amountCents: c, necessity: 'discretionary', date: `${m}-10` });
    const list = generateInsights(await loadFinanceData(), TODAY, { weekStartsOn: 1, warnAtBps: 8000, money });
    expect(list.find((i) => i.kind === 'savings_consistency')).toMatchObject({ tone: 'win', confidence: 'verified' });
    expect(list.find((i) => i.kind === 'discretionary_down')).toMatchObject({ tone: 'win' });
  });
});

describe('monthly review', () => {
  it('saves progress, resumes, and keeps a completed review as a record', async () => {
    await account('Checking', 'checking', 100_000);
    await tx({ description: 'Pay', amountCents: 200_000, kind: 'income', date: '2027-02-01' });
    await tx({ description: 'Shop', amountCents: 30_000, date: '2027-02-03' });
    expect(suggestedReviewMonth([], TODAY)).toBe('2027-02');
    await saveReview('2027-02', { step: 2, done: ['income', 'reconcile'], stepNotes: { reconcile: 'All matched' } });
    let r = (await db.monthlyReviews.where('month').equals('2027-02').first())!;
    expect(r).toMatchObject({ step: 2, done: ['reconcile', 'income'], completedAt: null });
    await saveReview('2027-02', { accomplishments: ['Paid rent on time', '  '], improvement: 'Cook more', reflection: 'Calm month' });
    r = (await db.monthlyReviews.where('month').equals('2027-02').first())!;
    expect(r.accomplishments).toEqual(['Paid rent on time']);
    expect(r.step).toBe(2);
    const done = await completeReview('2027-02', SUM);
    expect(done.summary).toMatchObject({ incomeCents: 200_000, spendingCents: 30_000 });
    expect(done.done).toHaveLength(REVIEW_STEPS.length);
    // Later changes to the ledger do not change the kept record.
    await tx({ description: 'Late entry', amountCents: 5_000, date: '2027-02-20' });
    expect((await db.monthlyReviews.get(done.id))!.summary?.spendingCents).toBe(30_000);
    await expect(saveReview('2027-02', { reflection: 'Edit' })).rejects.toThrow(/complete/);
    expect(suggestedReviewMonth((await loadFinanceData()).monthlyReviews, TODAY)).toBe('2027-03');
    await expect(saveReview('2027-13', {})).rejects.toThrow(/month/);
  });

  it('lists what each step has to look at, from the records', async () => {
    await account('Old', 'checking', 1_000, { balanceAsOf: '2026-12-01' });
    const checks = reviewChecks(await loadFinanceData(), '2027-03', TODAY, { ...CTX, warnAtBps: 8000 }, money);
    expect(checks.reconcile[0]).toMatchObject({ tone: 'look' });
    expect(checks.reconcile[0].text).toContain('Old');
    expect(Object.keys(checks)).toEqual(REVIEW_STEPS.map((s) => s.id));
  });
});

describe('habits', () => {
  it('shows consistency without resetting what was done after a missed period', async () => {
    // Logged in two weeks, then nothing for a while.
    await tx({ description: 'A' });
    await db.transactions.toCollection().modify({ createdAt: '2027-02-01T10:00:00.000Z' });
    await tx({ description: 'B' });
    await db.transactions.filter((t) => t.description === 'B').modify({ createdAt: '2027-02-08T10:00:00.000Z' });
    const v = habitView(await loadFinanceData(), 'logging', TODAY, 1);
    expect(v.periods).toHaveLength(12);
    expect(v.doneCount).toBe(2);
    expect(v.totalDone).toBe(2);
    expect(v.doneThisPeriod).toBe(false);
    expect(v.canMark).toBe(true);

    await markHabit('weekly_review', '2027-03-15', TODAY);
    await markHabit('weekly_review', '2027-03-15', TODAY); // once per period
    let w = habitView(await loadFinanceData(), 'weekly_review', TODAY, 1);
    expect(w).toMatchObject({ doneThisPeriod: true, totalDone: 1 });
    expect((await db.habitEntries.toArray()).length).toBe(1);
    await unmarkHabit('weekly_review', '2027-03-15');
    w = habitView(await loadFinanceData(), 'weekly_review', TODAY, 1);
    expect(w.doneThisPeriod).toBe(false);
  });
});

describe('snapshots, saved reports and exports', () => {
  it('keeps last month as it was and refreshes this month', async () => {
    await account('Checking', 'checking', 100_000);
    expect(await refreshSnapshots(SUM)).toEqual({ created: 2, updated: 0 });
    const feb = (await db.reportSnapshots.where('month').equals('2027-02').first())!;
    await tx({ description: 'Late Feb entry', amountCents: 5_000, date: '2027-02-10' });
    await tx({ description: 'March', amountCents: 2_000, date: '2027-03-10' });
    expect(await refreshSnapshots(SUM)).toEqual({ created: 0, updated: 1 });
    expect((await db.reportSnapshots.get(feb.id))!.spendingCents).toBe(feb.spendingCents);
    expect((await db.reportSnapshots.where('month').equals('2027-03').first())!.spendingCents).toBe(2_000);
    expect(await refreshSnapshots(SUM)).toEqual({ created: 0, updated: 0 });
  });

  it('saves report layouts with unique names', async () => {
    const config = { ...DEFAULT_SETTINGS.reports, period: 'quarter' as const };
    const v = await saveReportView('Quarterly', config);
    await expect(saveReportView('quarterly', config)).rejects.toThrow(/already called/);
    expect((await db.reportViews.get(v.id))!.config.period).toBe('quarter');
    await deleteReportView(v.id);
    expect((await db.reportViews.get(v.id))!.archived).toBe(1);
    await saveReportView('Quarterly', config);
  });

  it('exports the same figures as CSV and PDF, safely', async () => {
    const checking = await account('Checking', 'checking', 100_000);
    await tx({ description: '=HYPERLINK("x")', amountCents: 12_345, accountId: checking.id, date: '2027-03-02' });
    const data = await loadFinanceData();
    const bundle = buildReports(data, DEFAULT_SETTINGS.reports, { today: TODAY, weekStartsOn: 1, warnAtBps: 8000, money });
    const doc = reportDocument(bundle, { sections: DEFAULT_SETTINGS.reports.sectionOrder, hidden: ['subscriptions'], money });
    expect(doc.sections.map((s) => s.id)).not.toContain('subscriptions');
    const csv = reportCsv(doc);
    expect(csv.split('\r\n')[0]).toBe('Section,Item,Value');
    expect(csv).toContain('Spending (purchases less refunds),123.45');
    expect(csv).toContain('HYPERLINK');
    // No cell starts with a formula character.
    expect(csv.split('\r\n').flatMap((l) => l.split(',')).some((c) => /^"?[=+@]/.test(c))).toBe(false);
    expect(csv).toContain('not finished');
    const pdf = buildPdf(reportPdfLines(doc, money), { title: doc.title });
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('$123.45');
    expect(pdfSafe('It’s — “ok” → done…')).toBe('It\'s - "ok" -> done...');
  });

  it('builds a short summary with one next step and neutral wording', async () => {
    const checking = await account('Checking', 'checking', 100_000);
    await tx({ description: 'Coffee', amountCents: 450, accountId: checking.id, date: '2027-03-10' });
    await tx({ description: 'Coffee', amountCents: 450, accountId: checking.id, date: '2027-03-10' });
    const data = await loadFinanceData();
    const b = buildReports(data, DEFAULT_SETTINGS.reports, { today: TODAY, weekStartsOn: 1, warnAtBps: 8000, money });
    const s = simpleSummary({ data, range: b.range, today: TODAY, income: b.income, spending: b.spending, budgets: b.budgets, insights: b.insights, reviews: [], money });
    expect(s.wentWell.length).toBeLessThanOrEqual(3);
    expect(s.needsAttention.length).toBeLessThanOrEqual(3);
    expect(s.next?.title).toMatch(/duplicate/);
    expect(changeText(12_000, 10_000, money)).toBe('$20.00 more (20%)');
    expect(changeText(10_000, 10_000, money)).toBe('the same as before');
  });

  it('handles an empty database without errors', async () => {
    const b = buildReports(await loadFinanceData(), DEFAULT_SETTINGS.reports, { today: TODAY, weekStartsOn: 1, warnAtBps: 8000, money });
    expect(b.spending.totalCents).toBe(0);
    expect(b.netWorth.netCents).toBe(0);
    expect(b.insights).toEqual([]);
    expect(await refreshSnapshots(SUM)).toEqual({ created: 0, updated: 0 });
  });
});
