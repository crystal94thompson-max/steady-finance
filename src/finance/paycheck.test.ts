// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import type { Account, Bill, Category, Debt, Envelope, Goal, IncomeSource, TemplateLine } from '../db/types';
import { resetDb } from '../test/resetDb';
import { DuplicateError, logPaycheck, recordDebtPayment, undoAction } from './actions';
import { allocationStates, applyTemplate, envelopeStatuses, obligationFunding, splitAmounts, suggestAllocations, zeroBased } from './allocations';
import { billFunding } from './billFunding';
import { loadFinanceData } from './data';
import { applyScenario, compareScenario, EMPTY_SCENARIO, forecast } from './forecast';
import { findPaycheck, paycheckViews } from './income';
import { currentBalance } from './ledger';
import { buildObligations } from './obligations';
import {
  addExpectedPaycheck, addSuggestedEnvelopes, moveEnvelopeMoney, planObligationFunding, receivePaycheck, saveAllocations, saveRoutineProgress, saveTemplate, settleAllocation, templateLinesFrom,
} from './paycheckActions';
import { computeSafeToSpend } from './safeToSpend';

const TODAY = '2026-12-01';
const created = '2026-11-20T12:00:00.000Z';

async function checking(opening = 500_000): Promise<Account> {
  return repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: opening, openingDate: '2026-11-01', includeInNetWorth: true } as never);
}
async function job(over: Partial<IncomeSource> = {}): Promise<IncomeSource> {
  return repo('incomeSources').create({ name: 'Job', amountCents: 300_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2026-12-04', incomeType: 'employment', ...over } as never);
}
async function bill(over: Partial<Bill> = {}): Promise<Bill> {
  const b = await repo('bills').create({ name: 'Rent', amountCents: 280_600, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-01-01', autopay: false, isEssential: true, ...over } as never);
  await db.bills.update(b.id, { createdAt: created });
  return (await db.bills.get(b.id))!;
}
async function debt(over: Partial<Debt> = {}): Promise<Debt> {
  return repo('debts').create({ name: 'Card', debtType: 'credit_card', balanceCents: 500_000, minimumPaymentCents: 10_000, nextDueDate: '2026-12-15', ...over } as never);
}
async function goal(over: Partial<Goal> = {}): Promise<Goal> {
  return repo('goals').create({ name: 'Emergency fund', goalType: 'emergency', targetCents: 1_000_000, savedCents: 0, monthlyContributionCents: 20_000, priority: 'high', ...over } as never);
}
async function category(name: string, over: Partial<Category> = {}): Promise<Category> {
  return repo('categories').create({ name, kind: 'expense', ...over } as never);
}
async function envelope(name: string, over: Partial<Envelope> = {}): Promise<Envelope> {
  return repo('envelopes').create({ name, purpose: 'other', essential: false, targetCents: null, targetPer: 'month', categoryIds: [], sortOrder: 0, startDate: TODAY, ...over } as never);
}
const view = async (key: string) => findPaycheck(await loadFinanceData(), key)!;
const amounts = (lines: Array<{ label: string; amountCents: number }>) => Object.fromEntries(lines.map((l) => [l.label, l.amountCents]));

beforeEach(resetDb);

describe('income and paychecks', () => {
  it('works out paydays for every schedule, and only adds irregular income you expect', async () => {
    const weekly = await job({ name: 'Weekly', frequency: 'weekly', nextPayDate: '2026-12-04' });
    const twice = await job({ name: 'Twice', frequency: 'semimonthly', nextPayDate: '2026-12-01' });
    const custom = await job({ name: 'Every 10 days', frequency: 'custom', customEvery: 10, customUnit: 'days', nextPayDate: '2026-12-01' });
    const side = await job({ name: 'Side work', irregular: true, amountCents: 0, incomeType: 'additional' });
    let data = await loadFinanceData();
    const dates = (id: string) => paycheckViews(data, TODAY, '2026-12-31').filter((p) => p.source?.id === id).map((p) => p.expectedDate);
    expect(dates(weekly.id)).toEqual(['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
    expect(dates(twice.id)).toEqual(['2026-12-01', '2026-12-16']);
    expect(dates(custom.id)).toEqual(['2026-12-01', '2026-12-11', '2026-12-21', '2026-12-31']);
    expect(dates(side.id)).toEqual([]);
    await addExpectedPaycheck({ incomeSourceId: side.id, expectedDate: '2026-12-20', expectedCents: 45_000 });
    await expect(addExpectedPaycheck({ incomeSourceId: side.id, expectedDate: '2026-12-20', expectedCents: 1 })).rejects.toBeInstanceOf(DuplicateError);
    data = await loadFinanceData();
    const expected = paycheckViews(data, TODAY, '2026-12-31').find((p) => p.source?.id === side.id)!;
    expect(expected).toMatchObject({ expectedDate: '2026-12-20', amountCents: 45_000, status: 'upcoming', isProjected: true });
    expect(buildObligations(data, TODAY, { lookaheadDays: 30 }).some((o) => o.kind === 'payday' && o.sourceId === side.id && o.date === '2026-12-20')).toBe(true);
  });

  it('keeps expected income apart from income received, and never logs a paycheck twice', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    // Logged from the dashboard first…
    await logPaycheck({ incomeSourceId: j.id, scheduledDate: '2026-12-04', date: '2026-12-04', amountCents: 298_000, accountId: acct.id });
    // …then confirmed in the planner: it is linked, not added again.
    const result = await receivePaycheck({ key: `${j.id}:2026-12-04`, date: '2026-12-04', amountCents: 298_000, accountId: acct.id });
    expect(result.linkedExisting).toBe(true);
    const data = await loadFinanceData();
    expect(data.transactions.filter((t) => t.kind === 'income')).toHaveLength(1);
    const p = findPaycheck(data, result.paycheckId)!;
    expect(p).toMatchObject({ received: true, expectedCents: 300_000, receivedCents: 298_000, amountCents: 298_000, status: 'received', isProjected: false });
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(798_000);
    // A paycheck that has not arrived is never counted as money you have.
    const safe = computeSafeToSpend(data, '2026-12-05');
    expect(safe.lines.find((l) => l.key === 'cash')!.amount).toBe(798_000);
    expect(safe.projected).toMatchObject({ date: '2026-12-18', amount: 300_000 });
  });
});

describe('the allocation engine', () => {
  async function household() {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    // Rent is shared by two paychecks (the bill's setting); the phone comes from one.
    const rent = await bill({ paycheckSplit: '2' as never });
    const phone = await bill({ name: 'Phone', amountCents: 5_000, dueDate: '2026-12-10', isEssential: false });
    const card = await debt();
    const savings = await goal();
    const groceriesCat = await category('Groceries');
    const groceries = await envelope('Groceries', { essential: true, purpose: 'groceries', targetCents: 40_000, targetPer: 'month', categoryIds: [groceriesCat.id] });
    const personal = await envelope('Personal spending', { purpose: 'personal', targetCents: 15_000, targetPer: 'paycheck' });
    return { acct, j, rent, phone, card, savings, groceriesCat, groceries, personal };
  }

  it('suggests bills first, splits rent across two paychecks, then the rest in your order', async () => {
    const { j } = await household();
    const s = suggestAllocations(await loadFinanceData(), await view(`${j.id}:2026-12-04`), TODAY);
    // $2,806 rent due Jan 1 is shared by the Dec 4 and Dec 18 paychecks: $1,403 each.
    expect(s.lines.map((l) => l.label)).toEqual(['Phone', 'Rent', 'Card payment', 'Groceries', 'Emergency fund', 'Personal spending']);
    expect(amounts(s.lines)).toEqual({ Phone: 5_000, Rent: 140_300, 'Card payment': 10_000, Groceries: 20_000, 'Emergency fund': 10_000, 'Personal spending': 15_000 });
    expect(s).toMatchObject({ availableCents: 300_000, suggestedCents: 200_300, leftoverCents: 99_700, shortfallCents: 0, nextPayday: '2026-12-18' });
    expect(s.lines.find((l) => l.label === 'Rent')!.reason).toMatch(/Split across 2 paychecks/);
  });

  it('saves only approved lines, reserves them once the paycheck arrives, and plans the rest', async () => {
    const { acct, j, rent } = await household();
    const key = `${j.id}:2026-12-04`;
    const first = suggestAllocations(await loadFinanceData(), await view(key), TODAY);
    const { paycheckId } = await saveAllocations(key, first.lines);
    let data = await loadFinanceData();
    let p = findPaycheck(data, paycheckId)!;
    expect(p).toMatchObject({ allocatedCents: 200_300, unallocatedCents: 99_700, status: 'upcoming', isProjected: true });
    // Before the paycheck arrives it is a plan, not money.
    let rentFunding = obligationFunding(data, TODAY, TODAY, '2027-01-31').find((f) => f.item.sourceId === rent.id)!;
    expect(rentFunding).toMatchObject({ reservedCents: 0, plannedCents: 140_300, stillNeededCents: 140_300 });

    await receivePaycheck({ key: paycheckId, date: '2026-12-04', amountCents: 300_000, accountId: acct.id });
    data = await loadFinanceData();
    p = findPaycheck(data, paycheckId)!;
    expect(p.status).toBe('partial');
    rentFunding = obligationFunding(data, '2026-12-05', '2026-12-05', '2027-01-31').find((f) => f.item.sourceId === rent.id)!;
    expect(rentFunding).toMatchObject({ totalCents: 280_600, reservedCents: 140_300, plannedCents: 0, stillNeededCents: 140_300, deadline: '2027-01-01', fundedFraction: 0.5 });
    expect(rentFunding.paychecks).toEqual([expect.objectContaining({ date: '2026-12-04', amountCents: 140_300, received: true })]);

    // The next paycheck is asked for the rest of the rent; the phone is already covered.
    const second = suggestAllocations(data, findPaycheck(data, `${j.id}:2026-12-18`)!, '2026-12-05');
    const lines = amounts(second.lines);
    expect(lines.Rent).toBe(140_300);
    expect(lines.Phone).toBeUndefined();
    expect(lines.Groceries).toBe(20_000);
    expect(lines['Emergency fund']).toBe(10_000);

    // Assigning the rest makes it fully assigned (zero-based).
    await saveAllocations(paycheckId, [{ group: 'buffer', targetType: 'none', targetId: null, label: 'Buffer', amountCents: 99_700 }], 'manual');
    data = await loadFinanceData();
    p = findPaycheck(data, paycheckId)!;
    expect(p.status).toBe('allocated');
    expect(zeroBased(p)).toMatchObject({ assignedCents: 300_000, leftToAssignCents: 0, overCents: 0 });
  });

  it('flags a shortfall instead of quietly lowering what must be paid', async () => {
    await checking();
    const j = await job({ amountCents: 100_000 });
    await bill({ dueDate: '2026-12-10' });
    await goal();
    const s = suggestAllocations(await loadFinanceData(), await view(`${j.id}:2026-12-04`), TODAY);
    expect(amounts(s.lines)).toEqual({ Rent: 280_600 });
    expect(s.lines[0]).toMatchObject({ must: true, reduced: false });
    expect(s).toMatchObject({ shortfallCents: 180_600, leftoverCents: 0 });
  });

  it('frees money on the third paycheck of a month', async () => {
    await checking();
    const j = await job({ nextPayDate: '2027-01-01' });
    const groceries = await envelope('Groceries', { essential: true, targetCents: 60_000, targetPer: 'month' });
    await goal({ monthlyContributionCents: 30_000 });
    const firstKey = `${j.id}:2027-01-01`;
    const first = suggestAllocations(await loadFinanceData(), await view(firstKey), TODAY);
    // Three paydays in January: the monthly targets are shared three ways…
    expect(amounts(first.lines)).toEqual({ Groceries: 20_000, 'Emergency fund': 10_000 });
    // …but if the first two paychecks cover the month, the third has nothing to fund.
    const give = (key: string) => saveAllocations(key, [{ group: 'essentials', targetType: 'envelope', targetId: groceries.id, label: 'Groceries', amountCents: 30_000 }]);
    await give(firstKey);
    await give(`${j.id}:2027-01-15`);
    const goalId = (await db.goals.toArray())[0].id;
    await saveAllocations(firstKey, [{ group: 'savings', targetType: 'goal', targetId: goalId, label: 'Emergency fund', amountCents: 15_000 }]);
    await saveAllocations(`${j.id}:2027-01-15`, [{ group: 'savings', targetType: 'goal', targetId: goalId, label: 'Emergency fund', amountCents: 15_000 }]);
    const third = suggestAllocations(await loadFinanceData(), await view(`${j.id}:2027-01-29`), TODAY);
    expect(third.lines).toEqual([]);
    expect(third.leftoverCents).toBe(300_000);
  });

  it('suggests an envelope for a budget category and creates it only when approved', async () => {
    await checking();
    const j = await job();
    await category('Transport', { budgetCents: 30_000, budgetPeriod: 'monthly', isEssential: true });
    const key = `${j.id}:2026-12-04`;
    const s = suggestAllocations(await loadFinanceData(), await view(key), TODAY);
    expect(s.lines).toEqual([expect.objectContaining({ label: 'Transport', group: 'essentials', amountCents: 15_000, createEnvelope: expect.objectContaining({ targetCents: 30_000 }) })]);
    expect(await db.envelopes.count()).toBe(0);
    await saveAllocations(key, s.lines);
    const [env] = await db.envelopes.toArray();
    expect(env).toMatchObject({ name: 'Transport', targetCents: 30_000, essential: true });
    expect((await db.paycheckAllocations.toArray())[0]).toMatchObject({ targetType: 'envelope', targetId: env.id, amountCents: 15_000 });
  });
});

describe('split obligations', () => {
  it('splits equally, by percent, by fixed amounts or by hand', () => {
    expect(splitAmounts(280_600, 2, 'equal')).toEqual({ amounts: [140_300, 140_300], unassignedCents: 0, error: null });
    expect(splitAmounts(100_001, 2, 'equal').amounts).toEqual([50_000, 50_001]);
    expect(splitAmounts(280_600, 2, 'percent', [6000, 4000]).amounts).toEqual([168_360, 112_240]);
    expect(splitAmounts(280_600, 2, 'percent', [6000, 3000]).error).toMatch(/90%/);
    expect(splitAmounts(280_600, 3, 'fixed', [100_000])).toMatchObject({ amounts: [100_000, 100_000, 80_600], unassignedCents: 0 });
    expect(splitAmounts(280_600, 2, 'custom', [200_000, 50_000])).toMatchObject({ unassignedCents: 30_600, error: null });
    expect(splitAmounts(280_600, 2, 'custom', [200_000, 90_000]).error).toMatch(/more than the total/);
  });

  it('plans partial funding across paychecks, keeps money that arrived, and payments use it up', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    const card = await debt();
    const dueKey = `debt:${card.id}:2026-12-15`;
    await planObligationFunding({ dueKey, dueDate: '2026-12-15', targetType: 'debt', targetId: card.id, label: 'Card payment', parts: [{ paycheckKey: `${j.id}:2026-12-04`, amountCents: 6_000 }] });
    let funding = obligationFunding(await loadFinanceData(), TODAY, TODAY, '2026-12-31').find((f) => f.key === dueKey)!;
    expect(funding).toMatchObject({ plannedCents: 6_000, stillNeededCents: 4_000 });
    expect(funding.plannedFraction).toBeCloseTo(0.6);
    await receivePaycheck({ key: `${j.id}:2026-12-04`, date: '2026-12-04', amountCents: 300_000, accountId: acct.id });
    // Re-planning keeps what is already reserved from a paycheck that arrived.
    await expect(planObligationFunding({ dueKey, dueDate: '2026-12-15', targetType: 'debt', targetId: card.id, label: 'Card payment', parts: [{ paycheckKey: `${j.id}:2026-12-04`, amountCents: 1 }] })).rejects.toThrow(/already holds money/);
    funding = obligationFunding(await loadFinanceData(), '2026-12-05', '2026-12-05', '2026-12-31').find((f) => f.key === dueKey)!;
    expect(funding).toMatchObject({ reservedCents: 6_000, stillNeededCents: 4_000, fundedFraction: 0.6 });
    // Paying the debt uses the reservation up, so it is not held back twice.
    await recordDebtPayment({ debtId: card.id, date: '2026-12-14', amountCents: 10_000, accountId: acct.id });
    const states = [...allocationStates(await loadFinanceData(), '2026-12-14').values()];
    expect(states[0]).toMatchObject({ reservedCents: 0, usedCents: 6_000 });
  });
});

describe('no double counting', () => {
  it('approved allocations replace the automatic split; envelopes and savings are held back once', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    const rent = await bill({ incomeSourceId: j.id, paycheckSplit: '2' as never });
    const groceriesCat = await category('Groceries', { budgetCents: 40_000, budgetPeriod: 'monthly', isEssential: true });
    const groceries = await envelope('Groceries', { essential: true, targetCents: 40_000, categoryIds: [groceriesCat.id] });
    const savings = await goal();
    const key = `${j.id}:2026-12-04`;
    const { paycheckId } = await saveAllocations(key, [
      { group: 'bills', targetType: 'bill', targetId: rent.id, dueKey: `bill:${rent.id}:2027-01-01`, dueDate: '2027-01-01', label: 'Rent', amountCents: 100_000 },
      { group: 'essentials', targetType: 'envelope', targetId: groceries.id, label: 'Groceries', amountCents: 20_000 },
      { group: 'savings', targetType: 'goal', targetId: savings.id, label: 'Emergency fund', amountCents: 10_000 },
    ]);
    await receivePaycheck({ key: paycheckId, date: '2026-12-04', amountCents: 300_000, accountId: acct.id });
    await repo('transactions').create({ date: '2026-12-05', description: 'Market', amountCents: 5_000, kind: 'expense', status: 'cleared', accountId: acct.id, categoryId: groceriesCat.id } as never);
    let data = await loadFinanceData();
    const [funding] = billFunding(data, '2026-12-05');
    expect(funding).toMatchObject({ planned: true, reservedCents: 100_000 });
    expect(envelopeStatuses(data, '2026-12-05')[0]).toMatchObject({ allocatedCents: 20_000, spentCents: 5_000, remainingCents: 15_000 });
    let safe = computeSafeToSpend(data, '2026-12-05');
    const line = (k: string) => safe.lines.find((l) => l.key === k)!.amount;
    expect(line('reserved')).toBe(-100_000);
    expect(line('envelopes')).toBe(-15_000);
    // The groceries budget is covered by its envelope, not reserved again.
    expect(line('essentials')).toBe(0);
    // Savings: the larger of the monthly plan (20,000) and what is held (10,000), not both.
    expect(line('savings')).toBe(-20_000);
    expect(safe.amount).toBe(500_000 + 300_000 - 5_000 - 100_000 - 15_000 - 20_000);

    // Moving the savings is a transfer you confirm; then it counts as contributed.
    const goalAlloc = data.paycheckAllocations.find((a) => a.targetType === 'goal')!;
    const undo = await settleAllocation(goalAlloc.id, { date: '2026-12-06', fromAccountId: acct.id });
    data = await loadFinanceData();
    safe = computeSafeToSpend(data, '2026-12-06');
    expect(line('savings')).toBe(-10_000);
    expect(data.goals[0].savedCents).toBe(10_000);
    await undoAction(undo);
    expect((await db.goals.toArray())[0].savedCents).toBe(0);
  });
});

describe('envelopes', () => {
  it('moves money between envelopes with history, never more than is in it, and creates no balances', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    expect(await addSuggestedEnvelopes(TODAY)).toBe(6);
    expect(await addSuggestedEnvelopes(TODAY)).toBe(0);
    const envs = await db.envelopes.toArray();
    expect(envs.every((e) => e.targetCents === null)).toBe(true);
    const groceries = envs.find((e) => e.name === 'Groceries')!;
    const buffer = envs.find((e) => e.name === 'Financial buffer')!;
    const key = `${j.id}:2026-12-04`;
    await saveAllocations(key, [{ group: 'essentials', targetType: 'envelope', targetId: groceries.id, label: 'Groceries', amountCents: 20_000 }]);
    await receivePaycheck({ key, date: '2026-12-04', amountCents: 300_000, accountId: acct.id });
    const before = await db.transactions.count();
    await moveEnvelopeMoney({ fromEnvelopeId: groceries.id, toEnvelopeId: buffer.id, amountCents: 5_000, reason: 'Ate at home', date: '2026-12-06', today: '2026-12-06' });
    await expect(moveEnvelopeMoney({ fromEnvelopeId: groceries.id, toEnvelopeId: buffer.id, amountCents: 50_000, date: '2026-12-06', today: '2026-12-06' })).rejects.toThrow(/150\.00/);
    const data = await loadFinanceData();
    const st = envelopeStatuses(data, '2026-12-06');
    expect(st.find((s) => s.envelope.id === groceries.id)).toMatchObject({ remainingCents: 15_000, movedOutCents: 5_000 });
    expect(st.find((s) => s.envelope.id === buffer.id)).toMatchObject({ remainingCents: 5_000, movedInCents: 5_000 });
    expect(data.allocationAdjustments).toEqual([expect.objectContaining({ amountCents: 5_000, reason: 'Ate at home' })]);
    expect(await db.transactions.count()).toBe(before);
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(800_000);
  });
});

describe('templates', () => {
  it('follows bill and income changes, and flags a shortfall rather than lowering essentials', async () => {
    await checking();
    const j = await job();
    const rent = await bill({ paycheckSplit: '2' as never });
    await bill({ name: 'Phone', amountCents: 5_000, dueDate: '2026-12-10' });
    const groceries = await envelope('Groceries', { essential: true });
    const buffer = await envelope('Buffer', { purpose: 'buffer' });
    const savings = await goal();
    const lines: TemplateLine[] = [
      { id: 'l1', group: 'bills', targetType: 'bill', targetId: rent.id, label: 'Rent', mode: 'need', amountCents: null, percentBps: null },
      { id: 'l2', group: 'essentials', targetType: 'envelope', targetId: groceries.id, label: 'Groceries', mode: 'fixed', amountCents: 25_000, percentBps: null },
      { id: 'l3', group: 'savings', targetType: 'goal', targetId: savings.id, label: 'Emergency fund', mode: 'percent', amountCents: null, percentBps: 1000 },
      { id: 'l4', group: 'buffer', targetType: 'envelope', targetId: buffer.id, label: 'Buffer', mode: 'rest', amountCents: null, percentBps: null },
    ];
    const template = await saveTemplate({ name: 'Every payday', incomeSourceId: j.id, lines });
    await expect(saveTemplate({ name: 'Bad', incomeSourceId: null, lines: [{ ...lines[2], percentBps: 11_000 }] })).rejects.toThrow(/between 0 and 100/);
    const key = `${j.id}:2026-12-04`;
    let r = applyTemplate(template, await loadFinanceData(), await view(key), TODAY);
    expect(amounts(r.lines)).toEqual({ Rent: 140_300, Groceries: 25_000, 'Emergency fund': 30_000, Buffer: 104_700 });
    // A bill due before the next paycheck that the template does not include is pointed out.
    expect(r.notInTemplate.map((l) => l.label)).toEqual(['Phone']);

    // Rent goes up and the paycheck goes down: the template adapts.
    await repo('bills').update(rent.id, { amountCents: 300_000 } as never);
    await repo('incomeSources').update(j.id, { amountCents: 200_000 } as never);
    r = applyTemplate(template, await loadFinanceData(), await view(key), TODAY);
    expect(amounts(r.lines)).toEqual({ Rent: 150_000, Groceries: 25_000, 'Emergency fund': 20_000, Buffer: 5_000 });

    // Not enough for the essentials: they stay whole and the gap is shown.
    const tight = { lines: [lines[0], { ...lines[1], amountCents: 60_000 }, lines[2]] };
    await repo('incomeSources').update(j.id, { amountCents: 180_000 } as never);
    r = applyTemplate(tight, await loadFinanceData(), await view(key), TODAY);
    expect(amounts(r.lines)).toEqual({ Rent: 150_000, Groceries: 60_000 });
    expect(r.shortfallCents).toBe(30_000);

    // A template can be made from a paycheck you assigned: bills follow what is due.
    expect(templateLinesFrom([{ ...(await db.paycheckAllocations.toArray())[0], id: 'a', paycheckId: 'p', group: 'bills', targetType: 'bill', targetId: rent.id, dueKey: 'k', dueDate: null, label: 'Rent', amountCents: 1, source: 'manual', archived: 0, archivedAt: null, isDemo: 0, createdAt: '', updatedAt: '' }]))
      .toEqual([expect.objectContaining({ mode: 'need', targetId: rent.id })]);
  });
});

describe('forecast and what-if', () => {
  it('starts from actual balances, marks income as projected and finds shortfalls', async () => {
    const acct = await checking(100_000);
    await job({ accountId: acct.id });
    await bill({ name: 'Car repair', frequency: 'once', amountCents: 150_000, dueDate: '2026-12-02' });
    await bill();
    const f = forecast(await loadFinanceData(), TODAY, '2027-01-02');
    expect(f.startCents).toBe(100_000);
    expect(f.events[0]).toMatchObject({ date: '2026-12-02', kind: 'bill', amountCents: -150_000, balanceCents: -50_000 });
    expect(f.events.find((e) => e.kind === 'income')).toMatchObject({ date: '2026-12-04', amountCents: 300_000 });
    expect(f.shortfallDates).toContain('2026-12-02');
    expect(f.lowest).toEqual({ date: '2026-12-02', balanceCents: -50_000 });
    expect(f.periods[0]).toMatchObject({ start: TODAY, end: '2026-12-03', shortfallCents: 50_000 });
    expect(f.periods.map((p) => p.start)).toEqual([TODAY, '2026-12-04', '2026-12-18', '2027-01-01']);
    expect(f.endCents).toBe(100_000 - 150_000 + 300_000 * 3 - 280_600);
  });

  it('tries scenarios in memory without changing any record', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id });
    const rent = await bill({ paycheckSplit: '2' as never });
    const card = await debt();
    const before = JSON.stringify(await loadFinanceData());
    const scenario = {
      ...EMPTY_SCENARIO, incomeChangeBps: -2000, expenses: [{ id: 'e1', date: '2026-12-08', label: 'Vet', amountCents: 40_000 }],
      extraDebt: { debtId: card.id, amountCents: 5_000 }, billChanges: [{ billId: rent.id, amountCents: 300_000 }], bonus: { date: '2026-12-20', amountCents: 50_000 },
    };
    const sim = applyScenario(await loadFinanceData(), scenario, TODAY);
    expect(sim.incomeSources.find((s) => s.id === j.id)!.amountCents).toBe(240_000);
    const r = compareScenario(await loadFinanceData(), scenario, TODAY, { priorityOrder: ['bills', 'debts', 'essentials', 'savings', 'discretionary', 'extra_debt', 'buffer'], splitLookaheadDays: 45 });
    expect(amounts(r.base.suggestion!.lines)).toEqual({ Rent: 140_300, 'Card payment': 10_000 });
    expect(amounts(r.scenario.suggestion!.lines)).toEqual({ Vet: 40_000, Rent: 150_000, 'Card payment': 15_000 });
    expect(r.scenario.suggestion!.availableCents).toBe(240_000);
    expect(r.scenario.forecast.incomeCents - r.base.forecast.incomeCents).toBe(50_000 - 60_000 * 7); // seven paydays in 90 days, each 20% lower, plus the bonus
    expect(JSON.stringify(await loadFinanceData())).toBe(before);
  });
});

describe('payday routine and persistence', () => {
  it('saves routine progress and allocations across a restart', async () => {
    const j = await job();
    const key = `${j.id}:2026-12-04`;
    const id = await saveRoutineProgress(key, { step: 3, done: ['confirm', 'review'] });
    await saveAllocations(key, [{ group: 'other', targetType: 'none', targetId: null, label: 'Gift', amountCents: 2_500 }], 'manual');
    db.close();
    await db.open();
    const data = await loadFinanceData();
    expect(data.paychecks).toEqual([expect.objectContaining({ id, routine: { step: 3, done: ['confirm', 'review'] } })]);
    expect(findPaycheck(data, key)).toMatchObject({ key: id, allocatedCents: 2_500 });
  });
});

describe('version 6 → 7 upgrade', () => {
  it('keeps income and turns old paycheck plans into paychecks with allocations', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v6 = new Dexie(DB_NAME);
    v6.version(6).stores({ incomeSources: 'id, nextPayDate, accountId, archived, isDemo', paycheckPlans: 'id, payDate, incomeSourceId, archived, isDemo', settings: 'key' });
    await v6.open();
    const base = { createdAt: created, updatedAt: created, archived: 0, archivedAt: null, isDemo: 0, notes: '' };
    await v6.table('incomeSources').add({ ...base, id: 'job', name: 'Job', amountCents: 100_000, isVariableAmount: false, frequency: 'monthly', nextPayDate: '2026-12-15' });
    await v6.table('paycheckPlans').add({ ...base, id: 'plan', payDate: '2026-12-15', incomeSourceId: 'job', amountCents: 100_000, status: 'draft', allocations: [{ id: 'x', label: 'Rent', amountCents: 50_000, target: { table: 'bills', id: 'b1' }, done: false }] });
    v6.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    expect(await upgraded.incomeSources.get('job')).toMatchObject({ incomeType: 'employment', irregular: false, nextPayDate: '2026-12-15' });
    expect(await upgraded.paychecks.toArray()).toEqual([expect.objectContaining({ incomeSourceId: 'job', expectedDate: '2026-12-15', expectedCents: 100_000 })]);
    expect(await upgraded.paycheckAllocations.toArray()).toEqual([expect.objectContaining({ label: 'Rent', amountCents: 50_000, targetType: 'bill', group: 'bills' })]);
    upgraded.close();
    await db.open();
  });
});

describe('integration', () => {
  it('lets a template line cover a whole group, and keeps card debt payments in forecasts', async () => {
    await checking();
    const j = await job();
    await bill({ name: 'Phone', amountCents: 5_000, dueDate: '2026-12-10' });
    await bill({ name: 'Water', amountCents: 4_000, dueDate: '2026-12-12' });
    const card = await repo('accounts').create({ name: 'Visa', type: 'credit_card', openingBalanceCents: 50_000, openingDate: '2026-11-01', includeInNetWorth: true } as never);
    await debt({ accountId: card.id, nextDueDate: '2026-12-10' });
    const lines: TemplateLine[] = [
      { id: 'g1', group: 'bills', targetType: 'none', targetId: null, label: 'Bills due', mode: 'need', amountCents: null, percentBps: null },
      { id: 'g2', group: 'debts', targetType: 'none', targetId: null, label: 'Debt payments due', mode: 'need', amountCents: null, percentBps: null },
    ];
    const data = await loadFinanceData();
    const r = applyTemplate({ lines }, data, findPaycheck(data, `${j.id}:2026-12-04`)!, TODAY);
    expect(amounts(r.lines)).toEqual({ Phone: 5_000, Water: 4_000, 'Card payment': 10_000 });
    expect(r.notInTemplate).toEqual([]);
    // The debt's own account is a card, but its payment still leaves an everyday account.
    expect(forecast(data, TODAY, '2026-12-31').events.some((e) => e.kind === 'debt' && e.amountCents === -10_000)).toBe(true);
    expect(obligationFunding(data, TODAY, TODAY, '2026-12-31').some((f) => f.item.source === 'debt')).toBe(true);
  });

  it('reports expected and received income, shows set-aside money per account, and reminds only when asked', async () => {
    const acct = await checking();
    const j = await job({ accountId: acct.id, nextPayDate: '2026-11-20' });
    const { paycheckId } = await receivePaycheck({ key: `${j.id}:2026-11-20`, date: '2026-11-20', amountCents: 290_000, accountId: acct.id });
    const p = (await db.paychecks.get(paycheckId))!;
    const key = p.id;
    await saveAllocations(key, [{ group: 'buffer', targetType: 'none', targetId: null, label: 'Cushion', amountCents: 40_000 }], 'manual');
    const today = '2026-12-06';
    const data = await loadFinanceData();
    const { paycheckReport } = await import('./paycheckReports');
    const report = paycheckReport(data, today);
    const nov = report.byMonth.find((m) => m.month === '2026-11')!;
    expect(nov).toMatchObject({ expectedCents: 300_000, receivedCents: 290_000, receivedCount: 1, paychecks: 1 });
    // The Dec 4 payday has passed without arriving: it is late, never counted as received.
    expect(report.byMonth.find((m) => m.month === '2026-12')).toMatchObject({ receivedCents: 0, paychecks: 1 });
    expect(report.late.map((x) => x.expectedDate)).toEqual(['2026-12-04']);
    expect(report.groups).toEqual([{ group: 'buffer', amountCents: 40_000 }]);
    expect(report.unassignedCents).toBe(250_000);

    const { setAsideByAccount } = await import('./allocations');
    expect(setAsideByAccount(data, today).get(acct.id)).toBe(40_000);

    const { paydayReminders } = await import('./priorities');
    const { DEFAULT_SETTINGS } = await import('../db/settings');
    expect(paydayReminders(data, DEFAULT_SETTINGS, today)).toEqual([]);
    const on = { ...DEFAULT_SETTINGS, paycheck: { ...DEFAULT_SETTINGS.paycheck, remindPayday: true } };
    expect(paydayReminders(data, on, today)).toEqual([]); // more than two weeks after it arrived
    expect(paydayReminders(data, on, '2026-11-30').map((t) => t.title)).toEqual(['Give your Job paycheck a plan']);
    expect(paydayReminders(data, on, '2026-12-03').map((t) => t.title)).toEqual(['Give your Job paycheck a plan', 'Job payday is tomorrow']);
  });
});
