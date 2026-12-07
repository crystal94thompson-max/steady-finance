// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { previewCsvImport } from '../db/csv';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import type { Account, BudgetAdjustment, Category, IncomeSource, SpendingChallenge, Transaction } from '../db/types';
import { resetDb } from '../test/resetDb';
import { DuplicateError, recordDebtPayment, undoAction } from './actions';
import { budgetVsActual } from './charts';
import { loadFinanceData } from './data';
import { currentBalance } from './ledger';
import { computeSafeToSpend } from './safeToSpend';
import { DEFAULT_SETTINGS, mergeSettings, type AppSettings } from '../db/settings';
import { spendingReminder } from './priorities';
import {
  averageDaily, budgetStatus, byCategory, byMerchant, byNecessity, categoryTree, challengeProgress, comparePeriods, debtCosts, merchantSuggestions,
  monthlyBudgetEquivalent, normalizeMerchant, periodFor, refundableCents, reviewInbox, spendingRows, splitProblem, suggestCategory, suggestRules,
} from './spending';
import {
  addDefaultCategories, approveRule, archiveCategory, buyPurchaseIdea, bulkAddTransactions, createCategory, createTransaction, deleteCheck, deleteTransaction,
  duplicateTransaction, importTransactions, markAsTransfer, moveBudget, moveCategory, refundTransaction, reviewTransactions, savePurchaseIdea, splitTransaction,
  unsplitTransaction, updateTransaction,
} from './spendingActions';

const TODAY = '2026-12-06';
const T0 = '2026-09-01T12:00:00.000Z';
const base = (id: string, extra: object = {}) => ({ id, createdAt: T0, updatedAt: T0, archived: 0 as const, archivedAt: null, isDemo: 0 as const, notes: '', ...extra });
const cat = (id: string, over: Partial<Category> = {}): Category => ({ ...base(id), name: id, kind: 'expense', budgetCents: null, budgetPeriod: 'monthly', ...over } as Category);
const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  ...base(id), date: TODAY, description: 'Shop', amountCents: 1_000, kind: 'expense', status: 'cleared', accountId: 'a1', categoryId: 'food', ...over,
} as Transaction);
const opts = { today: TODAY, weekStartsOn: 0 as const, warnAtBps: 8000 };
const input = (over: { transactions?: Transaction[]; categories?: Category[]; budgetAdjustments?: BudgetAdjustment[]; incomeSources?: IncomeSource[] }) => ({
  transactions: [], categories: [], budgetAdjustments: [], incomeSources: [], ...over,
});

async function checking(balance = 100_000): Promise<Account> {
  return repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: balance, openingDate: '2026-01-01', includeInNetWorth: true } as never);
}

beforeEach(resetDb);

describe('categories', () => {
  it('builds a tree in the chosen order and leaves archived ones out', () => {
    const tree = categoryTree([
      cat('b', { name: 'B', sortOrder: 1 }), cat('a', { name: 'A', sortOrder: 0 }), cat('a1', { name: 'A one', parentId: 'a' }),
      cat('old', { name: 'Old', archived: 1 }), cat('inc', { name: 'Pay', kind: 'income' }),
    ]);
    expect(tree.map((n) => n.category.name)).toEqual(['A', 'B']);
    expect(tree[0].children.map((c) => c.name)).toEqual(['A one']);
  });

  it('adds the suggested categories once, with no budgets', async () => {
    expect(await addDefaultCategories()).toBe(13);
    expect(await addDefaultCategories()).toBe(0);
    const all = await db.categories.toArray();
    expect(all.map((c) => c.name)).toContain('Pet care');
    expect(all.every((c) => !c.budgetCents)).toBe(true);
  });

  it('creates, reorders and archives categories while keeping past transactions', async () => {
    const a = await createCategory({ name: 'Groceries' });
    const b = await createCategory({ name: 'Dining out' });
    const sub = await createCategory({ name: 'Coffee', parentId: b.id });
    await expect(createCategory({ name: 'groceries' })).rejects.toThrow(/already/);
    await moveCategory(b.id, -1);
    let tree = categoryTree(await db.categories.toArray());
    expect(tree.map((n) => n.category.name)).toEqual(['Dining out', 'Groceries']);
    const acct = await checking();
    await createTransaction({ date: TODAY, description: 'Cafe', amountCents: 450, kind: 'expense', accountId: acct.id, categoryId: b.id, subcategoryId: sub.id });
    const undo = await archiveCategory(b.id);
    tree = categoryTree(await db.categories.toArray());
    expect(tree.map((n) => n.category.name)).toEqual(['Groceries']);
    const kept = (await db.transactions.toArray())[0];
    expect(kept.categoryId).toBe(b.id);
    await undoAction(undo);
    expect((await db.categories.get(sub.id))!.archived).toBe(0);
    expect(a.id).toBeTruthy();
  });
});

describe('budget periods', () => {
  it('works out weekly, monthly, custom and paycheck periods', () => {
    const ctx = { weekStartsOn: 1 as const, incomeSources: [] as IncomeSource[] };
    expect(periodFor(cat('w', { budgetPeriod: 'weekly' }), '2026-12-06', ctx)).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(periodFor(cat('m'), '2026-12-06', ctx)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(periodFor(cat('c', { budgetPeriod: 'custom', budgetEveryDays: 10, budgetStart: '2026-11-20' }), '2026-12-06', ctx)).toEqual({ start: '2026-11-30', end: '2026-12-09' });
    const pay = { ...base('p'), name: 'Job', amountCents: 100_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2026-12-11' } as IncomeSource;
    expect(periodFor(cat('p', { budgetPeriod: 'paycheck' }), '2026-12-06', { ...ctx, incomeSources: [pay] })).toEqual({ start: '2026-11-27', end: '2026-12-10' });
    // No paycheck yet: a monthly period is used instead.
    expect(periodFor(cat('p', { budgetPeriod: 'paycheck' }), '2026-12-06', ctx)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(monthlyBudgetEquivalent(cat('w', { budgetPeriod: 'weekly', budgetCents: 1_200 }), ctx)).toBe(5_200);
  });
});

describe('budget status', () => {
  const food = cat('food', { budgetCents: 10_000 });

  it('shows budgeted, actual, pending, remaining, % used and a projection', () => {
    const s = budgetStatus(food, input({ categories: [food], transactions: [tx('1', { amountCents: 3_000, date: '2026-12-02' }), tx('2', { amountCents: 1_000, status: 'pending' }), tx('old', { date: '2026-11-30' })] }), opts);
    expect(s.budgetedCents).toBe(10_000);
    expect(s.actualCents).toBe(3_000);
    expect(s.pendingCents).toBe(1_000);
    expect(s.remainingCents).toBe(6_000);
    expect(s.usedFraction).toBeCloseTo(0.4);
    expect(s.projectedCents).toBe(Math.round((4_000 / 6) * 31));
    expect(s.projectedIsEstimate).toBe(true);
    expect(s.level).toBe('ok');
  });

  it('warns at the threshold and says plainly when more was spent than planned', () => {
    const warn = budgetStatus(cat('food', { budgetCents: 10_000, warnAtBps: 5000 }), input({ transactions: [tx('1', { amountCents: 6_000 })] }), opts);
    expect(warn.level).toBe('warn');
    const over = budgetStatus(food, input({ transactions: [tx('1', { amountCents: 12_000 })] }), opts);
    expect(over.level).toBe('over');
    expect(over.remainingCents).toBe(-2_000);
  });

  it('counts subcategories toward their main category and refunds against the original category', () => {
    const coffee = cat('coffee', { parentId: 'food' });
    const purchase = tx('p', { amountCents: 4_000, categoryId: 'coffee' });
    const refund = tx('r', { kind: 'refund', amountCents: 1_500, categoryId: null, refundOfId: 'p' });
    const s = budgetStatus(food, input({ categories: [food, coffee], transactions: [purchase, refund] }), opts);
    expect(s.actualCents).toBe(2_500);
  });

  it('never counts transfers, card repayments or income as spending', () => {
    const s = budgetStatus(food, input({ transactions: [tx('t', { kind: 'transfer', transferAccountId: 'card' }), tx('i', { kind: 'income' }), tx('x', { kind: 'adjustment' })] }), opts);
    expect(s.actualCents).toBe(0);
  });

  it('rolls unused budget forward but never carries spending over as a debt', () => {
    const rolling = cat('food', { budgetCents: 10_000, rollover: true, createdAt: '2026-10-01T00:00:00.000Z' });
    // October: 4,000 spent → 6,000 carried. November: 20,000 spent (more than 16,000) → nothing carried.
    let s = budgetStatus(rolling, input({ transactions: [tx('o', { date: '2026-10-10', amountCents: 4_000 })] }), opts, '2026-11-15');
    expect(s.rolloverCents).toBe(6_000);
    expect(s.budgetedCents).toBe(16_000);
    s = budgetStatus(rolling, input({ transactions: [tx('o', { date: '2026-10-10', amountCents: 4_000 }), tx('n', { date: '2026-11-10', amountCents: 20_000 })] }), opts);
    expect(s.rolloverCents).toBe(0);
    expect(s.budgetedCents).toBe(10_000);
  });

  it('applies budget moved between categories to the period it was moved for', () => {
    const fun = cat('fun', { budgetCents: 5_000 });
    const moved = { ...base('m'), date: TODAY, periodDate: TODAY, fromCategoryId: 'food', toCategoryId: 'fun', amountCents: 2_000 } as BudgetAdjustment;
    const data = input({ categories: [food, fun], budgetAdjustments: [moved] });
    expect(budgetStatus(food, data, opts).budgetedCents).toBe(8_000);
    expect(budgetStatus(fun, data, opts).budgetedCents).toBe(7_000);
    expect(budgetStatus(fun, data, opts, '2027-01-05').budgetedCents).toBe(5_000);
  });

  it('feeds monthly budgets to the dashboard chart with subcategories rolled up', async () => {
    const data = { ...(await loadFinanceData()), categories: [food, cat('sub', { parentId: 'food' })], transactions: [tx('1', { categoryId: 'sub', amountCents: 2_500 })] };
    expect(budgetVsActual(data, '2026-12')).toEqual([{ id: 'food', name: 'food', budget: 10_000, actual: 2_500, isEssential: false }]);
  });
});

describe('insights', () => {
  const cats = [cat('food', { isEssential: true }), cat('fun')];
  const rows = spendingRows([
    tx('1', { amountCents: 3_000, date: '2026-12-01', description: 'GROCERY MART #123' }),
    tx('2', { amountCents: 2_000, date: '2026-12-03', description: 'Grocery Mart 4567', status: 'pending' }),
    tx('3', { amountCents: 1_000, date: '2026-12-03', categoryId: 'fun', necessity: 'discretionary', description: 'Cinema' }),
    tx('4', { amountCents: 5_000, kind: 'transfer', date: '2026-12-02' }),
    tx('5', { amountCents: 9_000, date: '2026-11-15' }),
  ], cats, '2026-12-01', '2026-12-31');

  it('totals by category and merchant, keeping pending separate', () => {
    expect(byCategory(rows)).toEqual([{ key: 'food', cleared: 3_000, pending: 2_000 }, { key: 'fun', cleared: 1_000, pending: 0 }]);
    const merchants = byMerchant(rows);
    expect(merchants[0]).toMatchObject({ key: 'grocery mart', cleared: 3_000, pending: 2_000, count: 2 });
    expect(normalizeMerchant('SQ *COFFEE HOUSE #0042')).toBe('sq coffee house');
  });

  it('splits essential from discretionary and works out a daily average', () => {
    const n = byNecessity(rows);
    expect(n.essential.total).toBe(5_000);
    expect(n.discretionary.total).toBe(1_000);
    expect(averageDaily(rows, '2026-12-01', '2026-12-31', TODAY)).toBe(1_000);
  });

  it('compares two periods by category', () => {
    const before = spendingRows([tx('5', { amountCents: 9_000, date: '2026-11-15' })], cats, '2026-11-01', '2026-11-30');
    const c = comparePeriods(rows, before);
    expect(c.changeCents).toBe(-3_000);
    expect(c.categories[0]).toEqual({ categoryId: 'food', current: 5_000, previous: 9_000, change: -4_000 });
  });

  it('counts only the interest of a debt payment as a cost', () => {
    const t = [tx('d', { kind: 'expense', linkedTable: 'debts', linkedId: 'x', amountCents: 10_000, interestCents: 1_200, categoryId: null }), tx('i', { kind: 'interest', amountCents: 300 })];
    expect(debtCosts(t, '2026-12-01', '2026-12-31')).toEqual({ principalCents: 8_800, interestCents: 1_200, chargedInterestCents: 300 });
    expect(spendingRows(t, cats, '2026-12-01', '2026-12-31').map((r) => r.amount)).toEqual([1_200]);
  });
});

describe('entering transactions', () => {
  it('needs only amount, merchant, account and category, and catches duplicates', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries' });
    const { transaction } = await createTransaction({ description: 'Grocery Mart', amountCents: 2_500, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY });
    expect(transaction).toMatchObject({ status: 'cleared', tags: [], needsReview: false });
    await expect(createTransaction({ description: 'grocery mart', amountCents: 2_500, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY })).rejects.toBeInstanceOf(DuplicateError);
    await createTransaction({ description: 'grocery mart', amountCents: 2_500, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY }, { allowDuplicate: true });
    const data = await loadFinanceData();
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(95_000);
    expect(suggestCategory('GROCERY MART', data.transactions, [])).toMatchObject({ categoryId: food.id, from: 'history' });
    expect(merchantSuggestions(data.transactions)).toEqual(['Grocery Mart']);
  });

  it('adds rows in bulk, skipping duplicates and reporting problems', async () => {
    const acct = await checking();
    const row = { description: 'Bakery', amountCents: 600, accountId: acct.id, kind: 'expense', date: TODAY };
    const bad = await bulkAddTransactions([row, { ...row, amountCents: 0 }]);
    expect(bad.errors.map((e) => e.row)).toEqual([2]);
    expect(await db.transactions.count()).toBe(0);
    const ok = await bulkAddTransactions([row, row, { ...row, description: 'Butcher' }]);
    expect(ok.added).toHaveLength(2);
    expect(ok.duplicates).toEqual([2]);
    await undoAction(ok.undo);
    expect(await db.transactions.count()).toBe(0);
  });

  it('edits, duplicates and deletes with undo', async () => {
    const acct = await checking();
    const { transaction } = await createTransaction({ description: 'Lunch', amountCents: 1_200, accountId: acct.id, kind: 'expense', date: '2026-12-01', tags: 'work, food , work' });
    expect(transaction.tags).toEqual(['work', 'food']);
    const edited = await updateTransaction(transaction.id, { amountCents: 1_500, planned: 'unplanned' });
    expect(edited.transaction).toMatchObject({ amountCents: 1_500, planned: 'unplanned', tags: ['work', 'food'] });
    const copy = await duplicateTransaction(transaction.id, { date: TODAY });
    expect(copy.transaction).toMatchObject({ date: TODAY, amountCents: 1_500, description: 'Lunch' });
    const undo = await deleteTransaction(transaction.id);
    expect(await db.transactions.get(transaction.id)).toBeUndefined();
    await undoAction(undo);
    expect(await db.transactions.get(transaction.id)).toBeTruthy();
  });

  it('refuses to delete an entry that belongs to a payment', async () => {
    const acct = await checking();
    const debt = await repo('debts').create({ name: 'Loan', debtType: 'personal', balanceCents: 50_000, minimumPaymentCents: 5_000, nextDueDate: '2026-12-10' } as never);
    await recordDebtPayment({ debtId: debt.id, date: TODAY, amountCents: 5_000, accountId: acct.id, interestCents: 800 });
    const paid = (await db.transactions.toArray())[0];
    expect(paid.interestCents).toBe(800);
    expect((await db.debts.get(debt.id))!.balanceCents).toBe(45_000);
    expect((await deleteCheck(paid.id)).blockedBy).toMatch(/debt payment/);
    await expect(deleteTransaction(paid.id)).rejects.toThrow(/debt payment/);
  });
});

describe('refunds and splits', () => {
  it('refunds to the original category and account, never more than the purchase', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries', budgetCents: 10_000 });
    const { transaction } = await createTransaction({ description: 'Shop', amountCents: 4_000, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY });
    const { transaction: refund } = await refundTransaction(transaction.id, { amountCents: 1_500 });
    expect(refund).toMatchObject({ kind: 'refund', categoryId: food.id, accountId: acct.id, refundOfId: transaction.id });
    await expect(refundTransaction(transaction.id, { amountCents: 3_000 })).rejects.toThrow(/more than what is left/);
    const data = await loadFinanceData();
    expect(refundableCents(transaction, data.transactions)).toBe(2_500);
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(97_500);
    expect(budgetStatus(data.categories[0], data, opts).actualCents).toBe(2_500);
  });

  it('splits a purchase across categories without changing the balance, and joins it back', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries' });
    const home = await createCategory({ name: 'Household' });
    const { transaction } = await createTransaction({ description: 'Superstore', amountCents: 10_000, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY });
    expect(splitProblem(10_000, [{ amountCents: 6_000 }, { amountCents: 3_000 }])).toMatch(/less than/);
    await expect(splitTransaction(transaction.id, [{ amountCents: 6_000, categoryId: food.id }, { amountCents: 5_000, categoryId: home.id }])).rejects.toThrow(/more than/);
    const undo = await splitTransaction(transaction.id, [{ amountCents: 6_000, categoryId: food.id }, { amountCents: 4_000, categoryId: home.id }]);
    let data = await loadFinanceData();
    expect(data.transactions).toHaveLength(2);
    expect(new Set(data.transactions.map((t) => t.splitGroupId))).toEqual(new Set([transaction.id]));
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(90_000);
    expect(byCategory(spendingRows(data.transactions, data.categories, TODAY, TODAY)).map((b) => [b.key, b.cleared])).toEqual([[food.id, 6_000], [home.id, 4_000]]);
    await expect(updateTransaction(transaction.id, { amountCents: 1 })).rejects.toThrow(/split/);
    // Deleting a part removes the whole purchase.
    expect((await deleteCheck(data.transactions[1].id)).parts).toHaveLength(2);
    await unsplitTransaction(transaction.id);
    data = await loadFinanceData();
    expect(data.transactions).toHaveLength(1);
    expect(data.transactions[0]).toMatchObject({ amountCents: 10_000, splitGroupId: null });
    expect(undo.created).toHaveLength(1);
  });
});

describe('import and review', () => {
  it('imports a CSV into the review inbox, skipping duplicates and applying approved rules only', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries' });
    await createTransaction({ description: 'Grocery Mart', amountCents: 2_500, accountId: acct.id, categoryId: food.id, kind: 'expense', date: '2026-12-01' });
    const csv = 'Date,Merchant,Amount,Type,Account\n2026-12-01,Grocery Mart,25.00,expense,Checking\n2026-12-02,GROCERY MART #9,12.00,expense,Checking\n2026-12-03,Online payment thank you,100,expense,Checking\n';
    const preview = await previewCsvImport('transactions', csv);
    expect(preview.duplicateCount).toBe(1);
    const { count } = await importTransactions(preview);
    expect(count).toBe(2);
    const data = await loadFinanceData();
    const inbox = reviewInbox(data.transactions);
    expect(inbox).toHaveLength(2);
    // No rule yet, so nothing was filled in automatically.
    expect(inbox.every((t) => !t.categoryId)).toBe(true);

    const card = await repo('accounts').create({ name: 'Card', type: 'credit_card', openingBalanceCents: 0, openingDate: '2026-01-01', includeInNetWorth: true } as never);
    const payment = inbox.find((t) => t.description.startsWith('Online'))!;
    await markAsTransfer(payment.id, card.id);
    const store = inbox.find((t) => t.description.startsWith('GROCERY'))!;
    await reviewTransactions([store.id], { categoryId: food.id });
    const after = await loadFinanceData();
    expect(reviewInbox(after.transactions)).toHaveLength(0);
    expect(spendingRows(after.transactions, after.categories, '2026-12-01', '2026-12-31').reduce((s, r) => s + r.amount, 0)).toBe(3_700);
  });

  it('suggests rules from reviewed entries and creates them only when approved', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries' });
    for (const d of ['2026-11-01', '2026-11-08', '2026-11-15']) await createTransaction({ description: `GROCERY MART #${d.slice(-2)}`, amountCents: 2_000, accountId: acct.id, categoryId: food.id, kind: 'expense', date: d });
    let data = await loadFinanceData();
    const suggestions = suggestRules(data.transactions, data.categoryRules, []);
    expect(suggestions).toEqual([{ match: 'grocery mart', categoryId: food.id, count: 3 }]);
    expect(suggestRules(data.transactions, data.categoryRules, ['grocery mart'])).toEqual([]);
    expect(await db.categoryRules.count()).toBe(0);

    await createTransaction({ description: 'Grocery Mart 77', amountCents: 999, accountId: acct.id, kind: 'expense', date: TODAY, needsReview: true });
    const { applied } = await approveRule(suggestions[0], { applyToInbox: true });
    expect(applied).toBe(1);
    const { transaction } = await createTransaction({ description: 'grocery mart downtown', amountCents: 500, accountId: acct.id, kind: 'expense', date: TODAY });
    expect(transaction.categoryId).toBe(food.id);
    data = await loadFinanceData();
    expect(suggestRules(data.transactions, data.categoryRules, [])).toEqual([]);
  });
});

describe('budget moves', () => {
  it('moves budget between categories within what is left, and keeps the history', async () => {
    const acct = await checking();
    const food = await createCategory({ name: 'Groceries', budgetCents: 10_000 });
    const fun = await createCategory({ name: 'Fun', budgetCents: 2_000 });
    await createTransaction({ description: 'Shop', amountCents: 7_000, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY });
    await expect(moveBudget({ fromCategoryId: food.id, toCategoryId: fun.id, amountCents: 4_000, date: TODAY })).rejects.toThrow(/up to that much/);
    const undo = await moveBudget({ fromCategoryId: food.id, toCategoryId: fun.id, amountCents: 2_000, date: TODAY, reason: 'Birthday' });
    const data = await loadFinanceData();
    const o = { ...opts, today: new Date().toISOString().slice(0, 10) };
    expect(budgetStatus(data.categories.find((c) => c.id === fun.id)!, data, o, TODAY).budgetedCents).toBe(4_000);
    expect(data.budgetAdjustments[0]).toMatchObject({ reason: 'Birthday', amountCents: 2_000 });
    await undoAction(undo);
    expect(await db.budgetAdjustments.count()).toBe(0);
  });
});

describe('optional tools', () => {
  it('saves a purchase to think about without recording a transaction, and records it whenever asked', async () => {
    const acct = await checking();
    const idea = await savePurchaseIdea({ item: 'Headphones', priceCents: 12_900, waitHours: 168 });
    expect(idea.status).toBe('waiting');
    expect(await db.transactions.count()).toBe(0);
    // Buying during the wait is never blocked.
    const { transaction } = await buyPurchaseIdea(idea.id, { amountCents: 12_900, accountId: acct.id });
    expect(transaction.description).toBe('Headphones');
    expect(await db.purchaseIdeas.get(idea.id)).toMatchObject({ status: 'bought', transactionId: transaction.id });
  });

  it('tracks a no-spend challenge without erasing progress after a missed day', () => {
    const challenge = { ...base('c'), name: 'Week', startDate: '2026-12-01', endDate: '2026-12-08', categoryIds: ['fun'], allowedCategoryIds: [] } as SpendingChallenge;
    const cats = [cat('fun'), cat('food', { isEssential: true })];
    const p = challengeProgress(challenge, [
      tx('1', { categoryId: 'fun', date: '2026-12-03' }),
      tx('2', { categoryId: 'food', date: '2026-12-04' }),
      tx('3', { categoryId: 'fun', date: '2026-12-05', necessity: 'essential' }),
    ], cats, TODAY);
    expect(p.days.map((d) => d.state)).toEqual(['no-spend', 'no-spend', 'spent', 'no-spend', 'no-spend', 'today', 'future', 'future']);
    expect(p.noSpendDays).toBe(4);
    expect(p.bestStreak).toBe(2);
    expect(p.currentStreak).toBe(2);
    expect(p.daysSoFar).toBe(5);
  });
});

describe('optional reminders', () => {
  const withPrefs = (spending: Partial<AppSettings['spending']>) => mergeSettings(DEFAULT_SETTINGS, { spending });
  const data = (transactions: Transaction[], categories: Category[] = []) => ({ ...input({ transactions, categories }), accounts: [], bills: [], billOccurrences: [], debts: [], goals: [], subscriptions: [], reminders: [] } as never);

  it('stays silent unless turned on, and gives at most one gentle note', () => {
    const old = tx('t1', { createdAt: '2026-11-20T10:00:00.000Z', date: '2026-11-20' });
    const food = cat('food', { budgetCents: 1_000, budgetPeriod: 'monthly' });
    expect(spendingReminder(data([old], [food]), DEFAULT_SETTINGS, TODAY)).toBeNull();
    const all = withPrefs({ remindToLog: true, notifyBudgets: true, remindWeeklyReview: true });
    const note = spendingReminder(data([old, tx('t2', { createdAt: '2026-11-20T10:00:00.000Z' })], [food]), all, TODAY);
    expect(note?.title).toContain('food');
    expect(note?.href).toBe('/spending');
    const logOnly = spendingReminder(data([old]), withPrefs({ remindToLog: true }), TODAY);
    expect(logOnly?.title).toBe('Add any recent spending');
    expect(logOnly?.detail).toContain('16 days');
    expect(spendingReminder(data([tx('t3', { createdAt: `${TODAY}T08:00:00.000Z` })]), withPrefs({ remindToLog: true }), TODAY)).toBeNull();
  });

  it('nudges about the weekly review late in the week, only while the checklist is unfinished', () => {
    const on = withPrefs({ remindWeeklyReview: true });
    expect(spendingReminder(data([]), on, '2026-12-06')).toBeNull(); // Sunday, start of the week
    expect(spendingReminder(data([]), on, '2026-12-11')?.title).toBe('Weekly spending review');
    const finished = withPrefs({ remindWeeklyReview: true, weeklyReview: { week: '2026-12-06', done: ['pending', 'missing', 'budgets', 'receipts'] } });
    expect(spendingReminder(data([]), finished, '2026-12-11')).toBeNull();
  });
});

describe('debt payments with interest', () => {
  it('validates the interest part', async () => {
    const debt = await repo('debts').create({ name: 'Card', balanceCents: 50_000, minimumPaymentCents: 2_500 } as never);
    await expect(recordDebtPayment({ debtId: debt.id, date: TODAY, amountCents: 2_500, interestCents: 3_000 })).rejects.toThrow(/between zero/);
  });
});

describe('safe-to-spend', () => {
  it('reserves what is left of essential budgets in their own period', async () => {
    const acct = await checking(100_000);
    const food = await createCategory({ name: 'Groceries', budgetCents: 10_000, isEssential: true, budgetPeriod: 'weekly' });
    await createTransaction({ description: 'Shop', amountCents: 4_000, accountId: acct.id, categoryId: food.id, kind: 'expense', date: TODAY });
    const safe = computeSafeToSpend(await loadFinanceData(), TODAY);
    const line = safe.lines.find((l) => l.key === 'essentials')!;
    // Sunday 6 Dec is the first day of the week: 6,000 left, all within the safe-to-spend window.
    expect(line.amount).toBe(-6_000);
  });
});

describe('version 5 → 6 upgrade', () => {
  it('turns monthly budgets into budgets with a period and keeps every transaction', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v5 = new Dexie(DB_NAME);
    v5.version(5).stores({ categories: 'id, name, kind, archived, isDemo', transactions: 'id, date, accountId, transferAccountId, categoryId, kind, linkedId, archived, isDemo', settings: 'key' });
    await v5.open();
    await v5.table('categories').bulkAdd([cat('food', { budgetCents: undefined, budgetPeriod: undefined, monthlyBudgetCents: 45_000 }), cat('fun', { budgetCents: undefined, budgetPeriod: undefined })]);
    await v5.table('transactions').bulkAdd([tx('t1', { categoryId: 'food' })]);
    v5.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    expect(await upgraded.categories.get('food')).toMatchObject({ budgetCents: 45_000, budgetPeriod: 'monthly', parentId: null });
    expect(await upgraded.categories.get('fun')).toMatchObject({ budgetCents: null, budgetPeriod: 'monthly' });
    expect(await upgraded.transactions.get('t1')).toMatchObject({ amountCents: 1_000, categoryId: 'food' });
    expect(await upgraded.budgetAdjustments.count()).toBe(0);
    upgraded.close();
    await db.open();
  });
});
