// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { getSettings, updateSettings } from '../../db/settings';
import type { Debt, Subscription } from '../../db/types';
import { resetDb } from '../../test/resetDb';
import { addTransaction } from '../actions';
import { allocationStates, applyTemplate, suggestAllocations, unusedLimitReleases } from '../allocations';
import { expectedDates } from '../billSchedule';
import { ensureBillOccurrences } from '../bills';
import { loadFinanceData } from '../data';
import { confirmationQueue, statusAfterEdit } from '../dataStatus';
import { debtViews, projectionGaps, simDebtsFrom } from '../debtMath';
import { goalTypeOrderFrom, groupOrderFrom, DEFAULT_FINANCIAL_PRIORITIES } from '../financialPriorities';
import { findPaycheck } from '../income';
import { releaseUnusedLimits, saveAllocations } from '../paycheckActions';
import { recurringItems } from '../recurring';
import { completeChallengeSlot, reopenChallengeSlot } from '../savingsActions';
import { challengeViews } from '../savingsMath';
import { monthlyCost, monthlyLimitView, subscriptionTotals } from '../subscriptions';
import { applySetup } from './apply';
import { buildSetupPlan, nextDayOfMonth } from './plan';
import { parseSetupFile, type SetupFile } from './profile';

const TODAY = '2026-12-07';

/** A made-up household: nothing here is anyone's real information. */
const SAMPLE: SetupFile = {
  format: 'steady-setup',
  version: 1,
  profile: { fullName: 'Sam Sample', timeZone: 'America/Chicago', budgetCycle: 'monthly', payFrequency: 'semimonthly', paycheckEstimate: 2000, monthlyIncomeEstimate: 4000, employment: 'Full-time', planningMethod: 'zero_based_paycheck' },
  income: [
    { key: 'pay-1', name: 'Pay (1st)', amount: 2000, amountIs: 'estimate', payDay: 1, payDayIs: 'estimate', incomeType: 'employment' },
    { key: 'pay-15', name: 'Pay (15th)', amount: 2000, amountIs: 'estimate', payDay: 15, payDayIs: 'estimate', incomeType: 'employment' },
  ],
  accounts: [
    { key: 'checking', name: 'Everyday checking', type: 'checking', institution: 'Sample Bank', purpose: 'spending' },
    { key: 'card', name: 'Sample card', type: 'credit_card', institution: 'Sample Bank' },
  ],
  categories: [{ name: 'Groceries', essential: true }, { name: 'Dining out', essential: false }],
  debts: [
    { key: 'loan', name: 'Personal loan', debtType: 'personal', lender: 'Sample Lender', balance: null, apr: null, minimumPayment: 300, dueDay: 5 },
    { key: 'card-debt', name: 'Sample card', debtType: 'credit_card', balance: null, apr: null, minimumPayment: null, dueDay: null, account: 'card' },
    { key: 'school', name: 'Student loans', debtType: 'student_loan', repaymentStatus: 'deferred', repaymentStartDate: null },
  ],
  bills: [
    { key: 'rent', name: 'Rent', amount: 1500, dueDay: 1, essential: true, paycheckSplit: 2, category: 'Groceries' },
    { key: 'loan-bill', name: 'Personal loan payment', amount: 300, dueDay: 5, essential: true, paycheckSplit: 2, coversDebt: 'loan' },
    { key: 'car', name: 'Car payment', amount: 400, dueDay: null, essential: true, paycheckSplit: 2 },
    { key: 'vet', name: 'Pet medicine', amount: 40, dueDay: 21, dueDayIs: 'estimate', variable: true, paycheckSplit: 2 },
  ],
  subscriptions: [
    { key: 'music', name: 'Music', amount: 10, category: 'Dining out' },
    { key: 'helper', name: 'Usage service', amount: 20, monthlyLimit: 100, reservePerPaycheck: 50 },
    { key: 'old', name: 'Old streaming', amount: 15, status: 'cancelled', cancelledOn: '2026-10-01' },
  ],
  goals: [
    { key: 'emergency', name: 'Emergency fund', goalType: 'emergency', target: 1000, saved: null },
    { key: 'school-fund', name: 'School fund', goalType: 'education', target: 500, saved: 0 },
  ],
  challenges: [{ key: 'env', name: 'Envelopes', slotCount: 10, start: 2, increment: 2, startDate: '2026-10-15' }],
  templates: [{
    key: 'plan', name: 'Twice-a-month plan', incomes: ['pay-1', 'pay-15'],
    lines: [
      { label: 'Bills due', group: 'bills', mode: 'need' },
      { label: 'Usage service limit', group: 'bills', mode: 'need', target: { kind: 'subscription', key: 'helper' } },
      { label: 'Debt payments', group: 'debts', mode: 'need' },
    ],
  }],
  priorities: [
    { label: 'Pay bills on time', focus: 'bills' },
    { label: 'Build the emergency fund', focus: 'savings', goalTypes: ['emergency'] },
    { label: 'Pay down debt', focus: 'extra_debt' },
    { label: 'Save for school', focus: 'savings', goalTypes: ['education'] },
  ],
  routines: [{ key: 'daily', name: 'Daily check', kind: 'daily', steps: ['Log purchases', 'Check what is due'] }],
  dashboard: { open: ['priorities', 'safeToSpend', 'obligations', 'paycheckLeft', 'budget', 'debt', 'savings', 'routines'], extraActions: 0 },
  checklist: ['Log purchases', 'Check upcoming bills'],
};

const allIds = async () => buildSetupPlan(SAMPLE, await loadFinanceData(), await getSettings(), TODAY).items.filter((i) => i.action === 'add').map((i) => i.id);
const setup = async () => applySetup(SAMPLE, await allIds(), TODAY);

beforeEach(resetDb);

describe('setup file', () => {
  it('reads a valid file and rejects broken ones without importing anything', () => {
    expect(parseSetupFile(JSON.stringify(SAMPLE)).errors).toEqual([]);
    expect(parseSetupFile('not json').file).toBeNull();
    expect(parseSetupFile(JSON.stringify({ format: 'other' })).errors[0]).toMatch(/not a Steady setup file/);
    const bad = { ...SAMPLE, bills: [{ key: 'x', name: 'X', amount: -5, dueDay: 40 }], goals: [{ key: 'x', name: 'Dup', goalType: 'custom' }] };
    const r = parseSetupFile(JSON.stringify(bad));
    expect(r.file).toBeNull();
    expect(r.errors.join(' ')).toMatch(/amount/);
    expect(r.errors.join(' ')).toMatch(/dueDay/);
    expect(r.errors.join(' ')).toMatch(/used twice/);
  });

  it('works out the next date on a day of the month, using the last day in short months', () => {
    expect(nextDayOfMonth('2026-12-07', 15)).toBe('2026-12-15');
    expect(nextDayOfMonth('2026-12-07', 1)).toBe('2027-01-01');
    expect(nextDayOfMonth('2026-12-07', 7)).toBe('2026-12-07');
    expect(nextDayOfMonth('2027-02-10', 30)).toBe('2027-02-28');
    expect(nextDayOfMonth('2027-01-31', 30)).toBe('2027-02-28');
  });
});

describe('review and apply', () => {
  it('shows everything as new on an empty app, with estimates and missing details flagged', async () => {
    const plan = buildSetupPlan(SAMPLE, await loadFinanceData(), await getSettings(), TODAY);
    expect(plan.counts.exists).toBe(0);
    const car = plan.items.find((i) => i.id === 'bills:car')!;
    expect(car.flags).toEqual([{ status: 'missing', label: 'due date' }]);
    expect(plan.items.find((i) => i.id === 'accounts:checking')!.flags).toEqual([{ status: 'missing', label: 'balance' }]);
    expect(plan.items.find((i) => i.id === 'subscriptions:old')!.detail).toMatch(/never charged/);
  });

  it('adds only what was ticked, never twice, and never over your own records', async () => {
    await repo('bills').create({ name: 'rent', amountCents: 999_00, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-03', autopay: true, isEssential: true } as never);
    const before = buildSetupPlan(SAMPLE, await loadFinanceData(), await getSettings(), TODAY);
    expect(before.items.find((i) => i.id === 'bills:rent')!.action).toBe('exists');

    const ids = before.items.filter((i) => i.action === 'add' && i.id !== 'goals:school-fund').map((i) => i.id);
    const result = await applySetup(SAMPLE, ids, TODAY);
    expect(result.added).toBe(ids.length);
    const data = await loadFinanceData();
    // Your own rent is untouched and not duplicated.
    const rents = data.bills.filter((b) => b.name.toLowerCase() === 'rent');
    expect(rents).toHaveLength(1);
    expect(rents[0].amountCents).toBe(999_00);
    expect(data.goals.map((g) => g.name)).toEqual(['Emergency fund']);

    // Running setup again adds nothing that is there; the unticked goal can still be added.
    const again = buildSetupPlan(SAMPLE, data, await getSettings(), TODAY);
    expect(again.items.filter((i) => i.action === 'add').map((i) => i.id)).toEqual(['goals:school-fund']);
    const second = await applySetup(SAMPLE, again.items.map((i) => i.id), TODAY);
    expect(second.added).toBe(1);
    const after = await loadFinanceData();
    expect(after.bills).toHaveLength(data.bills.length);
    expect(after.goals).toHaveLength(2);

    // Something deleted after setup is not added back.
    const music = after.subscriptions.find((s) => s.setupKey === 'subscriptions:music')!;
    await db.subscriptions.delete(music.id);
    const third = buildSetupPlan(SAMPLE, await loadFinanceData(), await getSettings(), TODAY);
    expect(third.items.find((i) => i.id === 'subscriptions:music')!.action).toBe('removed');
    expect((await applySetup(SAMPLE, third.items.map((i) => i.id), TODAY)).added).toBe(0);
  });

  it('assumes no balances, marks nothing paid and links what belongs together', async () => {
    await setup();
    const data = await loadFinanceData();
    expect(data.accounts.every((a) => a.openingBalanceCents === null && a.draft)).toBe(true);
    expect(data.billPayments).toHaveLength(0);
    expect(data.transactions).toHaveLength(0);
    const loan = data.debts.find((d) => d.name === 'Personal loan')!;
    const loanBill = data.bills.find((b) => b.name === 'Personal loan payment')!;
    expect(loanBill.coversTable).toBe('debts');
    expect(loanBill.coversId).toBe(loan.id);
    const card = data.debts.find((d) => d.name === 'Sample card')!;
    expect(card.accountId).toBe(data.accounts.find((a) => a.name === 'Sample card')!.id);
    const template = data.allocationTemplates[0];
    expect(data.incomeSources.every((s) => s.templateId === template.id)).toBe(true);
    expect(template.lines[1].targetId).toBe(data.subscriptions.find((s) => s.name === 'Usage service')!.id);
    expect(data.savingsChallenges[0]).toMatchObject({ slotCount: 10, startCents: 200, incrementCents: 200, startDate: '2026-10-15' });
    expect(data.challengeEntries).toHaveLength(0);
    expect(data.categories.every((c) => c.budgetCents == null)).toBe(true);
  });

  it('fills in only blank settings, and uses the priorities only if you have not set your own', async () => {
    await updateSettings({ profile: { timeZone: 'Europe/London' } });
    await setup();
    const s = await getSettings();
    expect(s.profile.fullName).toBe('Sam Sample');
    expect(s.profile.timeZone).toBe('Europe/London');
    expect(s.displayName).toBe('Sam');
    expect(s.financialPriorities.map((p) => p.label)[1]).toBe('Build the emergency fund');
    expect(s.paycheck.priorityOrder.slice(0, 3)).toEqual(['bills', 'debts', 'savings']);
    expect(s.paycheck.priorityOrder.at(-1)).toBe('discretionary');
    expect(s.paycheck.goalTypeOrder).toEqual(['emergency', 'education']);
    expect(s.dashboard.collapsed).toContain('netWorth');
    expect(s.dashboard.collapsed).not.toContain('safeToSpend');
    expect(s.priorities.secondaryCount).toBe(0);
    expect(s.checkin.enabled).toBe(true);
    expect(s.checkin.items.map((i) => i.label)).toEqual(expect.arrayContaining(['Log purchases', 'Check upcoming bills']));

    const plan = buildSetupPlan({ ...SAMPLE, priorities: [{ label: 'Something else', focus: 'savings' }] }, await loadFinanceData(), s, TODAY);
    expect(plan.items.find((i) => i.id === 'settings:priorities')!.action).toBe('exists');
  });
});

describe('estimates, missing details and confirmation', () => {
  it('creates no due dates for a bill whose date is not known, and lists it to confirm', async () => {
    await setup();
    await ensureBillOccurrences(TODAY);
    const data = await loadFinanceData();
    const car = data.bills.find((b) => b.name === 'Car payment')!;
    expect(expectedDates(car, '2027-03-01')).toEqual([]);
    expect(data.billOccurrences.filter((o) => o.billId === car.id)).toHaveLength(0);
    expect(recurringItems(data, TODAY, '2027-02-01', TODAY).some((i) => i.sourceId === car.id)).toBe(false);
    const queue = confirmationQueue(data, TODAY);
    expect(queue[0].status).toBe('missing');
    expect(queue.find((q) => q.id === car.id)!.fields.map((f) => f.label)).toEqual(['due date']);
    // Entering a date confirms it, and due dates follow.
    await repo('bills').update(car.id, { dueDate: '2026-12-20' });
    const fixed = (await db.bills.get(car.id))!;
    expect(fixed.dataStatus?.dueDate).toBe('confirmed');
    expect(expectedDates(fixed, '2027-01-31').map((d) => d.scheduledDate)).toEqual(['2026-12-20', '2027-01-20']);
  });

  it('marks a field confirmed only when its value changes', () => {
    const existing = { amountCents: 100, dueDate: '2026-12-01', dataStatus: { amountCents: 'estimate', dueDate: 'missing' } } as unknown as Parameters<typeof statusAfterEdit>[0];
    expect(statusAfterEdit(existing, { amountCents: 100, name: 'x' })).toEqual({ amountCents: 'estimate', dueDate: 'missing' });
    expect(statusAfterEdit(existing, { amountCents: 120 })).toEqual({ amountCents: 'confirmed', dueDate: 'missing' });
    expect(statusAfterEdit(existing, { dueDate: null })).toEqual({ amountCents: 'estimate', dueDate: 'missing' });
    expect(statusAfterEdit({ amountCents: 1 }, { amountCents: 2 })).toBeUndefined();
  });

  it('keeps debts with missing details and deferred loans out of payments and projections', async () => {
    await setup();
    let data = await loadFinanceData();
    const views = debtViews(data, TODAY);
    const school = views.find((v) => v.debt.name === 'Student loans')!;
    expect(school.deferred).toBe(true);
    expect(school.active).toBe(false);
    const card = views.find((v) => v.debt.name === 'Sample card')!;
    expect(card.balanceUnknown).toBe(true);
    expect(card.progress).toBe(0);
    expect(simDebtsFrom(views, TODAY)).toHaveLength(0);
    expect(projectionGaps(views).map((g) => g.view.debt.name).sort()).toEqual(['Personal loan', 'Sample card']);
    // Once balance and rate are entered, the loan joins projections.
    const loan = data.debts.find((d) => d.name === 'Personal loan')!;
    await repo('debts').update(loan.id, { balanceCents: 5_000_00, aprBps: 1_200 } as Partial<Debt>);
    data = await loadFinanceData();
    const after = debtViews(data, TODAY);
    expect(simDebtsFrom(after, TODAY).map((d) => d.name)).toEqual(['Personal loan']);
    expect(projectionGaps(after).map((g) => g.view.debt.name)).toEqual(['Sample card']);
  });
});

describe('monthly limit subscriptions', () => {
  const limited = (over: Partial<Subscription> = {}) => ({
    id: 'h', createdAt: '', updatedAt: '', archived: 0, archivedAt: null, isDemo: 0, name: 'Usage service', amountCents: 2_000, frequency: 'monthly',
    nextRenewalDate: '', status: 'active', budgetCapCents: 10_000, reservePerPaycheckCents: 5_000, ...over,
  } as Subscription);

  it('budgets at the limit, while cancelled ones cost nothing', () => {
    expect(monthlyCost(limited())).toBe(10_000);
    const totals = subscriptionTotals([limited(), limited({ id: 'm', budgetCapCents: null, amountCents: 1_000 }), limited({ id: 'c', status: 'cancelled', budgetCapCents: null })], TODAY);
    expect(totals.monthlyCents).toBe(11_000);
    expect(totals.activeCount).toBe(2);
  });

  it('sets aside the per-paycheck amount, uses it on charges and hands back the rest after the month', async () => {
    await setup();
    let data = await loadFinanceData();
    const helper = data.subscriptions.find((s) => s.name === 'Usage service')!;
    const pay15 = data.incomeSources.find((s) => s.name === 'Pay (15th)')!;
    const key = `${pay15.id}:2026-12-15`;
    const suggestion = suggestAllocations(data, findPaycheck(data, key)!, TODAY);
    const line = suggestion.lines.find((l) => l.targetId === helper.id)!;
    expect(line.needCents).toBe(5_000);
    expect(line.dueKey).toBe(`subbudget:${helper.id}:2026-12`);
    // The template gives the same line.
    const tpl = applyTemplate(data.allocationTemplates[0], data, findPaycheck(data, key)!, TODAY);
    expect(tpl.lines.find((l) => l.targetId === helper.id)!.amountCents).toBe(5_000);

    await saveAllocations(key, [line]);
    data = await loadFinanceData();
    // A second paycheck in the same month would not go past the limit.
    const pay1 = data.incomeSources.find((s) => s.name === 'Pay (1st)')!;
    await saveAllocations(`${pay1.id}:2026-12-01`, [{ ...line, amountCents: 5_000 }]);
    data = await loadFinanceData();
    expect(suggestAllocations(data, findPaycheck(data, key)!, TODAY).lines.some((l) => l.targetId === helper.id)).toBe(false);

    await addTransaction({ date: '2026-12-10', description: 'Usage service', amountCents: 3_100, kind: 'expense', accountId: null, linkedTable: 'subscriptions', linkedId: helper.id } as never);
    data = await loadFinanceData();
    const view = monthlyLimitView(helper, data.transactions, '2026-12')!;
    expect(view).toMatchObject({ limitCents: 10_000, chargedCents: 3_100, remainingCents: 6_900 });
    const states = [...allocationStates(data, TODAY).values()].filter((s) => s.allocation.targetId === helper.id);
    expect(states.reduce((n, s) => n + s.usedCents, 0)).toBe(3_100);

    // Nothing is released while the month is running.
    expect(unusedLimitReleases(data, '2026-12-31')).toHaveLength(0);
    const released = await releaseUnusedLimits('2027-01-01');
    expect(released.releasedCents).toBe(6_900);
    data = await loadFinanceData();
    const left = data.paycheckAllocations.filter((a) => a.targetId === helper.id).reduce((n, a) => n + a.amountCents, 0);
    expect(left).toBe(3_100);
    expect((await releaseUnusedLimits('2027-01-02')).count).toBe(0);
  });
});

describe('financial priorities', () => {
  it('turns priorities into a group order with debts after bills and spending money last', () => {
    expect(groupOrderFrom(DEFAULT_FINANCIAL_PRIORITIES)).toEqual(['bills', 'debts', 'savings', 'essentials', 'extra_debt', 'buffer', 'discretionary']);
    expect(groupOrderFrom([{ id: 'a', label: 'Spend', focus: 'discretionary' }, { id: 'b', label: 'Debt', focus: 'extra_debt' }])).toEqual(['bills', 'debts', 'extra_debt', 'essentials', 'savings', 'buffer', 'discretionary']);
    expect(goalTypeOrderFrom([{ id: 'a', label: 'School', focus: 'savings', goalTypes: ['education'] }, { id: 'b', label: 'Rainy day', focus: 'savings', goalTypes: ['emergency'] }])).toEqual(['education', 'emergency']);
  });
});

describe('envelope challenge', () => {
  it('fills an envelope gradually, finishes it at its amount, and reopens it', async () => {
    await setup();
    const ch = (await loadFinanceData()).savingsChallenges[0];
    await completeChallengeSlot({ challengeId: ch.id, slot: 3, date: TODAY, amountCents: 200, record: false });
    let view = challengeViews(await loadFinanceData(), TODAY)[0];
    expect(view.slots[2]).toMatchObject({ amountCents: 600, fundedCents: 200, entry: null });
    expect(view.doneCount).toBe(0);
    await expect(completeChallengeSlot({ challengeId: ch.id, slot: 3, date: TODAY, amountCents: 500, record: false })).rejects.toThrow(/only needs/);
    await completeChallengeSlot({ challengeId: ch.id, slot: 3, date: TODAY, record: false });
    view = challengeViews(await loadFinanceData(), TODAY)[0];
    expect(view.slots[2].fundedCents).toBe(600);
    expect(view.slots[2].entry).not.toBeNull();
    expect(view.doneCount).toBe(1);
    await expect(completeChallengeSlot({ challengeId: ch.id, slot: 3, date: TODAY, record: false })).rejects.toThrow(/already done/);
    expect(await reopenChallengeSlot(ch.id, 3)).toBe(2);
    view = challengeViews(await loadFinanceData(), TODAY)[0];
    expect(view.slots[2]).toMatchObject({ fundedCents: 0, entry: null });
  });
});
