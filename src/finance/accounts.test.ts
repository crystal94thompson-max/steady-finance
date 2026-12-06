// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { commitCsvImport, mapHeaders, previewCsvImport } from '../db/csv';
import { db, SteadyDatabase } from '../db/database';
import { ENTITIES } from '../db/entities';
import { repo } from '../db/repository';
import type { Account, AccountGroup, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { resetDb } from '../test/resetDb';
import {
  accountActivityCount, archiveAccount, createAccount, createGroup, deleteGroup, moveAccount, reconcileAccount, saveWizardAccount, takeDailySnapshots,
} from './accounts';
import { accountLedger, accountSummary, buildAccountSections, unlinkedTransactions } from './accountView';
import { addTransaction, undoAction } from './actions';
import { budgetVsActual, spendingTrend } from './charts';
import { EMPTY_FINANCE_DATA, loadFinanceData, type FinanceData } from './data';
import {
  availableBalance, balanceAt, creditAvailable, currentBalance, everydaySpendingAmount, isBalanceStale, spendingAmount, transactionEffect,
} from './ledger';
import { computeNetWorth, netWorthHistory } from './netWorth';
import { computeOverview } from './overview';
import { computeSafeToSpend } from './safeToSpend';

const T0 = '2026-12-01T09:00:00.000Z';
const base = (id: string, extra: object = {}) => ({ id, createdAt: T0, updatedAt: T0, archived: 0 as const, archivedAt: null, isDemo: 0 as const, ...extra });
const acct = (id: string, type: Account['type'], opening: number | null, extra: Partial<Account> = {}): Account => ({
  ...base(id), name: id, type, openingBalanceCents: opening, openingDate: '2026-11-01', balanceAsOf: '2026-12-01', includeInNetWorth: true, ...extra,
});
let n = 0;
const tx = (extra: Partial<Transaction>): Transaction => ({ ...base(`t${++n}`), date: '2026-11-15', description: 'x', amountCents: 1_000, kind: 'expense', status: 'cleared', accountId: 'chk', ...extra });
const data = (extra: Partial<FinanceData>): FinanceData => ({ ...EMPTY_FINANCE_DATA, ...extra });

const chk = acct('chk', 'checking', 100_000);
const card = acct('card', 'credit_card', 20_000, { creditLimitCents: 300_000 });
const sav = acct('sav', 'savings', 50_000);

beforeEach(resetDb);

describe('transaction kinds and the ledger', () => {
  it('handles every kind with the right sign, for assets and for money owed', () => {
    const refund = tx({ kind: 'refund', accountId: 'card', amountCents: 2_000 });
    const interest = tx({ kind: 'interest', accountId: 'card', amountCents: 500 });
    const up = tx({ kind: 'adjustment', accountId: 'chk', amountCents: 1_200 });
    const down = tx({ kind: 'adjustment', accountId: 'chk', amountCents: -300 });
    const income = tx({ kind: 'income', amountCents: 40_000 });
    expect(currentBalance(card, [refund, interest])).toBe(20_000 - 2_000 + 500);
    expect(currentBalance(chk, [up, down, income])).toBe(100_000 + 1_200 - 300 + 40_000);
    // An adjustment never touches another account, even in a transfer slot.
    expect(transactionEffect({ ...up, transferAccountId: 'card' }, card)).toBe(0);
  });

  it('a transfer moves money between two accounts without creating or losing any', () => {
    const move = tx({ kind: 'transfer', accountId: 'chk', transferAccountId: 'sav', amountCents: 10_000 });
    expect(currentBalance(chk, [move]) + currentBalance(sav, [move])).toBe(150_000);
    expect(spendingAmount(move)).toBe(0);
    expect(everydaySpendingAmount(move)).toBe(0);
  });

  it('never counts transfers, card repayments, interest or adjustments as spending; refunds reduce it', () => {
    const txs = [
      tx({ kind: 'expense', accountId: 'card', amountCents: 6_000, date: '2026-12-02' }), // card purchase: counted once
      tx({ kind: 'transfer', accountId: 'chk', transferAccountId: 'card', amountCents: 6_000, date: '2026-12-03' }), // repayment
      tx({ kind: 'transfer', accountId: 'chk', transferAccountId: 'sav', amountCents: 5_000, date: '2026-12-03' }),
      tx({ kind: 'interest', accountId: 'card', amountCents: 400, date: '2026-12-04' }),
      tx({ kind: 'adjustment', accountId: 'chk', amountCents: -900, date: '2026-12-04' }),
      tx({ kind: 'refund', accountId: 'card', amountCents: 1_000, date: '2026-12-05' }),
    ];
    const d = data({ accounts: [chk, card, sav], transactions: txs });
    expect(computeOverview(d, '2026-12').spending).toBe(5_000);
    expect(spendingTrend(d, '2026-12').at(-1)!.amount).toBe(5_000);
    expect(budgetVsActual(d, '2026-12').reduce((s, r) => s + r.actual, 0)).toBe(5_000);
  });

  it('separates available cash from available credit', () => {
    const pending = tx({ status: 'pending', amountCents: 2_500 });
    const onCard = tx({ accountId: 'card', amountCents: 10_000 });
    expect(availableBalance(chk, [pending])).toBe(97_500);
    expect(creditAvailable(card, [onCard])).toBe(300_000 - 30_000);
    const o = computeOverview(data({ accounts: [chk, card], transactions: [pending, onCard] }), '2026-12');
    expect(o.availableCash).toBe(97_500); // credit is never cash
    expect(o.creditAvailable).toBe(270_000);
  });

  it('leaves excluded accounts out of available-to-spend but keeps them in net worth', () => {
    const bills = acct('bills', 'checking', 80_000, { excludeFromAvailable: true });
    const d = data({ accounts: [chk, bills] });
    expect(computeOverview(d, '2026-12').availableCash).toBe(100_000);
    expect(computeNetWorth(d).liquid).toBe(180_000);
  });

  it('flags balances not checked within the usual window for the type', () => {
    expect(isBalanceStale(acct('a', 'checking', 1, { balanceAsOf: '2026-11-01' }), '2026-12-06')).toBe(true);
    expect(isBalanceStale(acct('b', 'retirement', 1, { balanceAsOf: '2026-11-01' }), '2026-12-06')).toBe(false);
    expect(isBalanceStale(acct('c', 'checking', null), '2026-12-06')).toBe(false); // unknown, not stale
  });

  it('an account with no balance yet makes safe-to-spend ask for it instead of guessing', () => {
    const result = computeSafeToSpend(data({ accounts: [acct('new', 'checking', null, { draft: true })] }), '2026-12-06');
    expect(result.missing.some((m) => m.message.includes('Add the current balance for new'))).toBe(true);
  });
});

describe('net worth', () => {
  it('is assets minus liabilities, with liquid, investments, retirement and credit shown separately', () => {
    const d = data({
      accounts: [chk, sav, card, acct('ret', 'retirement', 500_000), acct('inv', 'investment', 70_000), acct('loan', 'auto_loan', 900_000), acct('later', 'checking', null), acct('off', 'cash', 5_000, { includeInNetWorth: false })],
    });
    const nw = computeNetWorth(d);
    expect(nw.assets).toBe(100_000 + 50_000 + 500_000 + 70_000);
    expect(nw.liabilities).toBe(20_000 + 900_000);
    expect(nw.net).toBe(nw.assets - nw.liabilities);
    expect(nw.liquid).toBe(150_000);
    expect(nw.retirement).toBe(500_000);
    expect(nw.investments).toBe(70_000);
    expect(nw.creditAvailable).toBe(280_000);
    expect(nw.unknownCount).toBe(1);
  });

  it('has a monthly history built from the ledger, including accounts archived later', () => {
    const closed = acct('old', 'savings', 30_000, { archived: 1, archivedAt: '2026-11-20T10:00:00.000Z' });
    const txs = [tx({ kind: 'income', amountCents: 10_000, date: '2026-12-02' })];
    const history = netWorthHistory(data({ accounts: [chk, closed], transactions: txs }), '2026-12', '2026-12-06', 3);
    expect(history.map((p) => p.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(history[0].accounts).toBe(0); // before anything was opened
    expect(history[1].net).toBe(100_000); // the savings account was archived on Nov 20
    expect(history[2].net).toBe(110_000);
    expect(history[2].date).toBe('2026-12-06');
  });
});

describe('account actions (database)', () => {
  const newChecking = (name = 'Everyday', opening: number | null = 100_000) =>
    createAccount({ name, type: 'checking', openingBalanceCents: opening, openingDate: '2026-11-01', includeInNetWorth: true });

  it('creates an account with defaults, an opening snapshot and an undo', async () => {
    const { account, undo } = await newChecking();
    expect(account).toMatchObject({ draft: false, balanceAsOf: '2026-11-01', sortOrder: 0 });
    expect(await db.balanceSnapshots.where('accountId').equals(account.id).count()).toBe(1);
    await undoAction(undo);
    expect(await db.accounts.count()).toBe(0);
    expect(await db.balanceSnapshots.count()).toBe(0);
  });

  it('saves an incomplete account to finish later, then finishes it', async () => {
    const draft = await saveWizardAccount({ name: 'Card', type: 'credit_card', openingBalanceCents: null }, { finished: false });
    expect(draft.draft).toBe(true);
    expect(accountSummary(draft, [], '2026-12-06').missing).toEqual(['the balance', 'the credit limit', 'the minimum payment']);
    const done = await saveWizardAccount({ name: 'Card', type: 'credit_card', openingBalanceCents: 45_000, creditLimitCents: 200_000, minimumPaymentCents: 3_500 }, { existingId: draft.id, finished: true });
    expect(done).toMatchObject({ draft: false, openingBalanceCents: 45_000, creditLimitCents: 200_000 });
    expect(await db.accounts.count()).toBe(1);
    expect((await db.balanceSnapshots.toArray()).map((s) => s.source)).toEqual(['opening']);
  });

  it('reconciles: adjusts by the difference, records the check, and undo removes both', async () => {
    const { account } = await newChecking();
    await addTransaction({ date: '2026-11-10', description: 'Groceries', amountCents: '45', kind: 'expense', accountId: account.id });
    const { adjustmentCents, undo } = await reconcileAccount({ accountId: account.id, statementBalanceCents: 95_000, date: '2026-11-20', note: 'statement' });
    expect(adjustmentCents).toBe(95_000 - 95_500);
    const fresh = (await db.accounts.get(account.id))!;
    expect(balanceAt(fresh, await db.transactions.toArray(), '2026-11-20')).toBe(95_000);
    expect(fresh.balanceAsOf).toBe('2026-11-20');
    const [rec] = await db.reconciliations.toArray();
    expect(rec).toMatchObject({ statementBalanceCents: 95_000, ledgerBalanceCents: 95_500, adjustmentCents: -500, notes: 'statement' });
    await undoAction(undo);
    expect(await db.reconciliations.count()).toBe(0);
    expect(await db.transactions.where('kind').equals('adjustment').count()).toBe(0);
    expect((await db.accounts.get(account.id))!.balanceAsOf).toBe('2026-11-01');
  });

  it('a matching balance is recorded as checked, with no adjustment', async () => {
    const { account } = await newChecking();
    const { adjustmentCents } = await reconcileAccount({ accountId: account.id, statementBalanceCents: 100_000 });
    expect(adjustmentCents).toBe(0);
    expect(await db.transactions.count()).toBe(0);
    expect(await db.reconciliations.count()).toBe(1);
  });

  it('the first balance for an unfinished account sets the opening, so earlier entries are kept and still add up', async () => {
    const { account } = await newChecking('Later', null);
    await addTransaction({ date: '2026-11-05', description: 'Lunch', amountCents: '12', kind: 'expense', accountId: account.id });
    await reconcileAccount({ accountId: account.id, statementBalanceCents: 50_000, date: '2026-11-30' });
    const fresh = (await db.accounts.get(account.id))!;
    expect(fresh.draft).toBe(false);
    expect(fresh.openingDate).toBe('2026-11-05');
    expect(currentBalance(fresh, await db.transactions.toArray())).toBe(50_000);
    expect(await db.transactions.where('kind').equals('adjustment').count()).toBe(0);
  });

  it('archiving keeps every entry, check and snapshot; an account with history cannot be lost by accident', async () => {
    const { account } = await newChecking();
    await addTransaction({ date: '2026-11-10', description: 'Rent', amountCents: '800', kind: 'expense', accountId: account.id });
    await reconcileAccount({ accountId: account.id, statementBalanceCents: 19_000, date: '2026-11-20' });
    const undo = await archiveAccount(account.id);
    expect((await db.accounts.get(account.id))!.archived).toBe(1);
    expect(await db.transactions.count()).toBe(2);
    expect(await db.reconciliations.count()).toBe(1);
    expect((await db.balanceSnapshots.toArray()).map((s) => s.source).sort()).toEqual(['archive', 'opening', 'reconcile']);
    expect(await accountActivityCount(account.id)).toBe(3); // rent, the adjustment, and the check
    await undoAction(undo);
    expect((await db.accounts.get(account.id))!.archived).toBe(0);
  });

  it('groups: no duplicate names, accounts are kept when a group is removed, and order can change', async () => {
    const group = await createGroup('Household');
    await expect(createGroup(' household ')).rejects.toThrow(/already a group/);
    const a = (await newChecking('A')).account;
    const b = (await newChecking('B')).account;
    await repo('accounts').update(a.id, { groupId: group.id } as never);
    let sections = buildAccountSections(await db.accounts.toArray(), await db.accountGroups.toArray(), []);
    expect(sections.map((s) => [s.title, s.accounts.map((x) => x.name)])).toEqual([['Household', ['A']], ['Everyday money', ['B']]]);
    await deleteGroup(group.id);
    expect(await db.accounts.count()).toBe(2);
    expect((await db.accounts.get(a.id))!.groupId).toBeNull();
    await moveAccount([a.id, b.id], b.id, -1);
    sections = buildAccountSections(await db.accounts.toArray(), [], []);
    expect(sections[0].accounts.map((x) => x.name)).toEqual(['B', 'A']);
  });

  it('takes at most one balance snapshot per account per day, and only when the balance changed', async () => {
    const { account } = await newChecking();
    expect(await takeDailySnapshots('2026-12-01')).toBe(0); // same as the opening snapshot
    await addTransaction({ date: '2026-12-01', description: 'Coffee', amountCents: '4', kind: 'expense', accountId: account.id });
    expect(await takeDailySnapshots('2026-12-01')).toBe(1);
    expect(await takeDailySnapshots('2026-12-01')).toBe(0);
    const last = (await db.balanceSnapshots.where('source').equals('daily').toArray())[0];
    expect(last.balanceCents).toBe(99_600);
  });

  it('keeps everything after the database is closed and opened again', async () => {
    const { account } = await newChecking();
    await createGroup('Travel');
    await reconcileAccount({ accountId: account.id, statementBalanceCents: 90_000 });
    db.close();
    const reopened = new SteadyDatabase();
    await reopened.open();
    expect(await reopened.accounts.count()).toBe(1);
    expect(await reopened.accountGroups.count()).toBe(1);
    expect(await reopened.reconciliations.count()).toBe(1);
    expect(await reopened.balanceSnapshots.count()).toBe(2);
    expect(currentBalance((await reopened.accounts.get(account.id))!, await reopened.transactions.toArray())).toBe(90_000);
    reopened.close();
    await db.open();
  });

  it('feeds the dashboard: overview and net worth agree with the Accounts page', async () => {
    const { account } = await newChecking();
    const cc = (await createAccount({ name: 'Visa', type: 'credit_card', openingBalanceCents: 10_000, openingDate: '2026-11-01', creditLimitCents: 100_000 })).account;
    await addTransaction({ date: '2026-11-20', description: 'Pay card', amountCents: '50', kind: 'transfer', accountId: account.id, transferAccountId: cc.id });
    const d = await loadFinanceData();
    const o = computeOverview(d, '2026-11');
    expect(o.availableCash).toBe(95_000);
    expect(o.creditAvailable).toBe(95_000);
    expect(o.spending).toBe(0);
    expect(computeNetWorth(d).net).toBe(95_000 - 5_000);
    expect(accountSummary(d.accounts.find((a) => a.id === cc.id)!, d.transactions, '2026-12-06').creditUsed).toBeCloseTo(0.05);
  });
});

describe('account views', () => {
  it('lists every entry with a running balance; entries before the start date are shown but not counted', () => {
    const txs = [
      tx({ date: '2026-10-20', amountCents: 999 }),
      tx({ date: '2026-11-02', kind: 'income', amountCents: 5_000 }),
      tx({ date: '2026-11-03', amountCents: 1_000 }),
      tx({ date: '2026-11-04', amountCents: 300, status: 'pending' }),
    ];
    const rows = accountLedger(chk, txs, transactionEffect);
    expect(rows.map((r) => r.runningCents)).toEqual([null, 104_000, 105_000, null]);
    expect(rows.map((r) => r.direction)).toEqual(['out', 'out', 'in', 'out']);
  });

  it('puts custom groups first, then the standard categories in a fixed order', () => {
    const groups: AccountGroup[] = [{ ...base('g2'), name: 'Zeta', sortOrder: 1 }, { ...base('g1'), name: 'Alpha', sortOrder: 0 }];
    const accounts = [acct('loan', 'student_loan', 1), acct('sav', 'savings', 1), acct('chk', 'checking', 1, { groupId: 'g2' }), acct('gone', 'cash', 1, { archived: 1 })];
    expect(buildAccountSections(accounts, groups, []).map((s) => s.title)).toEqual(['Alpha', 'Zeta', 'Savings', 'Loans']);
  });

  it('finds entries that are not linked to an account', () => {
    expect(unlinkedTransactions([tx({ accountId: null }), tx({}), tx({ accountId: null, archived: 1 })])).toHaveLength(1);
  });
});

describe('validation', () => {
  it('only keeps fields that apply to the account type', () => {
    const result = validateRecord(ENTITIES.accounts, { name: 'Checking', type: 'checking', openingBalanceCents: '10', creditLimitCents: '500', minimumPaymentCents: '25' });
    expect(result.ok).toBe(true);
    expect(result.values.creditLimitCents).toBeNull();
    expect(result.values.minimumPaymentCents).toBeNull();
    const cardResult = validateRecord(ENTITIES.accounts, { name: 'Card', type: 'credit_card', creditLimitCents: '-5' });
    expect(cardResult.errors.creditLimitCents).toBeDefined();
  });

  it('needs a goal when the purpose is a goal', () => {
    expect(validateRecord(ENTITIES.accounts, { name: 'Trip', type: 'savings', purpose: 'goal' }).errors.goalId).toBeDefined();
  });

  it('rejects impossible transactions', () => {
    const check = (input: Record<string, unknown>) => validateRecord(ENTITIES.transactions, { date: '2026-12-01', description: 'x', ...input }).errors;
    expect(check({ kind: 'transfer', amountCents: '5', accountId: 'a', transferAccountId: 'a' }).transferAccountId).toBeDefined();
    expect(check({ kind: 'transfer', amountCents: '5' }).accountId).toBeDefined();
    expect(check({ kind: 'adjustment', amountCents: '0', accountId: 'a' }).amountCents).toBeDefined();
    expect(check({ kind: 'adjustment', amountCents: '-12', accountId: 'a' })).toEqual({});
    expect(check({ kind: 'expense', amountCents: '-12' }).amountCents).toBeDefined();
    expect(check({ kind: 'refund', amountCents: '12' }).accountId).toBeDefined();
  });
});

describe('CSV import for accounts and transactions', () => {
  it('recognises common column names', () => {
    expect(mapHeaders(ENTITIES.accounts, ['Account name', 'Type', 'Current balance', 'Bank'])).toEqual({
      'Account name': 'name', Type: 'type', 'Current balance': 'openingBalanceCents', Bank: 'institution',
    });
  });

  it('previews, flags duplicates (saved or within the file) and skips them unless asked', async () => {
    const { account } = await createAccount({ name: 'Everyday', type: 'checking', openingBalanceCents: 1_000, openingDate: '2026-11-01' });
    await addTransaction({ date: '2026-11-03', description: 'Groceries', amountCents: '45.10', kind: 'expense', accountId: account.id });
    const csv = [
      'Date,Description,Amount,Type,Account',
      '2026-11-03,Groceries,45.10,Money out (purchase),Everyday', // already saved
      '2026-11-04,Pharmacy,12.00,expense,Everyday',
      '2026-11-04,pharmacy ,12,expense,everyday', // same as the row above
      '2026-11-05,,3.00,expense,Everyday', // invalid
    ].join('\n');
    const preview = await previewCsvImport('transactions', csv);
    expect(preview.validCount).toBe(3);
    expect(preview.invalidCount).toBe(1);
    expect(preview.duplicateCount).toBe(2);
    expect(preview.rows[0].duplicateOf).toBe('an existing transaction');
    expect(preview.rows[2].duplicateOf).toBe('row 3 of this file');
    expect(await db.transactions.count()).toBe(1); // preview saves nothing
    expect(await commitCsvImport(preview)).toBe(1);
    expect(await db.transactions.count()).toBe(2);
    expect(await commitCsvImport(preview, { includeDuplicates: true })).toBe(3);
  });

  it('imports accounts, marking ones without a balance as unfinished', async () => {
    const preview = await previewCsvImport('accounts', 'Account name,Type,Current balance\nMain,checking,"1,200.50"\nVisa,Credit card,\nMain,checking,5');
    expect(preview.duplicateCount).toBe(1);
    await commitCsvImport(preview);
    const rows = await db.accounts.orderBy('name').toArray();
    expect(rows.map((r) => [r.name, r.openingBalanceCents, r.draft])).toEqual([['Main', 120_050, false], ['Visa', null, true]]);
  });
});
