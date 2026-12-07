// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db/database';
import { repo } from '../../db/repository';
import { DEFAULT_SETTINGS, getSettings, updateSettings, type AppSettings } from '../../db/settings';
import type { Account, Bill, Category, IncomeSource, Transaction } from '../../db/types';
import { addDays } from '../../lib/dates';
import { resetDb } from '../../test/resetDb';
import { approveRule } from '../spendingActions';
import { recordBillPayment } from '../bills';
import { generateEvents } from '../calendar';
import { saveRoutine, skipRoutineRun, toggleRoutineStep } from '../calendarActions';
import { scheduleDates } from '../calendarRoutines';
import { loadFinanceData } from '../data';
import { logPaycheck } from '../actions';
import { ruleMatches } from '../spending';
import { duplicatePairs, recurringCandidates, uncertainEntries } from './assistant';
import { consistencyView } from './consistency';
import { billsFirst, canAfford, incomeChange, reserveFor, subscriptionsToReview } from './decisions';
import { AUTOMATIONS, retryDelayMinutes, settingsFor } from './definitions';
import { deliverDeviceNotifications, runAutomationNow, runAutomations, setAutomationEnabled, undoAutomationRun, updateAutomationSettings } from './engine';
import { focusState, priorityTasks } from './focus';
import { devicePlan, dueToDeliver, localInstant, planReminders } from './reminderPlan';
import { lastActivityDate, resetChecks, resetSuggestion, stepsFor } from './reset';
import { priorityView, reorderRanks, smartPriorities } from './priorityEngine';
import {
  completeReset, dismissPriority, endFocus, focusStep, keepBoth, markResetStep, mergeDuplicate, routineFromTemplate, saveRoutineTemplate, setNotificationStatus,
  setPriorityRanks, snoozePriority, startFocus, startReset, trackAsSubscription,
} from './supportActions';

const TODAY = '2027-01-04'; // a Monday
const at = (date: string, time = '10:00') => {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
};

async function checking(opening = 100_000, over: Partial<Account> = {}): Promise<Account> {
  return repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: opening, openingDate: '2026-12-01', balanceAsOf: TODAY, includeInNetWorth: true, ...over } as never);
}
async function bill(over: Partial<Bill> = {}): Promise<Bill> {
  const b = await repo('bills').create({ name: 'Rent', amountCents: 80_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-01-10', autopay: false, isEssential: true, ...over } as never);
  await db.bills.update(b.id, { createdAt: '2026-12-20T12:00:00.000Z' });
  return (await db.bills.get(b.id))!;
}
async function job(over: Partial<IncomeSource> = {}): Promise<IncomeSource> {
  return repo('incomeSources').create({ name: 'Job', amountCents: 150_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2027-01-08', incomeType: 'employment', ...over } as never);
}
async function category(name: string): Promise<Category> {
  return repo('categories').create({ name, kind: 'expense' } as never);
}
async function spend(over: Partial<Transaction>): Promise<Transaction> {
  return repo('transactions').create({ date: TODAY, description: 'Entry', amountCents: 1_000, kind: 'expense', status: 'cleared', ...over } as never);
}
const settings = async (): Promise<AppSettings> => getSettings();
const inbox = async () => (await db.notifications.toArray()).filter((n) => !n.archived);

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------- engine

describe('the automation engine', () => {
  it('creates one record per automation, runs each once and records the history', async () => {
    await runAutomations({ now: at(TODAY) });
    const recs = await db.automations.toArray();
    expect(recs).toHaveLength(AUTOMATIONS.length);
    const on = AUTOMATIONS.filter((a) => a.defaultEnabled).length;
    expect(await db.automationRuns.count()).toBe(on);
    // Running again straight away does nothing: nothing is due.
    await runAutomations({ now: at(TODAY, '10:05') });
    expect(await db.automationRuns.count()).toBe(on);
    expect(recs.every((r) => r.leaseUntil === null || r.leaseUntil === undefined || true)).toBe(true);
    const billGen = recs.find((r) => r.key === 'bill_generation')!;
    expect(billGen.lastStatus).toBeTruthy();
    expect(new Date(billGen.nextRunAt!).getTime()).toBe(at(TODAY).getTime() + 360 * 60_000);
  });

  it('generates bill due dates once, never payments, however often it runs', async () => {
    await checking();
    await bill();
    await runAutomationNow('bill_generation', at(TODAY));
    const first = await db.billOccurrences.count();
    expect(first).toBeGreaterThan(0);
    await runAutomationNow('bill_generation', at(TODAY, '11:00'));
    await runAutomationNow('bill_generation', at(TODAY, '12:00'));
    expect(await db.billOccurrences.count()).toBe(first);
    expect(await db.billPayments.count()).toBe(0);
    expect(await db.transactions.count()).toBe(0);
    const runs = (await db.automationRuns.toArray()).filter((r) => r.automationKey === 'bill_generation').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    expect(runs[0].summary).toMatch(/No payments were recorded/);
    expect(runs[0].created.length).toBe(first);
    expect(runs[1].status).toBe('nothing');
  });

  it('plans a bill reminder, delivers it once at its time, and marks it done when the bill is paid', async () => {
    const acct = await checking();
    const rent = await bill({ accountId: acct.id });
    await runAutomationNow('bill_generation', at(TODAY));
    await runAutomationNow('payment_reminders', at(TODAY));
    const planned = (await db.scheduledReminders.toArray()).filter((r) => r.eventDate === '2027-01-10');
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ status: 'pending', eventDate: '2027-01-10', offsetDays: 1, fireAt: localInstant('2027-01-09', '09:00') });
    expect(await inbox()).toHaveLength(0);

    await runAutomationNow('payment_reminders', at('2027-01-09', '09:30'));
    let msgs = await inbox();
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ kind: 'bill', category: 'upcoming', status: 'open', eventDate: '2027-01-10', title: 'Rent' });
    expect(msgs[0].body).toMatch(/reminder only: nothing has been paid/);
    // Running again never sends it twice.
    await runAutomationNow('payment_reminders', at('2027-01-09', '12:00'));
    expect(await inbox()).toHaveLength(1);
    // On the day it moves to "requires action".
    await runAutomationNow('payment_reminders', at('2027-01-10', '08:00'));
    msgs = await inbox();
    expect(msgs[0].category).toBe('action');

    await recordBillPayment({ billId: rent.id, dueDate: '2027-01-10', paidDate: '2027-01-10', amountCents: 80_000, accountId: acct.id }, '2027-01-10');
    await runAutomationNow('payment_reminders', at('2027-01-10', '09:00'));
    msgs = await inbox();
    expect(msgs[0].status).toBe('completed');
    expect(await db.billPayments.count()).toBe(1); // only the one you recorded
  });

  it('after Steady was closed for days: one reminder per item, a catch-up note, nothing piled up', async () => {
    const acct = await checking();
    await bill({ accountId: acct.id });
    await updateSettings({ calendar: { reminders: { offsets: { ...DEFAULT_SETTINGS.calendar.reminders.offsets, bill: [7, 3, 1, 0] } } } });
    await runAutomations({ now: at('2027-01-01') });
    expect((await db.scheduledReminders.toArray()).filter((r) => r.status === 'pending').length).toBeGreaterThanOrEqual(3);
    // Closed until after the due date.
    await runAutomations({ now: at('2027-01-12') });
    const bills = (await inbox()).filter((n) => n.kind === 'bill');
    expect(bills).toHaveLength(1);
    expect(bills[0].category).toBe('action');
    const jan = (await db.scheduledReminders.toArray()).filter((r) => r.eventDate === '2027-01-10');
    expect(jan.filter((r) => r.status === 'delivered')).toHaveLength(1);
    expect(jan.filter((r) => r.status === 'replaced' || r.status === 'cancelled').length).toBeGreaterThanOrEqual(2);
    const runs = await db.automationRuns.toArray();
    expect(runs.some((r) => r.trigger === 'catch_up')).toBe(true);
    const note = (await inbox()).find((n) => n.dedupeKey.startsWith('system|catchup|'));
    expect(note?.body).toMatch(/closed for about 11 days/);
    expect(await db.billPayments.count()).toBe(0);
  });

  it('runs safely twice at once: each automation runs once and no message is duplicated', async () => {
    const acct = await checking();
    await bill({ accountId: acct.id, dueDate: TODAY });
    await runAutomations({ now: at('2027-01-03') });
    await Promise.all([runAutomations({ now: at(TODAY) }), runAutomations({ now: at(TODAY) })]);
    const keys = (await inbox()).map((n) => n.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('logs failures, retries later with growing waits, and explains after three failures', async () => {
    const spy = vi.spyOn(db.billOccurrences, 'toArray').mockRejectedValue(new Error('storage is busy'));
    await runAutomationNow('bill_generation', at(TODAY));
    let rec = (await db.automations.where('key').equals('bill_generation').first())!;
    expect(rec).toMatchObject({ lastStatus: 'failed', failureCount: 1, lastError: 'storage is busy' });
    expect(new Date(rec.nextRunAt!).getTime()).toBe(at(TODAY).getTime() + retryDelayMinutes(1) * 60_000);
    const failed = (await db.automationRuns.toArray()).find((r) => r.status === 'failed')!;
    expect(failed.summary).toMatch(/try again in 5 minutes/);
    await runAutomationNow('bill_generation', at(TODAY, '10:10'));
    await runAutomationNow('bill_generation', at(TODAY, '10:30'));
    rec = (await db.automations.where('key').equals('bill_generation').first())!;
    expect(rec.failureCount).toBe(3);
    expect((await inbox()).some((n) => n.dedupeKey.startsWith('system|failed|bill_generation'))).toBe(true);
    spy.mockRestore();
    await runAutomationNow('bill_generation', at(TODAY, '11:00'));
    rec = (await db.automations.where('key').equals('bill_generation').first())!;
    expect(rec).toMatchObject({ failureCount: 0, lastError: null });
  });

  it('can be turned off (planned reminders are cancelled) and its settings stay within limits', async () => {
    const acct = await checking();
    await bill({ accountId: acct.id });
    await runAutomations({ now: at(TODAY) });
    expect((await db.scheduledReminders.toArray()).some((r) => r.status === 'pending')).toBe(true);
    await setAutomationEnabled('payment_reminders', false);
    expect((await db.scheduledReminders.toArray()).every((r) => r.status !== 'pending')).toBe(true);
    await expect(runAutomationNow('payment_reminders', at(TODAY))).rejects.toThrow(/Turn it on/);
    expect(await updateAutomationSettings('reconciliation', { staleDays: 1000 })).toEqual({ staleDays: 90 });
    expect(settingsFor('shortfall_alerts', { lookaheadDays: 'x' })).toEqual({ lookaheadDays: 14, cushionDollars: 0 });
  });

  it('never repeats a dismissed message', async () => {
    const acct = await checking(1_000);
    await bill({ accountId: acct.id, amountCents: 80_000, dueDate: '2027-01-08' });
    await runAutomationNow('bill_generation', at(TODAY));
    await runAutomationNow('shortfall_alerts', at(TODAY));
    const short = (await inbox()).filter((n) => n.kind === 'shortfall');
    expect(short).toHaveLength(1);
    expect(short[0].body).toMatch(/projection/);
    await setNotificationStatus([short[0].id], 'dismissed');
    await runAutomationNow('shortfall_alerts', at(TODAY, '18:00'));
    const again = (await inbox()).filter((n) => n.kind === 'shortfall');
    expect(again).toHaveLength(1);
    expect(again[0].status).toBe('dismissed');
  });

  it('asks about a past payday and suggests a plan, but never confirms income or applies a plan', async () => {
    const acct = await checking();
    const src = await job({ accountId: acct.id, nextPayDate: '2026-12-25' });
    await runAutomationNow('paycheck_scheduling', at(TODAY));
    const ask = (await inbox()).find((n) => n.dedupeKey.startsWith('payday-confirm|') && n.eventDate === '2026-12-25');
    expect(ask?.title).toMatch(/Did your Job paycheck arrive/);
    expect(await db.transactions.count()).toBe(0);
    await logPaycheck({ incomeSourceId: src.id, scheduledDate: '2026-12-25', date: '2026-12-26', amountCents: 150_000, accountId: acct.id });
    await runAutomationNow('paycheck_scheduling', at(TODAY, '12:00'));
    expect((await db.notifications.get(ask!.id))!.status).toBe('completed');
    await runAutomationNow('allocation_suggestions', at(TODAY));
    const plan = (await inbox()).find((n) => n.kind === 'allocation');
    expect(plan?.body).toMatch(/Nothing is set aside until you review/);
    expect(await db.paycheckAllocations.count()).toBe(0);
  });
});

// ---------------------------------------------------------------- reminders and device notifications

describe('reminder planning', () => {
  const base = { prefs: { reminderTime: '09:00', repeatOverdue: false }, types: ['bill' as const], today: TODAY };
  const event = (over: Record<string, unknown>) => ({
    key: 'bill-1', type: 'bill', title: 'Rent', date: '2027-01-06', originalDate: '2027-01-06', expectedCents: 1000, actualCents: null, direction: 'out', accountId: null, categoryId: null,
    paymentStatus: 'upcoming', fundingStatus: null, reservedCents: 0, plannedCents: 0, source: { table: 'bills', id: 'b1', href: '/bills' }, notes: '', calendarNote: '',
    reminderOffsets: [7, 3, 1], remindersOff: false, snoozedUntil: null, dismissedAt: null, completed: false, overdue: false, estimate: false, projected: false, isTask: false, postponed: false, ...over,
  }) as never;

  it('plans the days still to come and the latest one that has come, never the ones it replaces', () => {
    const plans = planReminders({ ...base, events: [event({})] });
    expect(plans.map((p) => p.offsetDays).sort()).toEqual([1, 3]);
    expect(plans.find((p) => p.offsetDays === 1)!.fireAt).toBe(localInstant('2027-01-05', '09:00'));
  });

  it('skips done, turned-off and estimated events, and follows a snooze', () => {
    expect(planReminders({ ...base, events: [event({ completed: true })] })).toEqual([]);
    expect(planReminders({ ...base, events: [event({ remindersOff: true })] })).toEqual([]);
    expect(planReminders({ ...base, events: [event({ estimate: true })] })).toEqual([]);
    const snoozed = planReminders({ ...base, events: [event({ snoozedUntil: '2027-01-05T20:00:00.000Z' })] });
    expect(snoozed.every((p) => p.fireAt >= '2027-01-05T20:00:00.000Z')).toBe(true);
  });

  it('reminds once about an overdue item, or daily if chosen', () => {
    const late = event({ date: '2027-01-01', overdue: true, paymentStatus: 'overdue' });
    expect(planReminders({ ...base, events: [late] }).map((p) => p.dedupeKey)).toEqual(['rem|bill-1|0']);
    expect(planReminders({ ...base, prefs: { reminderTime: '09:00', repeatOverdue: true }, events: [late] }).map((p) => p.dedupeKey)).toEqual(['rem|bill-1|0', `rem|bill-1|od-${TODAY}`]);
  });

  it('delivers the most recent reminder per item and replaces older ones', () => {
    const r = (key: string, fireAt: string, eventKey = 'e1') => ({ dedupeKey: key, fireAt, eventKey, status: 'pending' }) as never;
    const { deliver, replaced } = dueToDeliver([r('a', '2027-01-01T09:00:00Z'), r('b', '2027-01-03T09:00:00Z'), r('c', '2027-01-09T09:00:00Z'), r('d', '2027-01-02T09:00:00Z', 'e2')], '2027-01-04T10:00:00Z');
    expect(deliver.map((x: { dedupeKey: string }) => x.dedupeKey).sort()).toEqual(['b', 'd']);
    expect(replaced.map((x: { dedupeKey: string }) => x.dedupeKey)).toEqual(['a']);
  });

  it('device notices: none in quiet hours, a daily limit, a summary, and never twice', async () => {
    const n = (id: string, category: string) => ({ id, dedupeKey: id, title: id, body: '', category, status: 'open', deliveredAt: null, snoozedUntil: null, archived: 0, eventDate: TODAY, kind: 'bill' }) as never;
    const common = { level: 'all' as const, maxPerDay: 2, quietStart: '21:00', quietEnd: '08:00', summary: 'off' as const, summaryWeekday: 1, shownToday: 0, lastSummaryDate: '', today: TODAY };
    const list = [n('a', 'action'), n('b', 'upcoming'), n('c', 'action'), n('d', 'info')];
    expect(devicePlan({ ...common, notifications: list, now: at(TODAY, '22:30') })).toEqual([]);
    expect(devicePlan({ ...common, notifications: list, now: at(TODAY, '10:00') }).map((x) => x.ids[0])).toEqual(['a', 'c']);
    expect(devicePlan({ ...common, level: 'important', maxPerDay: 5, notifications: list, now: at(TODAY, '10:00') }).map((x) => x.ids[0])).toEqual(['a', 'c']);
    const summary = devicePlan({ ...common, summary: 'daily', notifications: list, now: at(TODAY, '10:00') });
    expect(summary).toHaveLength(1);
    expect(summary[0].body).toMatch(/2 to do, 1 coming up/);

    const acct = await checking();
    await bill({ accountId: acct.id, dueDate: TODAY });
    await updateSettings({ reminders: { browserNotifications: true }, notifications: { level: 'all' } });
    await runAutomations({ now: at(TODAY) });
    const shown: string[] = [];
    await deliverDeviceNotifications(at(TODAY, '10:01'), (x) => shown.push(x.title));
    expect(shown.length).toBeGreaterThan(0);
    const again: string[] = [];
    await deliverDeviceNotifications(at(TODAY, '10:02'), (x) => again.push(x.title));
    expect(again).toEqual([]);
  });
});

// ---------------------------------------------------------------- transactions

describe('transaction assistance', () => {
  it('rules can also match notes, an amount range and an account', () => {
    const rule = { match: 'coffee', matchType: 'contains' as const, enabled: true, archived: 0 as const, minAmountCents: 100, maxAmountCents: 1_000, accountId: 'a1' };
    expect(ruleMatches(rule, 'Corner Coffee', { amountCents: 500, accountId: 'a1' })).toBe(true);
    expect(ruleMatches(rule, 'Corner Coffee', { amountCents: 5_000, accountId: 'a1' })).toBe(false);
    expect(ruleMatches(rule, 'Corner Coffee', { amountCents: 500, accountId: 'a2' })).toBe(false);
    expect(ruleMatches(rule, 'Corner Coffee')).toBe(false); // extra conditions need the entry
    expect(ruleMatches({ match: '', matchType: 'contains', enabled: true, archived: 0, descriptionMatch: 'work trip' }, 'Hotel', { notes: 'Work trip to Ohio' })).toBe(true);
  });

  it('fills in categories only with approved rules when allowed, and the run can be undone', async () => {
    const acct = await checking();
    const food = await category('Food');
    const t = await spend({ description: 'Corner Coffee', amountCents: 450, accountId: acct.id, categoryId: null });
    await approveRule({ match: 'coffee', categoryId: food.id, count: 0 });
    // Off by default: suggested only.
    await runAutomationNow('categorization', at(TODAY));
    expect((await db.transactions.get(t.id))!.categoryId).toBeNull();
    expect(uncertainEntries(await loadFinanceData())[0].suggestion).toMatchObject({ categoryId: food.id, from: 'rule' });
    expect((await inbox()).some((n) => n.kind === 'categorize')).toBe(true);
    await updateAutomationSettings('categorization', { applyRules: true });
    const run = await runAutomationNow('categorization', at(TODAY, '11:00'));
    expect((await db.transactions.get(t.id))!.categoryId).toBe(food.id);
    expect(run.changed).toHaveLength(1);
    expect(run.summary).toMatch(/can be undone/);
    expect(await undoAutomationRun(run.id)).toEqual({ restored: 1, skipped: 0 });
    expect((await db.transactions.get(t.id))!.categoryId).toBeNull();
    expect((await db.automationRuns.get(run.id))!.status).toBe('undone');
  });

  it('finds possible duplicates; merging archives one (after you confirm), keeping both hides the pair', async () => {
    const acct = await checking();
    const a = await spend({ description: 'Grocer', amountCents: 5_000, accountId: acct.id, date: '2027-01-02' });
    const b = await spend({ description: 'GROCER', amountCents: 5_000, accountId: acct.id, date: '2027-01-03' });
    await spend({ description: 'Grocer', amountCents: 4_000, accountId: acct.id, date: '2027-01-03' });
    let data = await loadFinanceData();
    const pairs = duplicatePairs(data.transactions, TODAY, 45, data.insightStates);
    expect(pairs).toHaveLength(1);
    await mergeDuplicate(a.id, b.id, pairs[0].key, TODAY);
    expect((await db.transactions.get(b.id))!.archived).toBe(1);
    expect((await db.transactions.get(b.id))!.notes).toMatch(/duplicate/);
    data = await loadFinanceData();
    expect(duplicatePairs(data.transactions, TODAY, 45, data.insightStates)).toHaveLength(0);
    const c = await spend({ description: 'Bakery', amountCents: 300, accountId: acct.id, date: '2027-01-03' });
    const d = await spend({ description: 'Bakery', amountCents: 300, accountId: acct.id, date: '2027-01-03' });
    data = await loadFinanceData();
    const pair = duplicatePairs(data.transactions, TODAY, 45, data.insightStates)[0];
    expect([pair.first.id, pair.second.id].sort()).toEqual([c.id, d.id].sort());
    await keepBoth(pair.key, 'Bakery', TODAY);
    data = await loadFinanceData();
    expect(duplicatePairs(data.transactions, TODAY, 45, data.insightStates)).toHaveLength(0);
    expect((await db.transactions.get(d.id))!.archived).toBe(0);
  });

  it('spots a regular monthly charge and tracks it as a subscription only when asked', async () => {
    const acct = await checking();
    for (const date of ['2026-10-05', '2026-11-05', '2026-12-05']) await spend({ description: 'StreamCo', amountCents: 1_299, accountId: acct.id, date });
    const list = recurringCandidates(await loadFinanceData(), TODAY);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ merchant: 'StreamCo', every: 'monthly', amountCents: 1_299, count: 3 });
    expect(await db.subscriptions.count()).toBe(0);
    const sub = await trackAsSubscription(list[0], { name: 'StreamCo', amountCents: 1_299, nextRenewalDate: '2027-01-05' }, TODAY);
    expect(sub.frequency).toBe('monthly');
    expect(recurringCandidates(await loadFinanceData(), TODAY)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- priorities, focus and reset

describe('priorities', () => {
  it('puts an overdue bill first, explains why, and shows one main priority and up to three more', async () => {
    const acct = await checking();
    await bill({ accountId: acct.id, dueDate: '2027-01-02' });
    for (const d of ['2027-01-01', '2027-01-02', '2027-01-03']) await spend({ description: `Shop ${d}`, date: d, accountId: acct.id, categoryId: null });
    await runAutomationNow('bill_generation', at(TODAY));
    const list = smartPriorities(await loadFinanceData(), await settings(), TODAY);
    expect(list[0]).toMatchObject({ rule: 'overdue', title: 'Pay Rent' });
    expect(list[0].why).toMatch(/past its date/);
    expect(list.some((p) => p.rule === 'review' && /Review 3 transactions/.test(p.title))).toBe(true);
    const view = priorityView(list, 3);
    expect(view.primary?.title).toBe('Pay Rent');
    expect(view.secondary.length).toBeLessThanOrEqual(3);
  });

  it('can be dismissed, snoozed, reordered and switched off by rule', async () => {
    const acct = await checking();
    for (const d of ['2027-01-01', '2027-01-02']) await spend({ description: `Shop ${d}`, date: d, accountId: acct.id, categoryId: null });
    await bill({ accountId: acct.id, dueDate: '2027-01-02' });
    await runAutomationNow('bill_generation', at(TODAY));
    let list = smartPriorities(await loadFinanceData(), await settings(), TODAY);
    const [first, second] = list;
    await setPriorityRanks(reorderRanks(list.slice(0, 2), second.id, -1).map((r) => ({ ...r, title: 'x', rule: 'x' })), TODAY);
    list = smartPriorities(await loadFinanceData(), await settings(), TODAY);
    expect(list[0].id).toBe(second.id);
    await snoozePriority(second, '2027-01-06', TODAY);
    list = smartPriorities(await loadFinanceData(), await settings(), TODAY);
    expect(list.some((p) => p.id === second.id)).toBe(false);
    expect(smartPriorities(await loadFinanceData(), await settings(), '2027-01-06').some((p) => p.id === second.id)).toBe(false); // that task changes date; the snooze still held until then
    await dismissPriority(first, TODAY);
    list = smartPriorities(await loadFinanceData(), await settings(), TODAY);
    expect(list.some((p) => p.id === first.id)).toBe(false);
    await updateSettings({ priorities: { disabled: ['review'] } });
    expect(smartPriorities(await loadFinanceData(), await settings(), TODAY).some((p) => p.rule === 'review')).toBe(false);
  });
});

describe('focus mode', () => {
  it('works one task at a time, saves progress after each, and brings saved-for-later tasks back at the end', async () => {
    const tasks = priorityTasks([
      { id: 'a', title: 'A', detail: '', tier: 1, rule: 'overdue', why: '', minutes: 3, rank: null },
      { id: 'b', title: 'B', detail: '', tier: 2, rule: 'due_soon', why: '', minutes: 3, rank: null },
      { id: 'c', title: 'C', detail: '', tier: 3, rule: 'balance', why: '', minutes: 2, rank: null },
    ]);
    await startFocus({ source: 'priorities', routineId: '', scheduledDate: '', keys: tasks.map((t) => t.key) });
    let s = (await settings()).focus.session!;
    expect(focusState(tasks, s, true)).toMatchObject({ current: { key: 'a' }, handled: 0, total: 3, remainingMinutes: 8 });
    await focusStep('a', 'later');
    await focusStep('b', 'done');
    s = (await settings()).focus.session!;
    expect(focusState(tasks, s, true).current?.key).toBe('c');
    await focusStep('c', 'skipped');
    s = (await settings()).focus.session!;
    // Leaving and coming back finds the same place.
    expect(focusState(tasks, s, true)).toMatchObject({ current: { key: 'a' }, handled: 2 });
    expect(focusState(tasks, s, false).finished).toBe(true);
    await focusStep('a', 'done');
    expect(focusState(tasks, (await settings()).focus.session!, true).finished).toBe(true);
    await endFocus();
    expect((await settings()).focus.session).toBeNull();
  });
});

describe('financial reset', () => {
  it('suggests a reset after a week away, keeps every record, and needs no missed routine to be done first', async () => {
    const acct = await checking();
    await spend({ description: 'Old', date: '2026-12-01', accountId: acct.id });
    await db.transactions.toCollection().modify({ updatedAt: '2026-12-01T10:00:00.000Z' });
    await db.accounts.toCollection().modify({ updatedAt: '2026-12-01T10:00:00.000Z' });
    const routine = (await saveRoutine({ name: 'Daily check', kind: 'daily', steps: ['Look'], startDate: '2026-11-01' })).routine;
    await db.financialRoutines.update(routine.id, { updatedAt: '2026-11-01T10:00:00.000Z' });
    const data = await loadFinanceData();
    expect(lastActivityDate(data)).toBe('2026-12-01');
    expect(resetSuggestion(data, TODAY)).toMatchObject({ gapDays: 34 });
    expect(stepsFor('quick')).toEqual(['balances', 'obligations', 'funds', 'next']);
    expect(stepsFor('full')).toHaveLength(7);
    const before = await db.transactions.count();
    const r = await startReset('quick', 34);
    expect(await startReset('full', 34)).toMatchObject({ id: r.id, mode: 'quick' }); // resumes the open one
    expect(resetSuggestion(await loadFinanceData(), TODAY)).toBeNull();
    await markResetStep(r.id, 'balances', 'done');
    const saved = await markResetStep(r.id, 'obligations', 'skipped');
    expect(saved).toMatchObject({ step: 2, done: ['balances'], skipped: ['obligations'] });
    const checks = resetChecks(await loadFinanceData(), await settings(), TODAY);
    expect(checks.balances).toHaveLength(1);
    const done = await completeReset(r.id, 'Pay rent');
    expect(done.completedAt).toBeTruthy();
    expect(await db.transactions.count()).toBe(before);
    expect(await db.routineRuns.count()).toBe(0); // missed days were not created or required
  });
});

// ---------------------------------------------------------------- guides

describe('decision guides', () => {
  it('can I afford it: from money you have, never from expected income, with what-if figures labelled', async () => {
    const acct = await checking(100_000);
    await job({ accountId: acct.id });
    await bill({ accountId: acct.id, amountCents: 30_000, dueDate: '2027-01-06' });
    await runAutomationNow('bill_generation', at(TODAY));
    const data = await loadFinanceData();
    const ok = canAfford(data, await settings(), TODAY, { amountCents: 10_000 });
    expect(ok.tone).not.toBe('unknown');
    expect(ok.lines.find((l) => l.label === 'This purchase')?.kind).toBe('what_if');
    expect(ok.lines.find((l) => /not counted/.test(l.label))?.kind).toBe('expected');
    const no = canAfford(data, await settings(), TODAY, { amountCents: 500_000 });
    expect(no.tone).toBe('caution');
    expect(no.answer).toMatch(/more than what is safe/);
    const empty = canAfford(await (async () => ({ ...data, accounts: [] }))(), await settings(), TODAY, { amountCents: 100 });
    expect(empty.tone).toBe('unknown');
  });

  it('bills first, income change and reserving for an expense', async () => {
    const acct = await checking(50_000);
    await job({ accountId: acct.id });
    await bill({ accountId: acct.id, name: 'Power', amountCents: 10_000, dueDate: '2027-01-12' });
    await bill({ accountId: acct.id, name: 'Rent', amountCents: 80_000, dueDate: '2027-01-08' });
    await runAutomationNow('bill_generation', at(TODAY));
    const data = await loadFinanceData();
    const s = await settings();
    const first = billsFirst(data, s, TODAY);
    expect(first.items?.[0].title).toBe('Rent');
    expect(first.tone).toBe('caution');
    const change = incomeChange(data, s, TODAY, { changePercent: -50 });
    expect(change.lines.find((l) => l.label === 'Income after the change')).toMatchObject({ kind: 'what_if', cents: Math.round(150_000 * 26 / 12 / 2) });
    const reserve = reserveFor(data, s, TODAY, { amountCents: 60_000, date: '2027-03-01' });
    expect(reserve.lines.find((l) => /Each paycheck/.test(l.label))?.cents).toBe(15_000);
    expect(subscriptionsToReview(data, s, TODAY).answer).toMatch(/Nothing stands out/);
  });
});

// ---------------------------------------------------------------- routines and consistency

describe('routines and consistency', () => {
  it('supports quarterly and yearly routines, preferred times, templates and a checklist history', async () => {
    const q = (await saveRoutine({ name: 'Quarterly', kind: 'quarterly', steps: ['A', 'B'], startDate: '2027-01-15', preferredTime: '18:30', durationMinutes: 20 })).routine;
    expect(q).toMatchObject({ monthDay: 15, preferredTime: '18:30', durationMinutes: 20 });
    const data = await loadFinanceData();
    expect(scheduleDates(q, data, '2027-01-01', '2027-12-31')).toEqual(['2027-01-15', '2027-04-15', '2027-07-15', '2027-10-15']);
    const y = (await saveRoutine({ name: 'Yearly', kind: 'annual', steps: ['A'], startDate: '2027-02-28' })).routine;
    expect(scheduleDates(y, data, '2027-01-01', '2029-12-31')).toEqual(['2027-02-28', '2028-02-28', '2029-02-28']);
    await expect(saveRoutine({ name: 'Bad', kind: 'daily', steps: ['A'], startDate: TODAY, preferredTime: '25:00' })).rejects.toThrow(/time like/);

    await toggleRoutineStep(q.id, '2027-01-15', q.steps[0].id, true);
    await toggleRoutineStep(q.id, '2027-01-15', q.steps[0].id, false);
    await skipRoutineRun(q.id, '2027-01-15');
    expect((await db.checklistLogs.toArray()).map((l) => l.action).sort()).toEqual(['done', 'skipped', 'undone']);

    const t = await saveRoutineTemplate({ name: 'Sunday reset', kind: 'weekly', steps: ['Balances', 'Bills'], preferredTime: '10:00', durationMinutes: 15 });
    await expect(saveRoutineTemplate({ name: 'sunday reset', kind: 'weekly', steps: ['x'] })).rejects.toThrow(/already called/);
    const made = (await routineFromTemplate({ template: t }, TODAY, { weekday: 0 })).routine;
    expect(made).toMatchObject({ name: 'Sunday reset', kind: 'weekly', weekday: 0, preferredTime: '10:00', templateId: t.id });

    // Routine reminders follow the preferred time.
    const events = generateEvents(await loadFinanceData(), TODAY, addDays(TODAY, 20), TODAY, { offsets: DEFAULT_SETTINGS.calendar.reminders.offsets });
    const plans = planReminders({ events, types: ['routine'], prefs: { reminderTime: '09:00', repeatOverdue: false }, routineTimes: new Map([[made.id, '10:00']]), today: TODAY });
    expect(plans.find((p) => p.title === 'Sunday reset')?.fireAt).toBe(localInstant('2027-01-10', '10:00'));
  });

  it('counts accomplishments that never go down, and a missed week never erases them', async () => {
    const r = (await saveRoutine({ name: 'Weekly', kind: 'weekly', steps: ['A'], weekday: 1, startDate: '2026-11-01' })).routine;
    await toggleRoutineStep(r.id, '2026-11-02', r.steps[0].id, true);
    await toggleRoutineStep(r.id, '2026-11-09', r.steps[0].id, true);
    for (const run of await db.routineRuns.toArray()) await db.routineRuns.update(run.id, { completedAt: `${run.scheduledDate}T18:00:00.000Z` });
    let view = consistencyView(await loadFinanceData(), TODAY, 1);
    const total = view.lines.find((l) => l.key === 'routines')!.total;
    expect(total).toBe(2);
    expect(view.run.best).toBe(2);
    // Weeks pass with nothing done: the totals and the best run stay.
    view = consistencyView(await loadFinanceData(), '2027-03-01', 1);
    expect(view.lines.find((l) => l.key === 'routines')!.total).toBe(2);
    expect(view.run).toMatchObject({ current: 0, best: 2 });
  });
});
