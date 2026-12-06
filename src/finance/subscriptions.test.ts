// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import { DEFAULT_SETTINGS, mergeSettings } from '../db/settings';
import type { Subscription, SubscriptionPrice } from '../db/types';
import { resetDb } from '../test/resetDb';
import { DuplicateError, undoAction, addTransaction } from './actions';
import { annualRecurringCosts } from './billReports';
import { loadFinanceData } from './data';
import { currentBalance } from './ledger';
import { recurringItems } from './recurring';
import { computeSafeToSpend } from './safeToSpend';
import {
  changeSubscriptionPrice, confirmCancellation, createSubscription, ensureSubscriptionPrices, reactivateSubscription, recordSubscriptionCharge,
  saveReview, scheduleCancellation, setSubscriptionStatus,
} from './subscriptionActions';
import { individualNotices, subscriptionReminderSummary } from './subscriptionReminders';
import {
  actualSavings, applySubscriptionFilters, chargeAmount, chargeDates, costByCategory, EMPTY_FILTERS, feeComparison, isAnnualPayment, monthlyCost, nextChargeDate,
  priceChanges, priceHistory, projectedSavings, savingsSummary, simulate, subscriptionEvents, subscriptionForTransaction, subscriptionTotals,
  unexpectedIncrease, yearlyCost,
} from './subscriptions';

const TODAY = '2026-12-06';
const T0 = '2026-11-01T12:00:00.000Z';
const base = (id: string, extra: object = {}) => ({ id, createdAt: T0, updatedAt: T0, archived: 0 as const, archivedAt: null, isDemo: 0 as const, ...extra });
const sub = (over: Partial<Subscription> = {}): Subscription => ({
  ...base(over.id ?? 's1'), name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2026-12-10', status: 'active', autoRenew: true, notes: '', ...over,
} as Subscription);

const newSub = (over: Record<string, unknown> = {}) => createSubscription({ name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2026-12-10', status: 'active', ...over }, TODAY);

beforeEach(resetDb);

describe('subscription schedules and costs', () => {
  it('adds taxes and fees to every charge and to monthly and yearly costs', () => {
    const s = sub({ amountCents: 1_000, feesCents: 150 });
    expect(chargeAmount(s)).toBe(1_150);
    expect(monthlyCost(s)).toBe(1_150);
    expect(yearlyCost(s)).toBe(13_800);
  });

  it('handles weekly, quarterly, yearly and custom schedules', () => {
    expect(monthlyCost(sub({ frequency: 'weekly', amountCents: 1_200 }))).toBe(5_200);
    expect(yearlyCost(sub({ frequency: 'quarterly', amountCents: 3_000 }))).toBe(12_000);
    expect(monthlyCost(sub({ frequency: 'yearly', amountCents: 12_000 }))).toBe(1_000);
    const sixWeeks = sub({ frequency: 'custom', customEvery: 6, customUnit: 'weeks', amountCents: 600 });
    expect(yearlyCost(sixWeeks)).toBe(5_200);
    expect(chargeDates(sixWeeks, '2026-12-01', '2027-02-28')).toEqual(['2026-12-10', '2027-01-21']);
    expect(isAnnualPayment(sub({ frequency: 'yearly' }))).toBe(true);
    expect(isAnnualPayment(sub({ frequency: 'custom', customEvery: 2, customUnit: 'months' }))).toBe(false);
  });

  it('only counts charges for statuses that still charge', () => {
    const range = ['2026-12-01', '2027-01-31'] as const;
    expect(chargeDates(sub({ status: 'trial' }), ...range)).toHaveLength(2);
    expect(chargeDates(sub({ status: 'considering' }), ...range)).toHaveLength(2);
    expect(chargeDates(sub({ status: 'paused' }), ...range)).toEqual([]);
    expect(chargeDates(sub({ status: 'cancelled' }), ...range)).toEqual([]);
    expect(chargeDates(sub({ status: 'expired' }), ...range)).toEqual([]);
    expect(chargeDates(sub({ autoRenew: false }), ...range)).toEqual([]);
    // A scheduled cancellation keeps charging up to the last expected charge.
    expect(chargeDates(sub({ status: 'cancel_scheduled', lastChargeDate: '2026-12-10' }), ...range)).toEqual(['2026-12-10']);
  });

  it('finds the next charge however far away it is, and none after the last expected one', () => {
    expect(nextChargeDate(sub({ nextRenewalDate: '2030-01-15' }), TODAY)).toBe('2030-01-15');
    expect(nextChargeDate(sub({ nextRenewalDate: '2026-11-10' }), TODAY)).toBe('2026-12-10');
    expect(nextChargeDate(sub({ status: 'cancel_scheduled', lastChargeDate: '2026-12-01' }), TODAY)).toBeNull();
    expect(nextChargeDate(sub({ status: 'paused' }), TODAY)).toBeNull();
  });

  it('totals active costs, upcoming renewals and cost by category, leaving out ones a bill covers', () => {
    const subs = [sub({ id: 'a', categoryId: 'fun' }), sub({ id: 'b', amountCents: 12_000, frequency: 'yearly', nextRenewalDate: '2027-03-01', categoryId: 'fun' }), sub({ id: 'c', status: 'paused' }), sub({ id: 'd' })];
    const totals = subscriptionTotals(subs, TODAY, 30, new Set(['subscriptions:d']));
    expect(totals.activeCount).toBe(2);
    expect(totals.monthlyCents).toBe(2_000);
    expect(totals.yearlyCents).toBe(24_000);
    expect(totals.upcomingCents).toBe(1_000);
    expect(costByCategory(subs, [{ ...base('fun'), name: 'Fun', kind: 'expense' } as never])[0]).toMatchObject({ name: 'Fun', monthlyCents: 2_000, count: 2 });
  });

  it('lists renewals, yearly payments, trial ends, deadlines and end dates for the calendar', () => {
    const events = subscriptionEvents([
      sub({ id: 'a' }),
      sub({ id: 'b', frequency: 'yearly', nextRenewalDate: '2026-12-20' }),
      sub({ id: 'c', status: 'trial', trialEndsOn: '2026-12-12', nextRenewalDate: '2026-12-12', cancelDeadline: '2026-12-11' }),
      sub({ id: 'd', autoRenew: false, nextRenewalDate: '2026-12-25' }),
    ], '2026-12-01', '2026-12-31');
    expect(events.map((e) => `${e.sub.id}:${e.kind}:${e.date}`)).toEqual([
      'a:renewal:2026-12-10', 'c:deadline:2026-12-11', 'c:trial:2026-12-12', 'c:renewal:2026-12-12', 'b:annual:2026-12-20', 'd:ends:2026-12-25',
    ]);
  });

  it('filters by category, status, price, renewal date, account and importance', () => {
    const subs = [
      sub({ id: 'a', categoryId: 'fun', accountId: 'card', importance: 'rare', amountCents: 500 }),
      sub({ id: 'b', amountCents: 3_000, nextRenewalDate: '2027-02-01' }),
      sub({ id: 'c', status: 'cancelled' }),
    ];
    const f = (over: Partial<typeof EMPTY_FILTERS>) => applySubscriptionFilters(subs, { ...EMPTY_FILTERS, ...over }, TODAY).map((s) => s.id);
    expect(f({})).toEqual(['a', 'b']);
    expect(f({ showEnded: true })).toEqual(['a', 'b', 'c']);
    expect(f({ status: 'cancelled' })).toEqual(['c']);
    expect(f({ categoryId: 'fun' })).toEqual(['a']);
    expect(f({ accountId: 'none' })).toEqual(['b']);
    expect(f({ importance: 'rare' })).toEqual(['a']);
    expect(f({ minMonthlyCents: 1_000 })).toEqual(['b']);
    expect(f({ maxMonthlyCents: 1_000 })).toEqual(['a']);
    expect(f({ renewsWithinDays: 14 })).toEqual(['a']);
  });
});

describe('savings', () => {
  it('keeps projected savings (an estimate) apart from actual savings', () => {
    const considering = sub({ id: 'a', status: 'considering', cancelFeeCents: 1_500 });
    expect(projectedSavings(considering, TODAY)).toMatchObject({ charges: 12, chargesCents: 12_000, feeCents: 1_500, netCents: 10_500 });
    const cancelled = sub({ id: 'b', status: 'cancelled', cancelledOn: '2026-09-05', nextRenewalDate: '2026-09-10', cancelFeeCents: 500 });
    // Sep 10, Oct 10 and Nov 10 fall after the cancellation and before today.
    expect(actualSavings(cancelled, TODAY)).toMatchObject({ charges: 3, chargesCents: 3_000, netCents: 2_500 });
    const summary = savingsSummary([considering, cancelled, sub({ id: 'c' })], TODAY);
    expect(summary.potentialCents).toBe(10_500);
    expect(summary.actualCents).toBe(2_500);
  });

  it('counts savings only after the last expected charge of a scheduled cancellation', () => {
    const s = sub({ status: 'cancel_scheduled', lastChargeDate: '2027-01-10' });
    expect(projectedSavings(s, TODAY).charges).toBe(10);
  });

  it('compares a cancellation fee with the charges it avoids', () => {
    const cmp = feeComparison(sub({ cancelFeeCents: 2_500 }), TODAY);
    expect(cmp).toMatchObject({ feeCents: 2_500, savings12Cents: 12_000, netCents: 9_500, breakEvenDate: '2027-02-10' });
  });

  it('simulates changes without touching any record', () => {
    const subs = [sub({ id: 'a', cancelFeeCents: 300 }), sub({ id: 'b', amountCents: 2_000 })];
    const before = JSON.stringify(subs);
    const result = simulate(subs, [{ subscriptionId: 'a', action: 'cancel' }, { subscriptionId: 'b', action: 'plan', amountCents: 1_500, switchFeeCents: 200 }]);
    expect(result).toMatchObject({ currentMonthlyCents: 3_000, newMonthlyCents: 1_500, monthlySavingsCents: 1_500, annualSavingsCents: 18_000, feesCents: 500, firstYearNetCents: 17_500 });
    expect(JSON.stringify(subs)).toBe(before);
  });
});

describe('price history', () => {
  it('records the first price, edits, and percentage changes', async () => {
    const s = await newSub({ feesCents: 100 });
    let prices = priceHistory(s.id, await db.subscriptionPrices.toArray());
    expect(prices.map((p) => [p.amountCents, p.source])).toEqual([[1_100, 'setup']]);

    await changeSubscriptionPrice({ subscriptionId: s.id, amountCents: 1_200, effectiveDate: '2027-01-01' });
    // An edit made somewhere else is picked up by the sync, once.
    await repo('subscriptions').update(s.id, { amountCents: 1_500 } as never);
    expect(await ensureSubscriptionPrices('2027-02-01')).toBe(1);
    expect(await ensureSubscriptionPrices('2027-02-01')).toBe(0);
    prices = priceHistory(s.id, await db.subscriptionPrices.toArray());
    expect(prices.map((p) => p.amountCents)).toEqual([1_100, 1_300, 1_600]);
    expect(priceChanges(prices).map((c) => [c.date, c.changeCents, c.changeBps])).toEqual([['2027-01-01', 200, 1_818], ['2027-02-01', 300, 2_308]]);
  });

  it('flags unexpected increases and matches spending entries to subscriptions', () => {
    const s = sub({ name: 'Video Streaming', feesCents: 50 });
    expect(unexpectedIncrease(s, 1_050)).toBeNull();
    expect(unexpectedIncrease(s, 1_260)).toMatchObject({ expectedCents: 1_050, increaseCents: 210, changeBps: 2_000 });
    expect(subscriptionForTransaction([s], { description: 'VIDEO STREAMING*monthly', linkedTable: null, linkedId: null })?.id).toBe('s1');
    expect(subscriptionForTransaction([s], { description: 'Streaming snacks', linkedTable: null, linkedId: null })).toBeNull();
    expect(subscriptionForTransaction([{ ...s, status: 'cancelled' }], { description: 'Video Streaming', linkedTable: null, linkedId: null })).toBeNull();
  });
});

describe('charges', () => {
  it('records a charge once per renewal, includes fees and moves a custom schedule forward', async () => {
    const s = await newSub({ feesCents: 100, frequency: 'custom', customEvery: 2, customUnit: 'weeks' });
    await recordSubscriptionCharge({ subscriptionId: s.id, date: '2026-12-10', amountCents: 1_100 });
    expect((await db.subscriptions.get(s.id))!.nextRenewalDate).toBe('2026-12-24');
    await expect(recordSubscriptionCharge({ subscriptionId: s.id, renewalDate: '2026-12-10', date: '2026-12-10', amountCents: 1_100 })).rejects.toBeInstanceOf(DuplicateError);
    const tx = (await db.transactions.toArray())[0];
    expect(tx).toMatchObject({ linkedTable: 'subscriptions', linkedId: s.id, linkedDate: '2026-12-10', amountCents: 1_100, kind: 'expense' });
  });

  it('links an entry already recorded instead of adding a second one', async () => {
    const account = await repo('accounts').create({ name: 'Card', type: 'credit_card', openingBalanceCents: 0, openingDate: '2026-11-01', includeInNetWorth: true } as never);
    const s = await newSub({ accountId: account.id });
    const { transaction } = await addTransaction({ date: '2026-12-10', description: 'Music', amountCents: 1_000, kind: 'expense', accountId: account.id, status: 'cleared' });
    const undo = await recordSubscriptionCharge({ subscriptionId: s.id, date: '2026-12-10', amountCents: 1_000, linkTransactionId: transaction.id });
    expect(await db.transactions.count()).toBe(1);
    expect(currentBalance((await db.accounts.get(account.id))!, await db.transactions.toArray())).toBe(1_000);
    await undoAction(undo);
    expect((await db.transactions.get(transaction.id))!.linkedTable ?? null).toBeNull();
    expect((await db.subscriptions.get(s.id))!.nextRenewalDate).toBe('2026-12-10');
  });

  it('saves a higher charge as the new price only when asked, and ends a free trial', async () => {
    const s = await newSub({ status: 'trial', feesCents: 100 });
    await recordSubscriptionCharge({ subscriptionId: s.id, date: '2026-12-10', amountCents: 1_400, updatePrice: true });
    const after = (await db.subscriptions.get(s.id))!;
    expect(after).toMatchObject({ amountCents: 1_300, feesCents: 100, status: 'active' });
    expect(priceHistory(s.id, await db.subscriptionPrices.toArray()).map((p) => [p.amountCents, p.source])).toEqual([[1_100, 'setup'], [1_400, 'charge']]);
    await recordSubscriptionCharge({ subscriptionId: s.id, date: '2027-01-10', amountCents: 1_900 });
    expect((await db.subscriptions.get(s.id))!.amountCents).toBe(1_300);
  });
});

describe('cancellation workflow', () => {
  it('never marks a subscription canceled until it is confirmed, and keeps its history', async () => {
    const s = await newSub({ cancelFeeCents: 500 });
    await recordSubscriptionCharge({ subscriptionId: s.id, date: '2026-12-10', amountCents: 1_000 });
    await setSubscriptionStatus(s.id, 'considering');
    await scheduleCancellation({ subscriptionId: s.id, cancelDeadline: '2027-01-05', lastChargeDate: '2026-12-10', confirmation: 'ABC-1', followUpDate: '2027-01-08' });
    let current = (await db.subscriptions.get(s.id))!;
    expect(current.status).toBe('cancel_scheduled');
    expect(current.cancelledOn ?? null).toBeNull();
    const reminder = (await db.reminders.toArray())[0];
    expect(reminder).toMatchObject({ dueDate: '2027-01-08', linkedTable: 'subscriptions', linkedId: s.id, done: false, isRequired: true });
    // No more charges are expected after the last one.
    const data = await loadFinanceData();
    expect(recurringItems(data, TODAY, '2027-03-31', TODAY, { sources: ['subscription'] })).toEqual([]);

    await confirmCancellation({ subscriptionId: s.id, cancelledOn: '2026-12-20', feeCents: 500 });
    current = (await db.subscriptions.get(s.id))!;
    expect(current).toMatchObject({ status: 'cancelled', cancelledOn: '2026-12-20', cancelConfirmation: 'ABC-1', autoRenew: false });
    expect((await db.reminders.get(reminder.id))!.done).toBe(true);
    const txs = await db.transactions.where('linkedId').equals(s.id).toArray();
    expect(txs.map((t) => t.description).sort()).toEqual(['Music', 'Music cancellation fee']);
    expect(await db.subscriptionPrices.where('subscriptionId').equals(s.id).count()).toBe(1);

    await reactivateSubscription(s.id, '2027-02-01');
    expect((await db.subscriptions.get(s.id))!).toMatchObject({ status: 'active', autoRenew: true, cancelledOn: null, nextRenewalDate: '2027-02-01' });
  });

  it('can undo a confirmed cancellation', async () => {
    const s = await newSub();
    const undo = await confirmCancellation({ subscriptionId: s.id, cancelledOn: TODAY });
    await undoAction(undo);
    expect((await db.subscriptions.get(s.id))!.status).toBe('active');
  });
});

describe('monthly review', () => {
  it('saves one review per month, updates it, and never cancels anything', async () => {
    const s = await newSub();
    await saveReview({ subscriptionId: s.id, month: '2026-12', usedRecently: 'no', importance: 'rare' }, TODAY);
    // Answers alone never change the status, however rarely it is used.
    expect((await db.subscriptions.get(s.id))!).toMatchObject({ status: 'active', importance: 'rare' });
    await saveReview({ subscriptionId: s.id, month: '2026-12', usedRecently: 'no', decision: 'cancel' }, TODAY);
    expect(await db.subscriptionReviews.count()).toBe(1);
    expect((await db.subscriptions.get(s.id))!.status).toBe('considering');
    await saveReview({ subscriptionId: s.id, month: '2026-12', decision: 'keep' }, TODAY);
    expect((await db.subscriptions.get(s.id))!.status).toBe('active');
  });
});

describe('reminders', () => {
  it('gives one summary of renewals, trials and deadlines, or one notice each', () => {
    const settings = mergeSettings(DEFAULT_SETTINGS, {});
    const data = { bills: [], subscriptions: [
      sub({ id: 'a', nextRenewalDate: '2026-12-08' }),
      sub({ id: 'b', name: 'Fitness', status: 'trial', trialEndsOn: '2026-12-07', nextRenewalDate: '2026-12-07' }),
      sub({ id: 'c', name: 'Cloud', nextRenewalDate: '2027-01-30', cancelDeadline: '2026-12-09' }),
      sub({ id: 'd', name: 'Far', nextRenewalDate: '2026-12-30' }),
    ] };
    const summary = subscriptionReminderSummary(data, settings, TODAY);
    expect(summary.items.map((i) => `${i.sub.id}:${i.kind}`)).toEqual(['b:trial', 'b:renewal', 'a:renewal', 'c:deadline']);
    expect(summary.text).toBe('2 subscriptions renew soon, 1 free trial ends, 1 cancellation deadline.');
    expect(individualNotices(summary, TODAY)).toHaveLength(4);
    expect(subscriptionReminderSummary(data, mergeSettings(settings, { reminders: { enabled: false } }), TODAY).items).toEqual([]);
  });
});

describe('shared obligations', () => {
  it('feeds charges with fees into the recurring list, safe-to-spend and yearly costs once', async () => {
    const account = await repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: 100_000, openingDate: '2026-11-01', includeInNetWorth: true } as never);
    const s = await newSub({ feesCents: 100, accountId: account.id });
    await newSub({ name: 'Paused', status: 'paused', accountId: account.id });
    const data = await loadFinanceData();
    const items = recurringItems(data, TODAY, '2027-01-31', TODAY, { sources: ['subscription'] });
    expect(items.map((i) => [i.sourceId, i.date, i.amountDueCents])).toEqual([[s.id, '2026-12-10', 1_100], [s.id, '2027-01-10', 1_100]]);
    const safe = computeSafeToSpend(data, TODAY);
    expect(safe.lines.find((l) => l.key === 'subscriptions')?.amount).toBe(-1_100);
    expect(annualRecurringCosts(data).lines.filter((l) => l.source === 'subscription').map((l) => l.yearlyCents)).toEqual([13_200]);

    // A bill marked as the same payment means it is counted only once.
    await repo('bills').create({ name: 'Music bill', amountCents: 1_100, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-10', autopay: true, isEssential: false, coversTable: 'subscriptions', coversId: s.id } as never);
    const again = await loadFinanceData();
    expect(recurringItems(again, TODAY, '2026-12-31', TODAY, { sources: ['subscription'] })).toEqual([]);
  });
});

describe('version 4 → 5 upgrade', () => {
  it('keeps subscriptions and adds the new details', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v4 = new Dexie(DB_NAME);
    v4.version(4).stores({ subscriptions: 'id, name, nextRenewalDate, status, archived, isDemo', settings: 'key' });
    await v4.open();
    await v4.table('subscriptions').bulkAdd([
      { ...base('s1'), name: 'Music', amountCents: 999, frequency: 'monthly', nextRenewalDate: '2026-12-09', status: 'active', stillUseful: 'unsure' },
      { ...base('s2'), name: 'Old', amountCents: 500, frequency: 'monthly', nextRenewalDate: '2026-10-01', status: 'cancelled', stillUseful: 'no' },
    ]);
    v4.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBeGreaterThanOrEqual(5);
    expect(await upgraded.subscriptions.get('s1')).toMatchObject({ name: 'Music', amountCents: 999, autoRenew: true, importance: 'occasional' });
    expect(await upgraded.subscriptions.get('s2')).toMatchObject({ status: 'cancelled', importance: 'rare' });
    expect((await upgraded.subscriptions.get('s2'))!.cancelledOn).toBeTruthy();
    const prices = await upgraded.subscriptionPrices.toArray() as SubscriptionPrice[];
    expect(prices.map((p) => [p.subscriptionId, p.amountCents, p.source]).sort()).toEqual([['s1', 999, 'setup'], ['s2', 500, 'setup']]);
    upgraded.close();
    await db.open();
  });
});
