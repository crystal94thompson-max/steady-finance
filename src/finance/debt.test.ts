// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import type { Account, Debt } from '../db/types';
import { resetDb } from '../test/resetDb';
import { DuplicateError, undoAction } from './actions';
import { loadFinanceData } from './data';
import {
  addSuggestedMilestones, changeDebtRate, classifyDebtEntry, createBnplPurchase, reconcileDebt, recordDebtEntry, reverseDebtEntry, saveDebt, saveStrategy,
} from './debtActions';
import {
  amortizedPayment, bnplPurchases, buildInstallments, compareStrategies, creditUtilization, debtOverview, debtViews, milestoneStates, monthlyEquivalent, monthsToPayOff,
  rateOn, simDebtsFrom, simulatePayoff, type SimDebt,
} from './debtMath';
import { currentBalance } from './ledger';
import { recurringItems } from './recurring';
import { debtEvents, debtReminders } from './debtReminders';
import { debtReport } from './debtReports';
import { obligationFunding } from './allocations';
import { buildObligations } from './obligations';
import { DEFAULT_SETTINGS, type AppSettings } from '../db/settings';
import { spendingRows } from './spending';

const TODAY = '2026-12-01';

async function checking(opening = 500_000): Promise<Account> {
  return repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: opening, openingDate: '2026-11-01', includeInNetWorth: true } as never);
}
async function cardAccount(opening = 30_000, limit = 100_000): Promise<Account> {
  return repo('accounts').create({ name: 'Card', type: 'credit_card', openingBalanceCents: opening, openingDate: '2026-11-01', creditLimitCents: limit, includeInNetWorth: true } as never);
}
async function debt(over: Partial<Debt> = {}): Promise<Debt> {
  return repo('debts').create({ name: 'Loan', debtType: 'personal', balanceCents: 100_000, minimumPaymentCents: 5_000, nextDueDate: '2026-12-15', ...over } as never);
}
const getDebt = async (id: string) => (await db.debts.get(id))!;

beforeEach(resetDb);

describe('repayment math', () => {
  it('works out fixed loan payments and payoff time', () => {
    expect(amortizedPayment(1_000_000, 600, 60)).toBe(19_333);
    expect(amortizedPayment(120_000, 0, 12)).toBe(10_000);
    expect(monthsToPayOff(100_000, 1_200, 2_000)).toBe(70);
    expect(monthsToPayOff(100_000, 2_400, 2_000)).toBeNull();
    expect(monthsToPayOff(0, 2_400, 1_000)).toBe(0);
    expect(monthlyEquivalent(10_000, 'biweekly')).toBe(21_667);
    expect(monthlyEquivalent(10_000, 'weekly')).toBe(43_333);
  });

  it('uses a promotional rate until it ends, then the standard rate', () => {
    const d = { aprBps: 2_400, promoAprBps: 0, promoEndDate: '2027-03-01' };
    expect(rateOn(d, '2027-02-28')).toBe(0);
    expect(rateOn(d, '2027-03-01')).toBe(2_400);
    expect(rateOn(d, '2027-01-01', 999)).toBe(999);
    const promo: SimDebt = { id: 'a', name: 'A', balanceCents: 100_000, aprBps: 2_400, promoAprBps: 0, promoEndDate: '2027-03-01', minimumCents: 5_000 };
    const r = simulatePayoff([promo], { method: 'minimum', extraCents: 0, frequency: 'monthly', start: '2026-12-01' });
    expect(r.timeline.slice(0, 3).map((m) => m.interestCents)).toEqual([0, 0, 0]);
    expect(r.timeline[3].interestCents).toBeGreaterThan(0);
    const noPromo = simulatePayoff([{ ...promo, promoAprBps: null }], { method: 'minimum', extraCents: 0, frequency: 'monthly', start: '2026-12-01' });
    expect(noPromo.totalInterestCents).toBeGreaterThan(r.totalInterestCents);
  });

  it('pays every required payment first, then extra in the chosen order', () => {
    const debts: SimDebt[] = [
      { id: 'big', name: 'Big, high rate', balanceCents: 100_000, aprBps: 2_400, minimumCents: 3_000 },
      { id: 'small', name: 'Small, low rate', balanceCents: 30_000, aprBps: 600, minimumCents: 2_000 },
    ];
    const base = { extraCents: 10_000, frequency: 'monthly' as const, start: '2026-12-01' };
    const all = compareStrategies(debts, base);
    expect(all.custom).toBeNull();
    expect(all.target).toBeNull();
    const snow = all.snowball!;
    const ava = all.avalanche!;
    const min = all.minimum!;
    expect(snow.order[0]).toBe('small');
    expect(ava.order[0]).toBe('big');
    // Required payments are kept for every debt in the first month.
    expect(snow.timeline[0].requiredCents).toBe(5_000);
    expect(ava.timeline[0].requiredCents).toBe(5_000);
    const payoff = (r: typeof snow, id: string) => r.perDebt.find((d) => d.id === id)!.months!;
    expect(payoff(snow, 'small')).toBeLessThan(payoff(ava, 'small'));
    expect(ava.totalInterestCents).toBeLessThanOrEqual(snow.totalInterestCents);
    expect(min.months!).toBeGreaterThan(ava.months!);
    expect(min.totalInterestCents).toBeGreaterThan(ava.totalInterestCents);
    expect(min.extraMonthlyCents).toBe(0);
    // A custom order follows your list.
    const custom = simulatePayoff(debts, { ...base, method: 'custom', customOrder: ['small', 'big'] });
    expect(custom.order).toEqual(['small', 'big']);
  });

  it('applies one-time payments to a chosen debt and finds the extra needed for a target date', () => {
    const debts: SimDebt[] = [{ id: 'a', name: 'A', balanceCents: 200_000, aprBps: 1_800, minimumCents: 5_000 }];
    const plain = simulatePayoff(debts, { method: 'avalanche', extraCents: 5_000, frequency: 'monthly', start: '2026-12-01' });
    const withBonus = simulatePayoff(debts, { method: 'avalanche', extraCents: 5_000, frequency: 'monthly', start: '2026-12-01', lumpSums: [{ date: '2027-03-15', amountCents: 100_000, debtId: 'a' }] });
    expect(withBonus.months!).toBeLessThan(plain.months!);
    expect(withBonus.totalInterestCents).toBeLessThan(plain.totalInterestCents);
    const target = simulatePayoff(debts, { method: 'target', extraCents: 0, frequency: 'monthly', start: '2026-12-01', targetDate: '2027-11-30' });
    expect(target.neededExtraMonthlyCents).toBeGreaterThan(0);
    expect(target.months!).toBeLessThanOrEqual(12);
    const rateCut = simulatePayoff(debts, { method: 'avalanche', extraCents: 5_000, frequency: 'monthly', start: '2026-12-01', rateOverrides: { a: 0 } });
    expect(rateCut.totalInterestCents).toBe(0);
  });

  it('splits installments evenly, with any odd cents on the last one', () => {
    const rows = buildInstallments({ totalCents: 10_001, count: 3, firstDate: '2026-12-04', every: 'biweekly' });
    expect(rows.map((r) => r.amountCents)).toEqual([3_333, 3_333, 3_335]);
    expect(rows.map((r) => r.dueDate)).toEqual(['2026-12-04', '2026-12-18', '2027-01-01']);
    expect(buildInstallments({ totalCents: 30_000, count: 3, firstDate: '2027-01-31', every: 'monthly', interestCents: 300 }).map((r) => [r.dueDate, r.amountCents, r.interestCents]))
      .toEqual([['2027-01-31', 10_100, 100], ['2027-02-28', 10_100, 100], ['2027-03-31', 10_100, 100]]);
  });
});

describe('recording debt entries', () => {
  it('handles part payments toward a due date, extra payments and duplicates', async () => {
    const d = await debt();
    await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-10', amountCents: 2_000 });
    expect(await getDebt(d.id)).toMatchObject({ balanceCents: 98_000, nextDueDate: '2026-12-15', originalBalanceCents: 100_000 });
    await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-12', amountCents: 3_000 });
    expect(await getDebt(d.id)).toMatchObject({ balanceCents: 95_000, nextDueDate: '2027-01-15' });
    await recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-12', amountCents: 10_000 });
    await expect(recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-12', amountCents: 10_000 })).rejects.toMatchObject({ canOverride: true });
    expect((await getDebt(d.id)).balanceCents).toBe(85_000);
    const snaps = (await db.debtBalances.where('debtId').equals(d.id).toArray()).map((s) => s.balanceCents);
    expect(snaps).toEqual(expect.arrayContaining([98_000, 95_000, 85_000]));
  });

  it('refuses a second payment for a due date that is fully paid', async () => {
    const d = await debt();
    await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-10', amountCents: 5_000 });
    // The due date moved on, so the next minimum covers January.
    const next = await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-11', amountCents: 5_000 });
    expect(next.entry.dueDate).toBe('2027-01-15');
    const e = await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-11', amountCents: 1_000, installmentId: null, coversDueDate: true, allowDuplicate: true });
    expect(e.entry.dueDate).toBe('2027-02-15');
  });

  it('charges, fees and interest raise the balance; refunds and adjustments lower it', async () => {
    const d = await debt({ debtType: 'credit_card', creditLimitCents: 200_000 } as Partial<Debt>);
    await recordDebtEntry({ debtId: d.id, kind: 'charge', date: TODAY, amountCents: 4_000 });
    await recordDebtEntry({ debtId: d.id, kind: 'fee', date: TODAY, amountCents: 3_500 });
    await recordDebtEntry({ debtId: d.id, kind: 'interest_charge', date: TODAY, amountCents: 1_500 });
    expect((await getDebt(d.id)).balanceCents).toBe(109_000);
    await recordDebtEntry({ debtId: d.id, kind: 'refund', date: TODAY, amountCents: 4_000 });
    await recordDebtEntry({ debtId: d.id, kind: 'adjustment', direction: 'down', date: TODAY, amountCents: 1_000 });
    expect((await getDebt(d.id)).balanceCents).toBe(104_000);
    // None of these are payments.
    const [v] = debtViews(await loadFinanceData(), TODAY);
    expect(v.paidCents).toBe(0);
    await expect(recordDebtEntry({ debtId: d.id, kind: 'charge', date: TODAY, amountCents: 0 })).rejects.toThrow(/greater than zero/);
  });

  it('leaves the principal and interest split open until it is classified', async () => {
    const d = await debt();
    const { entry } = await recordDebtEntry({ debtId: d.id, kind: 'extra', date: TODAY, amountCents: 6_000 });
    let [v] = debtViews(await loadFinanceData(), TODAY);
    expect(v).toMatchObject({ unclassifiedCents: 6_000, unclassifiedCount: 1, principalPaidCents: 0, interestPaidCents: 0, balanceCents: 94_000 });
    await expect(classifyDebtEntry(entry.id, { principalCents: 5_000, interestCents: 500, feeCents: 0 })).rejects.toThrow(/add up/);
    await classifyDebtEntry(entry.id, { principalCents: 5_000, interestCents: 800, feeCents: 200 });
    [v] = debtViews(await loadFinanceData(), TODAY);
    expect(v).toMatchObject({ unclassifiedCents: 0, principalPaidCents: 5_000, interestPaidCents: 800, feesPaidCents: 200, balanceCents: 94_000 });
    await expect(recordDebtEntry({ debtId: d.id, kind: 'extra', date: TODAY, amountCents: 1_000, interestCents: 2_000 })).rejects.toThrow(/between zero/);
  });

  it('pays from a tracked account once, links an existing entry instead of duplicating it, and reverses either way', async () => {
    const acct = await checking();
    const d = await debt();
    const paid = await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-10', amountCents: 5_000, accountId: acct.id, interestCents: 700 });
    const [tx] = await db.transactions.toArray();
    expect(tx).toMatchObject({ kind: 'expense', accountId: acct.id, linkedTable: 'debts', linkedId: d.id, interestCents: 700 });
    expect(paid.entry.createdTransaction).toBe(true);
    // A bank line already in your accounts is linked, not copied.
    const bankLine = await repo('transactions').create({ date: '2026-12-11', description: 'LOAN PMT', amountCents: 2_500, kind: 'expense', status: 'cleared', accountId: acct.id, transferAccountId: null, categoryId: null } as never);
    const linked = await recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-11', amountCents: 2_500, linkTransactionId: bankLine.id });
    expect(await db.transactions.count()).toBe(2);
    expect(linked.entry).toMatchObject({ transactionId: bankLine.id, createdTransaction: false });
    await expect(recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-11', amountCents: 2_500, linkTransactionId: bankLine.id })).rejects.toBeInstanceOf(DuplicateError);
    expect((await getDebt(d.id)).balanceCents).toBe(92_500);

    await reverseDebtEntry(linked.entry.id);
    expect(await db.transactions.get(bankLine.id)).toMatchObject({ linkedTable: null, linkedId: null, archived: 0 });
    expect((await getDebt(d.id)).balanceCents).toBe(95_000);
    await reverseDebtEntry(paid.entry.id);
    expect(await db.transactions.get(tx.id)).toBeUndefined();
    expect(await getDebt(d.id)).toMatchObject({ balanceCents: 100_000, nextDueDate: '2026-12-15' });
    // Reversed entries stay in the history, marked as such.
    expect((await db.debtPayments.toArray()).every((p) => p.archived === 1)).toBe(true);
    await expect(reverseDebtEntry(paid.entry.id)).rejects.toThrow(/could not be found/);
  });

  it('undo puts everything back as it was', async () => {
    const acct = await checking();
    const d = await debt();
    const undo = await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-10', amountCents: 5_000, accountId: acct.id });
    await undoAction(undo);
    expect(await db.debtPayments.count()).toBe(0);
    expect(await db.transactions.count()).toBe(0);
    expect(await getDebt(d.id)).toMatchObject({ balanceCents: 100_000, nextDueDate: '2026-12-15' });
  });
});

describe('debts tracked as card accounts', () => {
  it('uses the card ledger: payments are transfers, charges and fees are entries on the card, no duplicates', async () => {
    const acct = await checking();
    const card = await cardAccount();
    const d = await debt({ name: 'Visa', debtType: 'credit_card', balanceCents: 30_000, accountId: card.id, minimumPaymentCents: 2_500 } as Partial<Debt>);
    await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-12-02', amountCents: 5_000, accountId: acct.id });
    await recordDebtEntry({ debtId: d.id, kind: 'fee', date: '2026-12-02', amountCents: 1_000 });
    await recordDebtEntry({ debtId: d.id, kind: 'charge', date: '2026-12-02', amountCents: 2_000 });
    const txs = await db.transactions.toArray();
    expect(txs.map((t) => t.kind).sort()).toEqual(['expense', 'interest', 'transfer']);
    expect(txs.find((t) => t.kind === 'transfer')).toMatchObject({ accountId: acct.id, transferAccountId: card.id });
    expect(currentBalance((await db.accounts.get(card.id))!, txs)).toBe(28_000);
    expect(debtViews(await loadFinanceData(), TODAY)[0].balanceCents).toBe(28_000);
    await expect(recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-02', amountCents: 1_000, accountId: card.id })).rejects.toThrow(/came from/);

    // An imported bank line for the card payment turns into a transfer, so it is not counted as spending too.
    const line = await repo('transactions').create({ date: '2026-12-03', description: 'VISA PAYMENT', amountCents: 4_000, kind: 'expense', status: 'cleared', accountId: acct.id, transferAccountId: null, categoryId: null } as never);
    const linked = await recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-03', amountCents: 4_000, linkTransactionId: line.id });
    let data = await loadFinanceData();
    expect(data.transactions.find((t) => t.id === line.id)).toMatchObject({ kind: 'transfer', transferAccountId: card.id });
    expect(spendingRows(data.transactions, data.categories, '2026-12-01', '2026-12-31').map((r) => r.tx.description)).not.toContain('VISA PAYMENT');
    expect(debtViews(data, TODAY)[0].balanceCents).toBe(24_000);
    await reverseDebtEntry(linked.entry.id);
    data = await loadFinanceData();
    expect(data.transactions.find((t) => t.id === line.id)).toMatchObject({ kind: 'expense', transferAccountId: null, linkedTable: null });
    expect(debtViews(data, TODAY)[0].balanceCents).toBe(28_000);
  });

  it('reconciles with a statement: the difference becomes an adjustment and entries are marked checked', async () => {
    const acct = await checking();
    const card = await cardAccount();
    const d = await debt({ name: 'Visa', debtType: 'credit_card', balanceCents: 30_000, accountId: card.id } as Partial<Debt>);
    await recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-12-02', amountCents: 5_000, accountId: acct.id });
    const r = await reconcileDebt({ debtId: d.id, statementBalanceCents: 25_600, date: '2027-01-05' });
    expect(r.adjustmentCents).toBe(600);
    const data = await loadFinanceData();
    expect(debtViews(data, TODAY)[0].balanceCents).toBe(25_600);
    expect(data.debtPayments.filter((p) => !p.archived).every((p) => p.reconciledAt)).toBe(true);
    expect(data.debtPayments.find((p) => p.kind === 'adjustment')).toMatchObject({ effectCents: 600 });
    expect(data.debts[0].balanceAsOf).toBe('2027-01-05');
    await undoAction(r);
    expect(debtViews(await loadFinanceData(), TODAY)[0].balanceCents).toBe(25_000);
  });

  it('reconciles a debt that is not an account by adjusting its balance', async () => {
    const d = await debt();
    const r = await reconcileDebt({ debtId: d.id, statementBalanceCents: 100_450, date: '2027-01-02' });
    expect(r.adjustmentCents).toBe(450);
    expect(await getDebt(d.id)).toMatchObject({ balanceCents: 100_450, balanceAsOf: '2027-01-02' });
    expect((await reconcileDebt({ debtId: d.id, statementBalanceCents: 100_450, date: '2027-01-02' })).adjustmentCents).toBe(0);
  });
});

describe('buy now, pay later', () => {
  it('tracks the installment schedule, counts part payments and syncs with upcoming payments', async () => {
    const { debt: plan } = await createBnplPurchase({ name: 'Desk', provider: 'afterpay', merchant: 'Furniture shop', purchaseCents: 40_000, count: 4, firstDate: '2026-11-20', every: 'biweekly', paidCount: 1 });
    expect(plan).toMatchObject({ balanceCents: 30_000, nextDueDate: '2026-12-04', originalBalanceCents: 40_000 });
    let data = await loadFinanceData();
    const [row] = bnplPurchases(debtViews(data, TODAY));
    expect(row).toMatchObject({ purchaseCents: 40_000, remainingPayments: 3, totalPayments: 4, outstandingCents: 30_000, finalDate: '2027-01-01' });
    const due = recurringItems(data, TODAY, '2027-01-31', TODAY, { sources: ['debt'] });
    expect(due.map((i) => [i.date, i.amountDueCents, i.title])).toEqual([
      ['2026-12-04', 10_000, 'Desk payment 2 of 4'], ['2026-12-18', 10_000, 'Desk payment 3 of 4'], ['2027-01-01', 10_000, 'Desk payment 4 of 4'],
    ]);

    await recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-03', amountCents: 6_000 });
    data = await loadFinanceData();
    expect(recurringItems(data, TODAY, '2026-12-05', TODAY, { sources: ['debt'] })[0]).toMatchObject({ paidCents: 6_000, remainingCents: 4_000 });
    expect((await getDebt(plan.id)).nextDueDate).toBe('2026-12-04');
    await recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-04', amountCents: 4_000 });
    expect((await getDebt(plan.id)).nextDueDate).toBe('2026-12-18');
    const first = (await db.debtInstallments.toArray()).find((i) => i.seq === 1)!;
    await expect(recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-04', amountCents: 1_000, installmentId: first.id })).rejects.toThrow(/already paid/);

    await recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-05', amountCents: 10_000 });
    await recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-06', amountCents: 10_000 });
    expect(await getDebt(plan.id)).toMatchObject({ balanceCents: 0, status: 'paid_off', nextDueDate: null });
    expect(await db.debtMilestones.toArray()).toEqual([expect.objectContaining({ kind: 'debt_paid', debtId: plan.id, achievedAt: expect.any(String) })]);
    expect(recurringItems(await loadFinanceData(), TODAY, '2027-01-31', TODAY, { sources: ['debt'] })).toEqual([]);
  });

  it('includes plan interest in the schedule and the balance', async () => {
    const { debt: plan } = await createBnplPurchase({ name: 'Laptop', provider: 'affirm', purchaseCents: 120_000, interestCents: 6_000, count: 6, firstDate: '2027-01-10', every: 'monthly' });
    expect(plan.balanceCents).toBe(126_000);
    const [row] = bnplPurchases(debtViews(await loadFinanceData(), TODAY));
    expect(row).toMatchObject({ interestCents: 6_000, remainingPayments: 6, outstandingCents: 126_000 });
    await expect(createBnplPurchase({ name: 'X', provider: 'klarna', purchaseCents: 1_000, count: 2, firstDate: TODAY, every: 'monthly', paidCount: 2 })).rejects.toThrow(/still be left/);
  });
});

describe('debt records, plans and history', () => {
  it('keeps the opening balance, rate history and balance changes when a debt is saved', async () => {
    const d = await saveDebt({ name: 'Car', debtType: 'auto', balanceCents: 1_500_000, aprBps: 650, minimumPaymentCents: 35_000, termMonths: 48, originationDate: '2026-01-15', nextDueDate: '2026-12-15' });
    expect(await db.debtBalances.where('debtId').equals(d.id).toArray()).toEqual([expect.objectContaining({ source: 'opening', balanceCents: 1_500_000 })]);
    await saveDebt({ name: 'Car', debtType: 'auto', balanceCents: 1_480_000, aprBps: 590, minimumPaymentCents: 35_000, termMonths: 48, originationDate: '2026-01-15', nextDueDate: '2026-12-15' }, d.id);
    expect((await db.debtRateChanges.where('debtId').equals(d.id).toArray()).map((r) => `${r.kind} ${r.aprBps}`).sort()).toEqual(['change 590', 'standard 650']);
    expect((await db.debtBalances.where('debtId').equals(d.id).toArray()).map((b) => b.source).sort()).toEqual(['opening', 'update']);
    await changeDebtRate({ debtId: d.id, date: '2026-12-01', aprBps: 0, promoEndDate: '2027-06-01' });
    expect(await getDebt(d.id)).toMatchObject({ aprBps: 590, promoAprBps: 0, promoEndDate: '2027-06-01' });
    expect(debtViews(await loadFinanceData(), TODAY)[0]).toMatchObject({ aprBps: 0, promoActive: true });
    // Fields that do not apply to the type are not kept.
    const card = await saveDebt({ name: 'Store card', debtType: 'credit_card', balanceCents: 10_000, minimumPaymentCents: 2_500, termMonths: 24, creditLimitCents: 50_000 });
    expect(card.termMonths ?? null).toBeNull();
    expect(card.creditLimitCents).toBe(50_000);
  });

  it('keeps one active plan, and comparing plans changes nothing', async () => {
    await debt();
    await debt({ name: 'Card', debtType: 'credit_card', balanceCents: 20_000, aprBps: 2_200 } as Partial<Debt>);
    const a = await saveStrategy({ name: 'Snowball', method: 'snowball', extraCents: 5_000, frequency: 'monthly', customOrder: [], targetDate: null, active: true });
    const b = await saveStrategy({ name: 'Avalanche', method: 'avalanche', extraCents: 5_000, frequency: 'biweekly', customOrder: [], targetDate: null, active: true });
    expect((await db.debtStrategies.toArray()).filter((s) => s.active).map((s) => s.id)).toEqual([b.id]);
    expect((await db.debtStrategies.get(a.id))!.active).toBe(false);
    await expect(saveStrategy({ name: 'T', method: 'target', extraCents: 0, frequency: 'monthly', customOrder: [], targetDate: null, active: false })).rejects.toThrow(/debt-free by/);

    const before = JSON.stringify(await loadFinanceData());
    const data = await loadFinanceData();
    const sims = simDebtsFrom(debtViews(data, TODAY), TODAY);
    const all = compareStrategies(sims, { extraCents: 5_000, frequency: 'monthly', start: TODAY, targetDate: '2027-12-31', customOrder: sims.map((s) => s.id).reverse() });
    expect(all.custom).not.toBeNull();
    expect(all.target!.months!).toBeLessThanOrEqual(13);
    expect(JSON.stringify(await loadFinanceData())).toBe(before);
  });

  it('separates revolving balances from installment loans in the overview', async () => {
    await debt();
    await debt({ name: 'Card', debtType: 'credit_card', balanceCents: 20_000, minimumPaymentCents: 2_500 } as Partial<Debt>);
    await debt({ name: 'Hospital', debtType: 'medical', balanceCents: 7_500, minimumPaymentCents: 2_500 } as Partial<Debt>);
    const o = debtOverview(debtViews(await loadFinanceData(), TODAY));
    expect(o).toMatchObject({ balanceCents: 127_500, requiredCents: 10_000 });
    expect(o.revolving).toMatchObject({ count: 1, balanceCents: 20_000 });
    expect(o.installment).toMatchObject({ count: 1, balanceCents: 100_000 });
    expect(o.other).toMatchObject({ count: 1, balanceCents: 7_500 });
  });

  it('works out utilization per card and combined, counting a card tracked twice only once', async () => {
    const card = await cardAccount(30_000, 100_000);
    await debt({ name: 'Card (as debt)', debtType: 'credit_card', balanceCents: 30_000, accountId: card.id } as Partial<Debt>);
    await debt({ name: 'Store card', debtType: 'credit_card', balanceCents: 10_000, creditLimitCents: 50_000 } as Partial<Debt>);
    await debt({ name: 'Loan' });
    const u = creditUtilization(await loadFinanceData(), TODAY);
    expect(u.lines.map((l) => l.name)).toEqual(['Card', 'Store card']);
    expect(u).toMatchObject({ balanceCents: 40_000, limitCents: 150_000, availableCents: 110_000 });
    expect(u.utilization).toBeCloseTo(40_000 / 150_000);
  });

  it('keeps milestones once reached, even when new debt is added', async () => {
    const d = await debt({ balanceCents: 100_000 });
    await addSuggestedMilestones();
    expect(await db.debtMilestones.count()).toBe(6);
    expect(await addSuggestedMilestones()).toBe(0);
    await recordDebtEntry({ debtId: d.id, kind: 'extra', date: TODAY, amountCents: 60_000 });
    let reached = (await db.debtMilestones.toArray()).filter((m) => m.achievedAt).map((m) => m.label).sort();
    expect(reached).toEqual(['25% of debt paid off', '50% of debt paid off', 'First $500 repaid']);
    await debt({ name: 'New loan', balanceCents: 1_000_000 });
    const data = await loadFinanceData();
    const states = milestoneStates(data, debtViews(data, TODAY));
    expect(states.filter((s) => s.reached).map((s) => s.milestone.label).sort()).toEqual(reached);
    reached = (await db.debtMilestones.toArray()).filter((m) => m.achievedAt).map((m) => m.label).sort();
    expect(reached).toHaveLength(3);
  });

  it('keeps entries, schedules and plans after a restart', async () => {
    const { debt: plan } = await createBnplPurchase({ name: 'Phone', provider: 'klarna', purchaseCents: 80_000, count: 4, firstDate: '2026-12-10', every: 'biweekly' });
    await recordDebtEntry({ debtId: plan.id, kind: 'minimum', date: '2026-12-09', amountCents: 20_000 });
    await saveStrategy({ name: 'Mine', method: 'avalanche', extraCents: 2_000, frequency: 'monthly', customOrder: [], targetDate: null, active: true });
    db.close();
    await db.open();
    const data = await loadFinanceData();
    expect(data.debtInstallments).toHaveLength(4);
    expect(data.debtPayments).toEqual([expect.objectContaining({ kind: 'minimum', amountCents: 20_000, installmentId: expect.any(String) })]);
    expect(data.debtStrategies).toEqual([expect.objectContaining({ name: 'Mine', active: true })]);
    expect(debtViews(data, TODAY)[0]).toMatchObject({ balanceCents: 60_000, nextInstallment: expect.objectContaining({ seq: 2 }) });
  });
});

describe('reminders, calendar, paycheck planner and reports', () => {
  const settings = (debt: Partial<AppSettings['debt']> = {}): AppSettings => ({ ...DEFAULT_SETTINGS, debt: { ...DEFAULT_SETTINGS.debt, ...debt } });

  it('reminds before payments as set, always shows overdue ones, and can sum them up', async () => {
    await debt({ name: 'Loan', nextDueDate: '2026-12-03' });
    await debt({ name: 'Card', debtType: 'credit_card', nextDueDate: '2026-12-02', minimumPaymentCents: 2_500 } as Partial<Debt>);
    await debt({ name: 'Old', nextDueDate: '2026-11-28', minimumPaymentCents: 1_000 });
    await debt({ name: 'Auto', nextDueDate: '2026-12-02', autopay: true } as Partial<Debt>);
    await debt({ name: 'Promo', debtType: 'credit_card', nextDueDate: '2027-02-01', aprBps: 2_400, promoAprBps: 0, promoEndDate: '2026-12-20' } as Partial<Debt>);
    const data = await loadFinanceData();
    const obligations = buildObligations(data, TODAY);
    const titles = (s: AppSettings) => debtReminders(data, s, TODAY, obligations).map((t) => t.title);
    expect(titles(settings())).toEqual(expect.arrayContaining(['Make the Old payment', 'Make the Loan payment', 'Make the Card payment', 'The promotional rate on Promo ends in 19 days']));
    expect(titles(settings()).some((t) => t.includes('Auto'))).toBe(false);
    expect(titles(settings({ remindPayments: false, remindPromo: false }))).toEqual(['Make the Old payment']);
    const summed = titles(settings({ summary: true }));
    expect(summed).toContain('2 debt payments coming up');
    expect(summed).not.toContain('Make the Loan payment');
    expect(titles(settings({ remindRoutine: true }))).toContain('Monthly debt check-in');
    expect(titles(settings({ remindRoutine: true, routine: { month: '2026-12', step: 5, done: ['projection'], extraCents: null } }))).not.toContain('Monthly debt check-in');
  });

  it('puts promotional rate endings, last installments and estimated payoff dates on the calendar', async () => {
    await debt({ name: 'Promo card', debtType: 'credit_card', balanceCents: 30_000, minimumPaymentCents: 10_000, aprBps: 2_400, promoAprBps: 0, promoEndDate: '2026-12-20' } as Partial<Debt>);
    await createBnplPurchase({ name: 'Chair', provider: 'klarna', purchaseCents: 20_000, count: 2, firstDate: '2026-12-10', every: 'biweekly' });
    const events = debtEvents(await loadFinanceData(), '2026-12-01', '2027-03-31', TODAY);
    expect(events.map((e) => e.label)).toEqual(['Promotional rate ends: Promo card', 'Last payment: Chair', 'Estimated paid off: Promo card']);
    expect(events.find((e) => e.label.startsWith('Estimated'))).toMatchObject({ estimate: true, date: '2027-03-01' });
  });

  it('gives payment plan installments to the paycheck planner, counted once', async () => {
    await createBnplPurchase({ name: 'Chair', provider: 'klarna', purchaseCents: 20_000, count: 2, firstDate: '2026-12-10', every: 'biweekly', incomeSourceId: null });
    const data = await loadFinanceData();
    const due = obligationFunding(data, TODAY, TODAY, '2026-12-31');
    expect(due.filter((f) => f.item.source === 'debt').map((f) => [f.item.date, f.item.amountDueCents])).toEqual([['2026-12-10', 10_000], ['2026-12-24', 10_000]]);
  });

  it('reports what is owed, repaid and the cost of borrowing without guessing unsplit payments', async () => {
    const d = await debt();
    await recordDebtEntry({ debtId: d.id, kind: 'minimum', date: '2026-11-15', amountCents: 5_000, interestCents: 900 });
    await recordDebtEntry({ debtId: d.id, kind: 'extra', date: '2026-11-20', amountCents: 2_000 });
    await recordDebtEntry({ debtId: d.id, kind: 'fee', date: '2026-11-21', amountCents: 300 });
    const r = debtReport(await loadFinanceData(), TODAY);
    expect(r).toMatchObject({ count: 1, owedCents: 93_300, repaidCents: 7_000, costCents: 1_200, unclassifiedCents: 2_000 });
    expect(r.groups).toEqual([{ label: 'Loans and payment plans', balanceCents: 93_300, requiredCents: 5_000 }]);
  });
});

describe('version 7 → 8 upgrade', () => {
  it('keeps debts and payments, and records how each payment changed the balance', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v7 = new Dexie(DB_NAME);
    v7.version(7).stores({ debts: 'id, accountId, nextDueDate, archived, isDemo', debtPayments: 'id, debtId, date, dueDate, [debtId+dueDate], transactionId, archived, isDemo', transactions: 'id, date, accountId, linkedId, archived, isDemo', settings: 'key' });
    await v7.open();
    const base = { createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', archived: 0, archivedAt: null, isDemo: 0, notes: '' };
    await v7.table('debts').add({ ...base, id: 'd1', name: 'Card', debtType: 'credit_card', balanceCents: 45_800, minimumPaymentCents: 2_500, aprBps: 2_199, nextDueDate: '2027-01-15' });
    await v7.table('transactions').add({ ...base, id: 't1', date: '2026-12-10', description: 'Card payment', amountCents: 5_000, kind: 'expense', status: 'cleared', accountId: 'a1', linkedTable: 'debts', linkedId: 'd1', interestCents: 800 });
    await v7.table('debtPayments').add({ ...base, id: 'p1', debtId: 'd1', date: '2026-12-10', dueDate: '2026-12-15', amountCents: 5_000, accountId: 'a1', transactionId: 't1' });
    await v7.table('debtPayments').add({ ...base, id: 'p2', debtId: 'd1', date: '2026-12-11', dueDate: null, amountCents: 1_000, accountId: null, transactionId: null });
    v7.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(8);
    expect(await upgraded.debts.get('d1')).toMatchObject({ status: 'active', autopay: false, balanceCents: 45_800 });
    expect(await upgraded.debtPayments.get('p1')).toMatchObject({ kind: 'minimum', effectCents: -4_200, interestCents: 800, principalCents: 4_200, createdTransaction: true });
    expect(await upgraded.debtPayments.get('p2')).toMatchObject({ kind: 'extra', effectCents: -1_000, interestCents: null, principalCents: null, createdTransaction: false });
    expect(await upgraded.debtBalances.get('db-d1')).toMatchObject({ debtId: 'd1', balanceCents: 45_800, source: 'migration' });
    expect(await upgraded.debtRateChanges.get('dr-d1')).toMatchObject({ aprBps: 2_199, kind: 'standard' });
    upgraded.close();
    await db.open();
  });
});
