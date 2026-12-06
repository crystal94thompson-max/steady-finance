// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import { getSettings, updateSettings } from '../db/settings';
import type { Account, Goal, IncomeSource } from '../db/types';
import { resetDb } from '../test/resetDb';
import { DuplicateError, addSavingsContribution, undoAction } from './actions';
import { suggestAllocations } from './allocations';
import { loadFinanceData } from './data';
import { findPaycheck } from './income';
import { currentBalance } from './ledger';
import { buildPriorities } from './priorities';
import { savingsEvents, savingsReport } from './savingsReminders';
import {
  addSuggestedGoalMilestones, closeSinkingRound, completeChallengeSlot, createChallenge, reallocateBetweenGoals, recordGoalEntry, reverseGoalEntry, saveGoal, saveSavingsRule,
  setChallengeStatus, setGoalStatus, undoChallengeSlot,
} from './savingsActions';
import {
  challengeTotal, challengeViews, CHALLENGE_PRESETS, essentialCosts, goalMilestoneStates, goalViews, growthSeries, monthlyPlanCents, monthsCovered, oneAtATime, paydaysBefore,
  roundUpCandidates, savingsFunding, savingsOverview, simulateSavings,
} from './savingsMath';

const TODAY = '2027-01-04';

async function account(name: string, type: Account['type'], opening: number): Promise<Account> {
  return repo('accounts').create({ name, type, openingBalanceCents: opening, openingDate: '2026-12-01', includeInNetWorth: true } as never);
}
async function job(over: Partial<IncomeSource> = {}): Promise<IncomeSource> {
  return repo('incomeSources').create({ name: 'Job', amountCents: 300_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2027-01-08', incomeType: 'employment', ...over } as never);
}
async function goal(over: Partial<Parameters<typeof saveGoal>[0]> = {}): Promise<Goal> {
  return (await saveGoal({ name: 'Trip', goalType: 'vacation', targetCents: 100_000, savedCents: 0, ...over })).goal;
}
const getGoal = async (id: string) => (await db.goals.get(id))!;
const viewOf = async (id: string, today = TODAY) => goalViews(await loadFinanceData(), today).find((v) => v.goal.id === id)!;

beforeEach(resetDb);

describe('goal calculations', () => {
  it('works out remaining, progress, totals, averages, required amounts and the estimate', async () => {
    const g = await goal({ savedCents: 20_000, targetDate: '2027-07-04', contributionCents: 10_000, contributionFrequency: 'monthly' });
    expect(g).toMatchObject({ startingCents: 20_000, status: 'active', monthlyContributionCents: 10_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2027-01-02', amountCents: 10_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'bonus', date: '2027-01-03', amountCents: 5_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'withdrawal', date: '2027-01-03', amountCents: 3_000 });
    const v = await viewOf(g.id);
    expect(v).toMatchObject({ savedCents: 32_000, remainingCents: 68_000, contributedCents: 15_000, withdrawnCents: 3_000, contributionCount: 2, averageCents: 7_500, monthlyPlanCents: 10_000 });
    expect(v.share).toBeCloseTo(0.32);
    expect(v.monthsLeft).toBe(6);
    expect(v.requiredMonthlyCents).toBe(11_334);
    expect(v.estimateDate).toBe('2027-08-04');
    expect(v.estimateBasis).toBe('plan');
    // A bigger target changes every figure at once.
    await saveGoal({ name: 'Trip', goalType: 'vacation', targetCents: 132_000, targetDate: '2027-07-04', contributionCents: 10_000, contributionFrequency: 'monthly' }, g.id);
    expect((await viewOf(g.id)).remainingCents).toBe(100_000);
    expect((await viewOf(g.id)).estimateDate).toBe('2027-11-04');
  });

  it('turns a per-paycheck plan into a monthly amount and counts paychecks before a date', async () => {
    const src = await job();
    const data = await loadFinanceData();
    expect(monthlyPlanCents({ contributionCents: 10_000, contributionFrequency: 'per_paycheck', incomeSourceId: src.id, monthlyContributionCents: null }, data.incomeSources)).toBe(21_667);
    expect(monthlyPlanCents({ contributionCents: 5_000, contributionFrequency: 'weekly', incomeSourceId: null, monthlyContributionCents: null }, [])).toBe(21_667);
    expect(paydaysBefore(data, null, TODAY, '2027-03-05')).toEqual(['2027-01-08', '2027-01-22', '2027-02-05', '2027-02-19']);
    expect(paydaysBefore(data, src.id, TODAY, '2027-01-08')).toEqual([]);
  });

  it('pace: on pace when saved is at least where even saving would be', async () => {
    const g = await goal({ targetDate: '2027-12-31' });
    await db.goals.update(g.id, { createdAt: '2027-01-01T00:00:00.000Z' });
    expect((await viewOf(g.id, '2027-07-01')).pace).toBe('needs_more');
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2027-01-02', amountCents: 60_000 });
    expect((await viewOf(g.id, '2027-07-01')).pace).toBe('on_pace');
    expect((await viewOf(g.id, '2028-01-05')).pace).toBe('past_date');
  });
});

describe('contributions, transfers and withdrawals', () => {
  it('records a transfer from checking into the savings account, and reversing removes it', async () => {
    const checking = await account('Checking', 'checking', 200_000);
    const savings = await account('Savings', 'savings', 50_000);
    const g = await goal({ accountId: savings.id });
    const res = await recordGoalEntry({ goalId: g.id, kind: 'regular', date: TODAY, amountCents: 25_000, method: 'transfer', accountId: checking.id });
    expect(res.entry).toMatchObject({ method: 'transfer', createdTransaction: true, effectCents: 25_000, cycle: 1 });
    let data = await loadFinanceData();
    const bal = (a: Account) => currentBalance(data.accounts.find((x) => x.id === a.id)!, data.transactions);
    expect(bal(checking)).toBe(175_000);
    expect(bal(savings)).toBe(75_000);
    expect((await getGoal(g.id)).savedCents).toBe(25_000);
    await reverseGoalEntry(res.entry.id);
    data = await loadFinanceData();
    expect(bal(checking)).toBe(200_000);
    expect(data.transactions.filter((t) => !t.archived)).toHaveLength(0);
    expect((await getGoal(g.id)).savedCents).toBe(0);
    // The reversed entry stays in the history.
    expect((await db.goalContributions.get(res.entry.id))?.archived).toBe(1);
  });

  it('assigning money already in the account records no transaction (an allocation is not a transfer)', async () => {
    const savings = await account('Savings', 'savings', 50_000);
    const g = await goal({ accountId: savings.id });
    const res = await recordGoalEntry({ goalId: g.id, kind: 'regular', date: TODAY, amountCents: 20_000, method: 'transfer', accountId: savings.id });
    expect(res.entry).toMatchObject({ method: 'assigned', transactionId: null });
    expect(await db.transactions.count()).toBe(0);
  });

  it('links an entry already in your accounts once, and refuses a second link', async () => {
    const checking = await account('Checking', 'checking', 200_000);
    const savings = await account('Savings', 'savings', 0);
    const t = await repo('transactions').create({ date: TODAY, description: 'To savings', amountCents: 15_000, kind: 'transfer', accountId: checking.id, transferAccountId: savings.id, status: 'cleared' } as never);
    const a = await goal({ accountId: savings.id });
    const b = await goal({ name: 'Car', goalType: 'vehicle', accountId: savings.id });
    await recordGoalEntry({ goalId: a.id, kind: 'regular', date: TODAY, amountCents: 15_000, linkTransactionId: t.id });
    expect(await db.transactions.count()).toBe(1);
    expect((await db.transactions.get(t.id))).toMatchObject({ linkedTable: 'goals', linkedId: a.id });
    const err = await recordGoalEntry({ goalId: b.id, kind: 'regular', date: TODAY, amountCents: 15_000, linkTransactionId: t.id }).catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateError);
    expect((err as DuplicateError).canOverride).toBe(false);
    await expect(recordGoalEntry({ goalId: b.id, kind: 'regular', date: TODAY, amountCents: 9_999, linkTransactionId: t.id })).rejects.toThrow();
  });

  it('catches the same contribution twice and allows it when you say so', async () => {
    const g = await goal();
    await addSavingsContribution({ goalId: g.id, date: TODAY, amountCents: 5_000 });
    const err = await addSavingsContribution({ goalId: g.id, date: TODAY, amountCents: 5_000 }).catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateError);
    expect((err as DuplicateError).canOverride).toBe(true);
    await addSavingsContribution({ goalId: g.id, date: TODAY, amountCents: 5_000, allowDuplicate: true });
    expect((await getGoal(g.id)).savedCents).toBe(10_000);
    // A withdrawal of the same amount on the same day is a different entry, not a duplicate.
    await recordGoalEntry({ goalId: g.id, kind: 'withdrawal', date: TODAY, amountCents: 5_000 });
    expect((await getGoal(g.id)).savedCents).toBe(5_000);
  });

  it('never takes out more than is saved; reaching the target marks it reached and a withdrawal reopens it, milestones stay', async () => {
    const g = await goal({ targetCents: 50_000 });
    await addSuggestedGoalMilestones(g.id);
    await expect(recordGoalEntry({ goalId: g.id, kind: 'withdrawal', date: TODAY, amountCents: 1 })).rejects.toThrow(/Only/);
    const res = await recordGoalEntry({ goalId: g.id, kind: 'regular', date: TODAY, amountCents: 50_000 });
    expect(res.milestones.map((m) => m.label)).toEqual(expect.arrayContaining(['25% of Trip', '50% of Trip', '75% of Trip', 'Trip reached']));
    expect(await getGoal(g.id)).toMatchObject({ status: 'completed', completedAt: TODAY });
    await recordGoalEntry({ goalId: g.id, kind: 'withdrawal', date: '2027-01-05', amountCents: 40_000 });
    expect(await getGoal(g.id)).toMatchObject({ status: 'active', completedAt: TODAY, savedCents: 10_000 });
    const data = await loadFinanceData();
    const states = goalMilestoneStates(data.goalMilestones, goalViews(data, TODAY));
    expect(states.every((s) => s.reached)).toBe(true);
  });

  it('moves money between goals as one entry each way, and reverses both together', async () => {
    const a = await goal({ savedCents: 30_000 });
    const b = await goal({ name: 'Gifts', goalType: 'gifts' });
    const undo = await reallocateBetweenGoals({ fromGoalId: a.id, toGoalId: b.id, amountCents: 10_000, date: TODAY });
    expect((await getGoal(a.id)).savedCents).toBe(20_000);
    expect((await getGoal(b.id)).savedCents).toBe(10_000);
    const entries = (await db.goalContributions.toArray()).filter((e) => !e.archived);
    expect(entries.map((e) => e.kind).sort()).toEqual(['reallocation_in', 'reallocation_out']);
    await reverseGoalEntry(entries[0].id);
    expect((await getGoal(a.id)).savedCents).toBe(30_000);
    expect((await getGoal(b.id)).savedCents).toBe(0);
    expect(undo.created.length).toBeGreaterThan(0);
  });

  it('pausing keeps everything and leaves the goal out of planning', async () => {
    await job();
    const g = await goal({ contributionCents: 5_000, contributionFrequency: 'per_paycheck' });
    await addSavingsContribution({ goalId: g.id, date: TODAY, amountCents: 5_000 });
    await setGoalStatus(g.id, 'paused');
    const data = await loadFinanceData();
    const s = suggestAllocations(data, findPaycheck(data, `${data.incomeSources[0].id}:2027-01-08`)!, TODAY);
    expect(s.lines.some((l) => l.targetId === g.id)).toBe(false);
    expect((await getGoal(g.id)).savedCents).toBe(5_000);
  });
});

describe('sinking funds', () => {
  it('works out the amount from each paycheck to be ready before the due date', async () => {
    const src = await job();
    const g = await goal({ name: 'Car insurance', goalType: 'annual_bills', targetCents: 100_000, targetDate: '2027-03-05', sinkingFund: true, repeatsYearly: true });
    const v = await viewOf(g.id);
    expect(v.paydaysLeft).toBe(4);
    expect(v.requiredPerPaycheckCents).toBe(25_000);
    const data = await loadFinanceData();
    const s = suggestAllocations(data, findPaycheck(data, `${src.id}:2027-01-08`)!, TODAY);
    expect(s.lines.find((l) => l.targetId === g.id)).toMatchObject({ amountCents: 25_000 });
  });

  it('spending on the expense keeps progress; a yearly fund starts its next round and keeps the last as history', async () => {
    const g = await goal({ name: 'Car insurance', goalType: 'annual_bills', targetCents: 100_000, targetDate: '2027-03-05', sinkingFund: true, repeatsYearly: true, savedCents: 105_000 });
    const before = await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2027-01-02', amountCents: 1_000 });
    await closeSinkingRound({ goalId: g.id, date: '2027-03-05', spentCents: 98_000 });
    const after = await getGoal(g.id);
    expect(after).toMatchObject({ cycle: 2, targetDate: '2028-03-05', savedCents: 8_000, spentCents: 0, status: 'active' });
    expect(after.cycles).toEqual([{ cycle: 1, dueDate: '2027-03-05', targetCents: 100_000, fundedCents: 106_000, spentCents: 98_000, closedOn: '2027-03-05' }]);
    // History from the finished round is kept, not reversed.
    await expect(reverseGoalEntry(before.entry.id)).rejects.toThrow(/finished round/);
    const entries = (await db.goalContributions.toArray()).filter((e) => !e.archived);
    expect(entries.find((e) => e.kind === 'expense')).toMatchObject({ amountCents: 98_000, cycle: 1 });
  });

  it('a one-time fund is marked reached when its expense is paid; progress counts what was spent', async () => {
    const g = await goal({ name: 'Laptop', goalType: 'purchase', targetCents: 80_000, targetDate: '2027-02-01', sinkingFund: true, savedCents: 80_000 });
    await closeSinkingRound({ goalId: g.id, date: '2027-02-01', spentCents: 75_000 });
    const v = await viewOf(g.id);
    expect(v).toMatchObject({ status: 'completed', savedCents: 5_000, spentCents: 75_000, progressCents: 80_000, remainingCents: 0 });
  });
});

describe('emergency fund', () => {
  it('counts chosen bills, required debt payments and essential categories, never flexible spending unless chosen', async () => {
    await repo('bills').create({ name: 'Rent', amountCents: 150_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-02-01', autopay: false, isEssential: true } as never);
    const streaming = await repo('bills').create({ name: 'Streaming', amountCents: 1_500, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-02-01', autopay: false, isEssential: false } as never);
    await repo('debts').create({ name: 'Loan', debtType: 'personal', balanceCents: 100_000, minimumPaymentCents: 10_000, nextDueDate: '2027-01-15' } as never);
    await repo('categories').create({ name: 'Groceries', kind: 'expense', isEssential: true, budgetCents: 40_000, budgetPeriod: 'monthly' } as never);
    const fun = await repo('categories').create({ name: 'Fun', kind: 'expense', isEssential: false, budgetCents: 20_000, budgetPeriod: 'monthly' } as never);
    const data = await loadFinanceData();
    const costs = essentialCosts(data, null, TODAY);
    expect(costs).toMatchObject({ billsCents: 150_000, debtsCents: 10_000, categoriesCents: 40_000, totalCents: 200_000 });
    expect(costs.lines.map((l) => l.name)).not.toContain('Streaming');
    expect(costs.lines.map((l) => l.name)).not.toContain('Fun');
    const chosen = essentialCosts(data, { billIds: [streaming.id], includeDebts: false, categoryIds: [fun.id] }, TODAY);
    expect(chosen.totalCents).toBe(21_500);
    expect(monthsCovered(300_000, costs.totalCents)).toBe(1.5);

    const g = await goal({ name: 'Emergency fund', goalType: 'emergency', targetCents: 0, emergencyBasis: 'months', emergencyMonths: 3, savedCents: 300_000 });
    expect((await viewOf(g.id)).targetCents).toBe(600_000);
    // Measured in months it keeps following essential costs, so it is not closed when reached.
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: TODAY, amountCents: 300_000 });
    expect((await getGoal(g.id)).status).toBe('active');
  });
});

describe('the real money behind goals', () => {
  it('goals share one account, are not added as extra money, and a gap is flagged', async () => {
    const savings = await account('Savings', 'savings', 50_000);
    await goal({ accountId: savings.id, savedCents: 40_000 });
    await goal({ name: 'Gifts', goalType: 'gifts', accountId: savings.id, savedCents: 20_000 });
    const f = savingsFunding(await loadFinanceData());
    expect(f.realCents).toBe(50_000);
    expect(f.accounts[0]).toMatchObject({ balanceCents: 50_000, assignedCents: 60_000, overCents: 10_000, unassignedCents: 0 });
    expect(f.overCents).toBe(10_000);
    const views = goalViews(await loadFinanceData(), TODAY);
    expect(savingsOverview(views).savedCents).toBe(60_000);
  });
});

describe('paycheck planner: rules and one goal at a time', () => {
  it('a percentage rule, a fixed rule, and one goal at a time', async () => {
    const src = await job();
    const a = await goal({ name: 'First', targetCents: 20_000 });
    const b = await goal({ name: 'Second', targetCents: 500_000 });
    await saveSavingsRule({ goalId: a.id, kind: 'percent', percentBps: 1_000 });
    await saveSavingsRule({ goalId: b.id, kind: 'fixed', amountCents: 5_000, incomeSourceId: src.id });
    let data = await loadFinanceData();
    const key = `${src.id}:2027-01-08`;
    let lines = suggestAllocations(data, findPaycheck(data, key)!, TODAY).lines.filter((l) => l.group === 'savings');
    // 10% of 3,000.00 is 300.00, capped at the 200.00 the first goal still needs.
    expect(lines.map((l) => [l.label, l.amountCents])).toEqual([['First', 20_000], ['Second', 5_000]]);
    expect(lines[0].reason).toMatch(/10% of each paycheck/);
    await updateSettings({ savings: { fundingMode: 'one' } });
    data = await loadFinanceData();
    lines = suggestAllocations(data, findPaycheck(data, key)!, TODAY, { priorityOrder: (await getSettings()).paycheck.priorityOrder, splitLookaheadDays: 45, savingsMode: 'one' }).lines.filter((l) => l.group === 'savings');
    expect(lines.map((l) => [l.label, l.amountCents])).toEqual([['First', 20_000], ['Second', 5_000]]);
    expect(oneAtATime(30_000, [{ id: 'a', remainingCents: 20_000 }, { id: 'b', remainingCents: 50_000 }])).toEqual(new Map([['a', 20_000], ['b', 10_000]]));
  });
});

describe('savings challenges', () => {
  it('the 100-envelope preset holds $2 to $200, $10,100 in all', () => {
    const p = CHALLENGE_PRESETS.find((x) => x.id === 'env100')!;
    expect(challengeTotal(p)).toBe(1_010_000);
    expect(challengeTotal(CHALLENGE_PRESETS.find((x) => x.id === 'weeks52')!)).toBe(137_800);
  });

  it('records an envelope once, adds it to the goal, can pause and resume, finishes, and undoes', async () => {
    const g = await goal({ targetCents: 1_000_000 });
    const { challenge } = await createChallenge({ name: 'Envelopes', kind: 'envelopes', goalId: g.id, startDate: TODAY, frequency: 'any', slotCount: 3, startCents: 200, incrementCents: 200 });
    // Nothing is recorded until an envelope is marked done.
    expect(await db.goalContributions.count()).toBe(0);
    const r = await completeChallengeSlot({ challengeId: challenge.id, slot: 3, date: TODAY, record: true });
    expect(r.entry.amountCents).toBe(600);
    expect((await getGoal(g.id)).savedCents).toBe(600);
    expect(await db.transactions.count()).toBe(0);
    await expect(completeChallengeSlot({ challengeId: challenge.id, slot: 3, date: TODAY, record: true })).rejects.toBeInstanceOf(DuplicateError);
    await setChallengeStatus(challenge.id, 'paused');
    await expect(completeChallengeSlot({ challengeId: challenge.id, slot: 1, date: TODAY, record: true })).rejects.toThrow(/paused/);
    await setChallengeStatus(challenge.id, 'active');
    await completeChallengeSlot({ challengeId: challenge.id, slot: 1, date: TODAY, record: false });
    expect((await getGoal(g.id)).savedCents).toBe(600);
    const last = await completeChallengeSlot({ challengeId: challenge.id, slot: 2, date: '2027-01-05', record: true });
    expect(last.finished).toBe(true);
    expect((await db.savingsChallenges.get(challenge.id))?.status).toBe('completed');
    const view = challengeViews(await loadFinanceData(), TODAY)[0];
    expect(view).toMatchObject({ doneCount: 3, savedCents: 1_200, totalCents: 1_200, share: 1 });
    await undoChallengeSlot(r.entry.id);
    expect((await getGoal(g.id)).savedCents).toBe(400);
    expect(challengeViews(await loadFinanceData(), TODAY)[0].doneCount).toBe(2);
  });

  it('round-ups use each purchase once', async () => {
    const checking = await account('Checking', 'checking', 100_000);
    const t1 = await repo('transactions').create({ date: TODAY, description: 'Coffee', amountCents: 1_230, kind: 'expense', accountId: checking.id, status: 'cleared' } as never);
    await repo('transactions').create({ date: TODAY, description: 'Book', amountCents: 500, kind: 'expense', accountId: checking.id, status: 'cleared' } as never);
    const g = await goal();
    const { challenge } = await createChallenge({ name: 'Round-ups', kind: 'round_up', goalId: g.id, startDate: TODAY, frequency: 'any', slotCount: 0, startCents: 0, incrementCents: 0, roundToCents: 100 });
    let data = await loadFinanceData();
    const c = roundUpCandidates(data, data.savingsChallenges[0]);
    expect(c.map((x) => [x.transaction.id, x.roundUpCents])).toEqual([[t1.id, 70]]);
    await completeChallengeSlot({ challengeId: challenge.id, slot: null, date: TODAY, amountCents: 70, record: true, transactionIds: [t1.id] });
    data = await loadFinanceData();
    expect(roundUpCandidates(data, data.savingsChallenges[0])).toHaveLength(0);
    await expect(completeChallengeSlot({ challengeId: challenge.id, slot: null, date: TODAY, amountCents: 70, record: true, transactionIds: [t1.id] })).rejects.toBeInstanceOf(DuplicateError);
  });
});

describe('simulator', () => {
  const base = { startCents: 0, targetCents: 120_000, contributionCents: 10_000, frequency: 'monthly' as const, start: '2027-01-01', lumps: [], pauses: [] };
  it('projects completion with one-time money and pauses, and the amount needed by a date', () => {
    expect(simulateSavings(base).completionDate).toBe('2027-12-01');
    expect(simulateSavings({ ...base, lumps: [{ date: '2027-03-15', amountCents: 20_000 }] }).completionDate).toBe('2027-10-01');
    expect(simulateSavings({ ...base, pauses: [{ from: '2027-02-01', to: '2027-03-31' }] }).completionDate).toBe('2028-02-01');
    const r = simulateSavings({ ...base, targetDate: '2027-06-30' });
    expect(r.requiredPerContributionCents).toBe(20_000);
    expect(r.atTargetDateCents).toBe(60_000);
    expect(simulateSavings({ ...base, contributionCents: 0 }).completionDate).toBeNull();
  });
});

describe('history and persistence', () => {
  it('growth by month, and everything is still there after the database is reopened', async () => {
    const g = await goal({ savedCents: 10_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2026-12-10', amountCents: 5_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2027-01-02', amountCents: 5_000 });
    await updateSettings({ savings: { routine: { month: '2027-01', step: 2, done: ['balances', 'paychecks'] } } });
    db.close();
    await db.open();
    const data = await loadFinanceData();
    expect(growthSeries(data.goals, data.goalContributions, TODAY, 3)).toEqual([
      { month: '2026-11', savedCents: 10_000 }, { month: '2026-12', savedCents: 15_000 }, { month: '2027-01', savedCents: 20_000 },
    ]);
    expect((await getSettings()).savings.routine).toEqual({ month: '2027-01', step: 2, done: ['balances', 'paychecks'] });
  });

  it('undo puts a goal back exactly', async () => {
    const g = await goal();
    const res = await recordGoalEntry({ goalId: g.id, kind: 'additional', date: TODAY, amountCents: 7_000 });
    await undoAction(res);
    expect((await getGoal(g.id)).savedCents).toBe(0);
    expect(await db.goalContributions.count()).toBe(0);
  });
});

describe('reminders, calendar and reports', () => {
  it('reminds about planned expenses coming up, follows the settings, and flags goals that hold more than their account', async () => {
    const acct = await account('Savings', 'savings', 50_000);
    await goal({ name: 'Car insurance', goalType: 'annual_bills', sinkingFund: true, targetCents: 60_000, savedCents: 30_000, targetDate: '2027-01-20', accountId: acct.id });
    await goal({ name: 'Gifts', goalType: 'gifts', sinkingFund: true, targetCents: 20_000, savedCents: 0, targetDate: '2027-03-30' });
    let tasks = buildPriorities(await loadFinanceData(), await getSettings(), TODAY);
    expect(tasks.find((t) => t.title === 'Car insurance is due in 16 days')).toBeTruthy();
    expect(tasks.some((t) => t.title.startsWith('Gifts'))).toBe(false);
    expect(tasks.some((t) => t.id.startsWith('savings-over-'))).toBe(false);
    await goal({ name: 'Extra', targetCents: 50_000, savedCents: 30_000, accountId: acct.id });
    tasks = buildPriorities(await loadFinanceData(), await getSettings(), TODAY);
    expect(tasks.find((t) => t.id.startsWith('savings-over-'))?.detail).toContain('$100.00 more than the balance');
    await updateSettings({ savings: { remindSinking: false } });
    tasks = buildPriorities(await loadFinanceData(), await getSettings(), TODAY);
    expect(tasks.some((t) => t.title.startsWith('Car insurance'))).toBe(false);
  });

  it('asks about quiet monthly plans only after the 20th and only when turned on, and tracks the check-in', async () => {
    await goal({ name: 'House', goalType: 'home', targetCents: 500_000, contributionCents: 20_000, contributionFrequency: 'monthly' });
    const data = await loadFinanceData();
    expect(buildPriorities(data, await getSettings(), '2027-01-25').some((t) => t.id.startsWith('savings-plan-'))).toBe(false);
    await updateSettings({ savings: { remindContributions: true, remindRoutine: true } });
    expect(buildPriorities(data, await getSettings(), '2027-01-10').some((t) => t.id.startsWith('savings-plan-'))).toBe(false);
    expect(buildPriorities(data, await getSettings(), '2027-01-25').find((t) => t.id.startsWith('savings-plan-'))?.title).toBe('Anything for House this month?');
    expect(buildPriorities(data, await getSettings(), '2027-01-25').some((t) => t.id === 'savings-routine-2027-01')).toBe(true);
    await updateSettings({ savings: { routine: { month: '2027-01', step: 4, done: ['balances', 'paychecks', 'sinking', 'progress', 'adjust'] } } });
    expect(buildPriorities(data, await getSettings(), '2027-01-25').some((t) => t.id === 'savings-routine-2027-01')).toBe(false);
  });

  it('puts target dates and labelled estimates on the calendar, and sums savings for the report', async () => {
    const g = await goal({ name: 'Laptop', goalType: 'purchase', targetCents: 120_000, savedCents: 20_000, contributionCents: 25_000, contributionFrequency: 'monthly' });
    const s = await goal({ name: 'Tires', goalType: 'vehicle', sinkingFund: true, targetCents: 40_000, targetDate: '2027-02-10' });
    await recordGoalEntry({ goalId: g.id, kind: 'regular', date: '2027-01-02', amountCents: 10_000 });
    await recordGoalEntry({ goalId: g.id, kind: 'withdrawal', date: '2027-01-03', amountCents: 4_000 });
    await reallocateBetweenGoals({ fromGoalId: g.id, toGoalId: s.id, date: '2027-01-03', amountCents: 1_000 });
    const data = await loadFinanceData();
    const events = savingsEvents(data, '2027-01-01', '2027-12-31', TODAY);
    expect(events.find((e) => e.key === `goal-date-${s.id}`)?.label).toBe('Planned expense: Tires');
    expect(events.find((e) => e.key === `goal-estimate-${g.id}`)).toMatchObject({ estimate: true, label: 'Estimated reached: Laptop' });
    const report = savingsReport(data, TODAY);
    // The move between goals is neither new money nor money taken out.
    expect(report).toMatchObject({ count: 2, savedCents: 26_000, addedCents: 10_000, takenCents: 4_000, overCents: 0 });
  });
});

describe('version 8 → 9 upgrade', () => {
  it('keeps goals and contributions and fills in the new details', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v8 = new Dexie(DB_NAME);
    v8.version(8).stores({ goals: 'id, targetDate, accountId, archived, isDemo', goalContributions: 'id, goalId, date, transactionId, archived, isDemo', settings: 'key' });
    await v8.open();
    const base = { createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', archived: 0, archivedAt: null, isDemo: 0, notes: '' };
    await v8.table('goals').add({ ...base, id: 'g1', name: 'Tires', goalType: 'sinking_fund', targetCents: 60_000, savedCents: 25_000, monthlyContributionCents: 5_000, priority: 'low', targetDate: '2027-06-01' });
    await v8.table('goals').add({ ...base, id: 'g2', name: 'Cushion', goalType: 'emergency', targetCents: 100_000, savedCents: 100_000, priority: 'high' });
    await v8.table('goalContributions').add({ ...base, id: 'c1', goalId: 'g1', date: '2026-12-01', amountCents: 5_000, accountId: 'a1', transactionId: 't1' });
    v8.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    expect(await upgraded.goals.get('g1')).toMatchObject({ goalType: 'custom', sinkingFund: true, status: 'active', contributionCents: 5_000, contributionFrequency: 'monthly', startingCents: 20_000, sortOrder: 1, cycle: 1 });
    expect(await upgraded.goals.get('g2')).toMatchObject({ goalType: 'emergency', status: 'completed', emergencyBasis: 'fixed', startingCents: 100_000, sortOrder: 0 });
    expect(await upgraded.goalContributions.get('c1')).toMatchObject({ kind: 'regular', effectCents: 5_000, method: 'transfer', createdTransaction: true });
    upgraded.close();
    await db.open();
  });
});
