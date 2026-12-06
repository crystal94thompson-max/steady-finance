// @vitest-environment node
import Dexie from 'dexie';
import { recordSubscriptionCharge } from './subscriptionActions';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import { DEFAULT_SETTINGS, mergeSettings } from '../db/settings';
import type { Account, Bill, Category, Debt, Goal, IncomeSource, Subscription, Transaction } from '../db/types';
import { resetDb } from '../test/resetDb';
import {
  addSavingsContribution, addTransaction, DuplicateError, logPaycheck, recordDebtPayment, undoAction, updateAccountBalance,
} from './actions';
import { recordBillPayment } from './bills';
import { budgetVsActual, debtProgress, incomeAllocation, spendingTrend } from './charts';
import { EMPTY_FINANCE_DATA, type FinanceData } from './data';
import { currentBalance, isEverydaySpending, pendingOutflow } from './ledger';
import { buildObligations } from './obligations';
import { computeOverview } from './overview';
import { addMonthsToKey, monthRange, weekStart } from './period';
import { buildPriorities } from './priorities';
import { routineState, toggleRoutineItem } from './routines';
import { computeSafeToSpend } from './safeToSpend';

const T0 = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-02T09:00:00.000Z';
const base = (id: string, extra: object = {}) => ({ id, createdAt: T0, updatedAt: T0, archived: 0 as const, archivedAt: null, isDemo: 0 as const, ...extra });

const checking = (balance = 100_000, extra: Partial<Account> = {}): Account => ({ ...base('chk'), name: 'Checking', type: 'checking', openingBalanceCents: balance, openingDate: '2026-12-01', balanceAsOf: '2026-12-01', includeInNetWorth: true, ...extra });
const card = (owed = 20_000): Account => ({ ...base('card'), name: 'Card', type: 'credit_card', openingBalanceCents: owed, openingDate: '2026-12-01', balanceAsOf: '2026-12-01', includeInNetWorth: true });
const savingsAcct = (balance = 50_000): Account => ({ ...base('sav'), name: 'Savings', type: 'savings', openingBalanceCents: balance, openingDate: '2026-12-01', balanceAsOf: '2026-12-01', includeInNetWorth: true });
const tx = (id: string, extra: Partial<Transaction>): Transaction => ({ ...base(id, { createdAt: LATER }), date: '2026-12-02', description: id, amountCents: 1000, kind: 'expense', status: 'cleared', accountId: 'chk', ...extra });
const bill = (id: string, extra: Partial<Bill> = {}): Bill => ({ ...base(id), name: id, amountCents: 10_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-10', autopay: false, isEssential: true, accountId: 'chk', ...extra });
const income = (extra: Partial<IncomeSource> = {}): IncomeSource => ({ ...base('job'), name: 'Job', amountCents: 150_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2026-12-11', accountId: 'chk', ...extra });
const data = (extra: Partial<FinanceData>): FinanceData => ({ ...EMPTY_FINANCE_DATA, ...extra });

describe('ledger', () => {
  it('balance = opening balance + cleared entries dated on or after the opening date', () => {
    const acct = checking();
    const txs = [
      tx('spend', { amountCents: 2_500 }),
      tx('pay', { kind: 'income', amountCents: 10_000 }),
      tx('before', { createdAt: '2026-11-30T00:00:00.000Z', date: '2026-11-30', amountCents: 99_999 }), // before the opening date: already in it
      tx('pending', { status: 'pending', amountCents: 700 }),
      tx('old-import', { date: '2026-10-01', amountCents: 5_000 }), // historical import, dated before
    ];
    expect(currentBalance(acct, txs)).toBe(100_000 - 2_500 + 10_000);
    expect(pendingOutflow(acct, txs)).toBe(700);
  });

  it('treats a credit card payment as a transfer: checking down, owed down, not spending', () => {
    const payment = tx('cc', { kind: 'transfer', transferAccountId: 'card', amountCents: 5_000 });
    expect(currentBalance(checking(), [payment])).toBe(95_000);
    expect(currentBalance(card(20_000), [payment])).toBe(15_000);
    expect(isEverydaySpending(payment)).toBe(false);
  });

  it('a purchase on a credit card increases what is owed and counts as spending once', () => {
    const purchase = tx('shoe', { accountId: 'card', amountCents: 3_000 });
    expect(currentBalance(card(20_000), [purchase])).toBe(23_000);
    const o = computeOverview(data({ accounts: [checking(), card()], transactions: [purchase, tx('cc', { kind: 'transfer', transferAccountId: 'card', amountCents: 3_000 })] }), '2026-12');
    expect(o.spending).toBe(3_000); // the card payment is not counted again
  });
});

describe('monthly overview', () => {
  it('starts at zero with nothing entered', () => {
    const o = computeOverview(EMPTY_FINANCE_DATA, '2026-12');
    expect(o).toMatchObject({ availableCash: 0, spending: 0, unallocated: 0, hasSpendableAccounts: false });
  });

  it('totals income, bills, debts, savings and spending without double-counting', () => {
    const d = data({
      accounts: [checking(100_000), savingsAcct(50_000), card(20_000)],
      incomeSources: [income({ nextPayDate: '2026-12-11' })], // Dec 11 and Dec 25
      bills: [bill('rent', { amountCents: 120_000, dueDate: '2026-12-01' }), bill('phone', { amountCents: 5_000, dueDate: '2026-12-20' })],
      billOccurrences: [{ ...base('o1'), billId: 'rent', scheduledDate: '2026-12-01', dueDate: '2026-12-01', amountDueCents: 120_000 }],
      billPayments: [{ ...base('bp1'), billId: 'rent', occurrenceId: 'o1', dueDate: '2026-12-01', paidDate: '2026-12-01', amountCents: 120_000 }],
      debts: [{ ...base('d1'), name: 'Loan', debtType: 'personal', balanceCents: 300_000, minimumPaymentCents: 10_000, nextDueDate: '2026-12-15' } as Debt],
      goals: [{ ...base('g1'), name: 'Fund', goalType: 'emergency', targetCents: 500_000, savedCents: 100_000, priority: 'high', monthlyContributionCents: 20_000 } as Goal],
      transactions: [
        tx('rent-tx', { amountCents: 120_000, linkedTable: 'bills', linkedId: 'rent', date: '2026-12-01' }),
        tx('groceries', { amountCents: 8_000 }),
        tx('gift', { kind: 'income', amountCents: 5_000 }),
        tx('move', { kind: 'transfer', transferAccountId: 'sav', amountCents: 10_000 }),
        tx('november', { date: '2026-11-20', amountCents: 9_999 }),
      ],
    });
    const o = computeOverview(d, '2026-12');
    expect(o.income).toMatchObject({ received: 5_000, stillExpected: 300_000, expected: 300_000 });
    expect(o.bills).toMatchObject({ paid: 120_000, remaining: 5_000, total: 125_000 });
    expect(o.debts).toMatchObject({ paid: 0, remaining: 10_000, total: 10_000 });
    expect(o.spending).toBe(8_000); // rent is a bill, the transfer is not spending
    expect(o.savings).toMatchObject({ accountsTotal: 60_000, goalsSaved: 100_000, allocated: 20_000 });
    expect(o.availableCash).toBe(100_000 - 120_000 - 8_000 + 5_000 - 10_000);
    expect(o.unallocated).toBe(305_000 - 125_000 - 10_000 - 20_000 - 8_000);
    const alloc = incomeAllocation(o);
    expect(alloc.parts.map((p) => p.key)).toEqual(['bills', 'savings', 'debts', 'spending']);
    expect(alloc.unallocated).toBe(o.unallocated);
  });

  it('counts a logged paycheck once (received, not also still expected)', () => {
    const d = data({
      accounts: [checking()],
      incomeSources: [income({ nextPayDate: '2026-12-25' })], // Dec 11 was logged, so the schedule moved on
      transactions: [tx('pc', { kind: 'income', amountCents: 150_000, linkedTable: 'incomeSources', linkedId: 'job', linkedDate: '2026-12-11', date: '2026-12-11' })],
    });
    const o = computeOverview(d, '2026-12');
    expect(o.income).toMatchObject({ received: 150_000, stillExpected: 150_000, expected: 300_000 });
  });
});

describe('safe to spend', () => {
  it('reports an empty state when nothing is entered', () => {
    expect(computeSafeToSpend(EMPTY_FINANCE_DATA, '2026-12-05').status).toBe('empty');
  });

  it('is incomplete without a spendable account, rather than showing a misleading number', () => {
    const r = computeSafeToSpend(data({ bills: [bill('rent')] }), '2026-12-05');
    expect(r.status).toBe('incomplete');
    expect(r.missing[0].message).toMatch(/checking or cash account/);
  });

  it('is incomplete when a debt has no payment date', () => {
    const r = computeSafeToSpend(data({ accounts: [checking()], incomeSources: [income()], debts: [{ ...base('d'), name: 'Card debt', debtType: 'credit_card', balanceCents: 1000, minimumPaymentCents: 100 } as Debt] }), '2026-12-05');
    expect(r.status).toBe('incomplete');
    expect(r.missing[0].message).toMatch(/Card debt/);
  });

  it('sets aside everything due before payday and keeps projected income separate', () => {
    const d = data({
      accounts: [checking(100_000), card(20_000)],
      incomeSources: [income({ nextPayDate: '2026-12-11' })],
      bills: [
        bill('overdue', { amountCents: 5_000, dueDate: '2026-12-03' }),
        bill('soon', { amountCents: 10_000, dueDate: '2026-12-08' }),
        bill('after-payday', { amountCents: 70_000, dueDate: '2026-12-12' }),
        bill('on-card', { amountCents: 4_000, dueDate: '2026-12-07', accountId: 'card' }),
      ],
      debts: [{ ...base('d1'), name: 'Loan', debtType: 'personal', balanceCents: 50_000, minimumPaymentCents: 6_000, nextDueDate: '2026-12-09' } as Debt],
      goals: [{ ...base('g'), name: 'Fund', goalType: 'emergency', targetCents: 100_000, savedCents: 0, priority: 'high', monthlyContributionCents: 8_000 } as Goal],
      goalContributions: [{ ...base('gc'), goalId: 'g', date: '2026-12-02', amountCents: 3_000 }],
      subscriptions: [{ ...base('s'), name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2026-12-09', status: 'active' } as Subscription],
      categories: [{ ...base('food'), name: 'Groceries', kind: 'expense', monthlyBudgetCents: 40_000, isEssential: true } as Category],
      transactions: [tx('pend', { status: 'pending', amountCents: 2_000 }), tx('food', { categoryId: 'food', amountCents: 10_000 })],
    });
    const r = computeSafeToSpend(d, '2026-12-05');
    expect(r.until).toBe('2026-12-10');
    expect(r.days).toBe(6);
    const byKey = Object.fromEntries(r.lines.map((l) => [l.key, l.amount]));
    // food purchase is cleared and after the anchor, so it already reduced the balance
    expect(byKey.cash).toBe(90_000);
    expect(byKey.pending).toBe(-2_000);
    expect(byKey.bills).toBe(-15_000); // overdue + soon; card bill and after-payday bill excluded
    expect(byKey.debts).toBe(-6_000);
    expect(byKey.savings).toBe(-5_000);
    expect(byKey.subscriptions).toBe(-1_000);
    // 30,000 left of the grocery budget; 6 of 27 remaining days in December
    expect(byKey.essentials).toBe(-Math.round(30_000 * (6 / 27)));
    expect(r.amount).toBe(90_000 - 2_000 - 15_000 - 6_000 - 5_000 - 1_000 + byKey.essentials);
    expect(r.projected).toEqual({ date: '2026-12-11', amount: 150_000, name: 'Job' });
    expect(r.status).toBe('complete');
  });

  it('can be negative, and flags stale balances as an estimate', () => {
    const r = computeSafeToSpend(data({ accounts: [checking(1_000, { balanceAsOf: '2026-10-01' })], bills: [bill('rent', { amountCents: 5_000 })] }), '2026-12-05');
    expect(r.amount).toBe(-4_000);
    expect(r.perDay).toBe(0);
    expect(r.status).toBe('estimate');
    expect(r.warnings.join(' ')).toMatch(/last checked 65 days ago/);
  });
});

describe('obligations and priorities', () => {
  const d = data({
    accounts: [checking()],
    bills: [bill('late', { dueDate: '2026-12-03' }), bill('today', { dueDate: '2026-12-05' }), bill('week', { dueDate: '2026-12-09' }), bill('later', { dueDate: '2026-12-30' }), bill('auto', { dueDate: '2026-12-06', autopay: true })],
    incomeSources: [income({ nextPayDate: '2026-12-11' })],
    subscriptions: [{ ...base('s'), name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2026-11-15', status: 'active' } as Subscription],
  });

  it('groups overdue, today, this week, subscriptions and paydays', () => {
    const items = buildObligations(d, '2026-12-05');
    const summary = items.map((i) => `${i.group}:${i.title}:${i.date}`);
    expect(summary).toEqual([
      'overdue:late:2026-12-03', 'today:today:2026-12-05', 'week:auto:2026-12-06', 'week:week:2026-12-09', 'paydays:Job:2026-12-11', 'subscriptions:Music:2026-12-15',
    ]);
  });

  it('puts the most urgent things first and respects "Not now"', () => {
    const settings = mergeSettings(DEFAULT_SETTINGS, {});
    const tasks = buildPriorities(d, settings, '2026-12-05');
    expect(tasks.slice(0, 2).map((t) => t.title)).toEqual(['Pay late', 'Pay today']);
    const skipped = mergeSettings(settings, { dashboard: { skipped: { date: '2026-12-05', ids: [tasks[0].id] } } });
    expect(buildPriorities(d, skipped, '2026-12-05')[0].title).toBe('Pay today');
  });
});

describe('charts', () => {
  it('budget vs actual includes uncategorised spending and never transfers', () => {
    const d = data({
      categories: [{ ...base('food'), name: 'Food', kind: 'expense', monthlyBudgetCents: 30_000 } as Category, { ...base('fun'), name: 'Fun', kind: 'expense' } as Category],
      transactions: [tx('a', { categoryId: 'food', amountCents: 12_000 }), tx('b', { amountCents: 500 }), tx('c', { kind: 'transfer', transferAccountId: 'sav', categoryId: 'food', amountCents: 99_000 })],
    });
    expect(budgetVsActual(d, '2026-12')).toEqual([
      { id: 'food', name: 'Food', budget: 30_000, actual: 12_000, isEssential: false },
      { id: '', name: 'No category', budget: null, actual: 500, isEssential: false },
    ]);
  });

  it('debt progress and spending trend', () => {
    const d = data({
      debts: [{ ...base('d'), name: 'Loan', debtType: 'personal', balanceCents: 7_500, originalBalanceCents: 10_000, minimumPaymentCents: 100 } as Debt],
      transactions: [tx('n', { date: '2026-11-03', amountCents: 400 }), tx('d', { amountCents: 600 }), tx('bill', { linkedTable: 'bills', amountCents: 9_000 })],
    });
    expect(debtProgress(d)[0]).toMatchObject({ paid: 2_500, progress: 0.25, estimated: false });
    expect(spendingTrend(d, '2026-12', 3)).toEqual([{ month: '2026-10', amount: 0 }, { month: '2026-11', amount: 400 }, { month: '2026-12', amount: 600 }]);
  });
});

describe('periods and routines', () => {
  it('handles month and week boundaries', () => {
    expect(addMonthsToKey('2026-12', 1)).toBe('2027-01');
    expect(addMonthsToKey('2026-01', -1)).toBe('2025-12');
    expect(monthRange('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(weekStart('2026-12-06', 1)).toBe('2026-11-30'); // Sunday -> Monday start
    expect(weekStart('2026-12-06', 0)).toBe('2026-12-06');
  });

  it('routines reset each period', () => {
    let settings = mergeSettings(DEFAULT_SETTINGS, {});
    settings = mergeSettings(settings, toggleRoutineItem(settings, 'weekly', '2026-12-02', 'w-log-spending', true));
    expect(routineState(settings, 'weekly', '2026-12-04').done).toEqual(['w-log-spending']);
    expect(routineState(settings, 'weekly', '2026-12-08').done).toEqual([]); // next week
  });
});

describe('quick actions (database)', () => {
  beforeEach(resetDb);

  async function seed() {
    const acct = await repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: 100_000, openingDate: '2026-12-01', includeInNetWorth: true });
    const cardAcct = await repo('accounts').create({ name: 'Card', type: 'credit_card', openingBalanceCents: 30_000, openingDate: '2026-12-01', includeInNetWorth: true });
    return { acct, cardAcct };
  }

  it('records a bill payment once against its due date, and can be undone', async () => {
    const { acct } = await seed();
    const b = await repo('bills').create({ name: 'Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-01', accountId: acct.id, autopay: false, isEssential: true });
    const undo = await recordBillPayment({ billId: b.id, paidDate: '2026-12-01', amountCents: 120_000, accountId: acct.id }, '2026-12-01');
    expect((await db.bills.get(b.id))?.dueDate).toBe('2026-12-01'); // the bill definition is not changed
    expect((await db.billPayments.toArray())[0].occurrenceId).toBeTruthy();
    expect(await db.billPayments.count()).toBe(1);
    const [t] = await db.transactions.toArray();
    expect(t).toMatchObject({ kind: 'expense', linkedTable: 'bills', linkedId: b.id, linkedDate: '2026-12-01' });

    await expect(recordBillPayment({ billId: b.id, dueDate: '2026-12-01', paidDate: '2026-12-02', amountCents: 120_000, accountId: acct.id }, '2026-12-01')).rejects.toBeInstanceOf(DuplicateError);
    expect(await db.billPayments.count()).toBe(1);
    expect(await db.transactions.count()).toBe(1);

    await undoAction(undo);
    expect(await db.billPayments.count()).toBe(0);
    expect(await db.transactions.count()).toBe(0);
  });

  it('logs a paycheck once per scheduled payday', async () => {
    const { acct } = await seed();
    const src = await repo('incomeSources').create({ name: 'Job', amountCents: 150_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2026-12-11', accountId: acct.id });
    await logPaycheck({ incomeSourceId: src.id, date: '2026-12-11', amountCents: 149_000 });
    expect((await db.incomeSources.get(src.id))?.nextPayDate).toBe('2026-12-25');
    await expect(logPaycheck({ incomeSourceId: src.id, scheduledDate: '2026-12-11', date: '2026-12-11', amountCents: 149_000 })).rejects.toThrow(/already logged/);
    expect(await db.transactions.count()).toBe(1);
  });

  it('a debt payment to a tracked card is a transfer; duplicates for the same due date are refused', async () => {
    const { acct, cardAcct } = await seed();
    const debt = await repo('debts').create({ name: 'Card', debtType: 'credit_card', balanceCents: 30_000, minimumPaymentCents: 3_000, nextDueDate: '2026-12-15', accountId: cardAcct.id });
    await recordDebtPayment({ debtId: debt.id, date: '2026-12-10', amountCents: 5_000, accountId: acct.id });
    const after = (await db.debts.get(debt.id))!;
    expect(after).toMatchObject({ balanceCents: 25_000, originalBalanceCents: 30_000, nextDueDate: '2027-01-15' });
    const [t] = await db.transactions.toArray();
    expect(t).toMatchObject({ kind: 'transfer', accountId: acct.id, transferAccountId: cardAcct.id });
    await expect(recordDebtPayment({ debtId: debt.id, date: '2026-12-10', amountCents: 5_000, accountId: acct.id, coversDueDate: false })).rejects.toMatchObject({ canOverride: true });
    await recordDebtPayment({ debtId: debt.id, date: '2026-12-10', amountCents: 5_000, accountId: acct.id, coversDueDate: false, allowDuplicate: true });
    expect(await db.debtPayments.count()).toBe(2);
  });

  it('a savings contribution updates the goal and moves money between accounts', async () => {
    const { acct } = await seed();
    const sav = await repo('accounts').create({ name: 'Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2026-12-01', includeInNetWorth: true });
    const goal = await repo('goals').create({ name: 'Fund', goalType: 'emergency', targetCents: 100_000, savedCents: 1_000, priority: 'high', accountId: sav.id });
    await addSavingsContribution({ goalId: goal.id, date: '2026-12-05', amountCents: 2_500, fromAccountId: acct.id });
    expect((await db.goals.get(goal.id))?.savedCents).toBe(3_500);
    const [t] = await db.transactions.toArray();
    expect(t).toMatchObject({ kind: 'transfer', accountId: acct.id, transferAccountId: sav.id });
    await expect(addSavingsContribution({ goalId: goal.id, date: '2026-12-05', amountCents: 2_500, fromAccountId: acct.id })).rejects.toBeInstanceOf(DuplicateError);
  });

  it('warns about identical transactions but allows them on request', async () => {
    const { acct } = await seed();
    const input = { date: '2026-12-05', description: 'Coffee', amountCents: '4.50', kind: 'expense', accountId: acct.id };
    await addTransaction(input);
    await expect(addTransaction(input)).rejects.toMatchObject({ canOverride: true });
    await addTransaction(input, { allowDuplicate: true });
    expect(await db.transactions.count()).toBe(2);
    await expect(addTransaction({ ...input, kind: 'transfer', transferAccountId: acct.id })).rejects.toThrow(/different account/);
  });

  it('updating a balance reconciles it: the difference is saved as an adjustment entry, and can be undone', async () => {
    const { acct } = await seed();
    const day = new Date().toISOString().slice(0, 10);
    await addTransaction({ date: day, description: 'Lunch', amountCents: '10', kind: 'expense', accountId: acct.id });
    const balance = async () => currentBalance((await db.accounts.get(acct.id))!, await db.transactions.toArray());
    expect(await balance()).toBe(99_000);
    const undo = await updateAccountBalance(acct.id, 80_000);
    expect(await balance()).toBe(80_000);
    const adjustment = (await db.transactions.toArray()).find((t) => t.kind === 'adjustment')!;
    expect(adjustment.amountCents).toBe(-19_000);
    expect(await db.reconciliations.count()).toBe(1);
    await undoAction(undo);
    expect(await balance()).toBe(99_000);
    expect(await db.reconciliations.count()).toBe(0);
  });

  it('records a subscription charge once per renewal', async () => {
    const sub = await repo('subscriptions').create({ name: 'Music', amountCents: 999, frequency: 'monthly', nextRenewalDate: '2026-12-09', status: 'active' });
    await recordSubscriptionCharge({ subscriptionId: sub.id, date: '2026-12-09', amountCents: 999 });
    expect((await db.subscriptions.get(sub.id))?.nextRenewalDate).toBe('2027-01-09');
    await expect(recordSubscriptionCharge({ subscriptionId: sub.id, renewalDate: '2026-12-09', date: '2026-12-09', amountCents: 999 })).rejects.toThrow(/already recorded/);
  });
});

describe('database upgrades', () => {
  it('opens a version 1 database with its data intact', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v1 = new Dexie(DB_NAME);
    v1.version(1).stores({ accounts: 'id, name, type, archived, isDemo', transactions: 'id, date, accountId, categoryId, kind, archived, isDemo', billPayments: 'id, billId, dueDate, paidDate, archived, isDemo', settings: 'key' });
    await v1.open();
    await v1.table('accounts').add({ ...base('a1'), name: 'Old account', type: 'checking', balanceCents: 4200, includeInNetWorth: true });
    v1.close();

    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    const account = (await upgraded.accounts.get('a1'))!;
    expect(account.name).toBe('Old account');
    expect(currentBalance(account, [])).toBe(4200);
    expect(await upgraded.debtPayments.count()).toBe(0);
    upgraded.close();
    await db.open();
  });

  it('version 3 → 4 keeps bill payments and attaches them to due dates', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v3 = new Dexie(DB_NAME);
    v3.version(3).stores({ bills: 'id, dueDate, accountId, categoryId, archived, isDemo', billPayments: 'id, billId, dueDate, paidDate, [billId+dueDate], transactionId, archived, isDemo', transactions: 'id, date, accountId, transferAccountId, categoryId, kind, linkedId, archived, isDemo', settings: 'key' });
    await v3.open();
    await v3.table('bills').add({ ...base('rent'), name: 'Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-01-01', autopay: false, isEssential: true });
    await v3.table('billPayments').bulkAdd([
      { ...base('p1'), billId: 'rent', dueDate: '2026-12-01', paidDate: '2026-11-30', amountCents: 60_000, transactionId: 't1' },
      { ...base('p2'), billId: 'rent', dueDate: '2026-12-01', paidDate: '2026-12-01', amountCents: 60_000, transactionId: null },
    ]);
    v3.close();

    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    const [occ] = await upgraded.billOccurrences.toArray();
    expect(occ).toMatchObject({ billId: 'rent', scheduledDate: '2026-12-01', dueDate: '2026-12-01', amountDueCents: 120_000 });
    const payments = await upgraded.billPayments.toArray();
    expect(payments.every((p) => p.occurrenceId === occ.id)).toBe(true);
    expect(payments.find((p) => p.id === 'p1')!.createdTransaction).toBe(true);
    expect(await upgraded.bills.get('rent')).toMatchObject({ status: 'active', remindersEnabled: true, dueDate: '2027-01-01' });
    upgraded.close();
    await db.open();
  });

  it('version 2 → 3 keeps every balance exactly the same and renames old types', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v2 = new Dexie(DB_NAME);
    v2.version(2).stores({ accounts: 'id, name, type, archived, isDemo', transactions: 'id, date, accountId, transferAccountId, categoryId, kind, linkedId, archived, isDemo', settings: 'key' });
    await v2.open();
    const anchor = { balanceAsOf: '2026-12-01', balanceUpdatedAt: T0, includeInNetWorth: true };
    await v2.table('accounts').bulkAdd([
      { ...base('chk'), name: 'Checking', type: 'checking', balanceCents: 100_000, ...anchor },
      { ...base('card'), name: 'Card', type: 'credit_card', balanceCents: 20_000, ...anchor },
      { ...base('loan'), name: 'Loan', type: 'loan', balanceCents: 500_000, ...anchor },
    ]);
    await v2.table('transactions').bulkAdd([
      // Entered before the balance was confirmed: already part of it.
      { ...base('t-before'), date: '2026-12-01', description: 'Before', amountCents: 5_000, kind: 'expense', status: 'cleared', accountId: 'chk' },
      { ...base('t-spend', { createdAt: LATER }), date: '2026-12-02', description: 'After', amountCents: 2_000, kind: 'expense', status: 'cleared', accountId: 'chk' },
      { ...base('t-pay', { createdAt: LATER }), date: '2026-12-03', description: 'Card payment', amountCents: 3_000, kind: 'transfer', status: 'cleared', accountId: 'chk', transferAccountId: 'card' },
      { ...base('t-old', { createdAt: LATER }), date: '2026-11-01', description: 'Old import', amountCents: 9_999, kind: 'expense', status: 'cleared', accountId: 'chk' },
    ]);
    v2.close();

    const upgraded = new SteadyDatabase();
    await upgraded.open();
    const txs = await upgraded.transactions.toArray();
    const get = async (id: string) => (await upgraded.accounts.get(id))!;
    expect(currentBalance(await get('chk'), txs)).toBe(100_000 - 2_000 - 3_000);
    expect(currentBalance(await get('card'), txs)).toBe(20_000 - 3_000);
    expect(currentBalance(await get('loan'), txs)).toBe(500_000);
    expect((await get('loan')).type).toBe('personal_loan');
    expect(await upgraded.balanceSnapshots.count()).toBe(3);
    upgraded.close();
    await db.open();
  });
});
