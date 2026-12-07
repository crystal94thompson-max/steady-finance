// @vitest-environment node
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, DB_NAME, SCHEMA_VERSION, SteadyDatabase } from '../db/database';
import { repo } from '../db/repository';
import { DEFAULT_SETTINGS } from '../db/settings';
import type { Account, Bill, IncomeSource } from '../db/types';
import { addDays } from '../lib/dates';
import { buildIcs, escapeIcsText, foldIcsLine } from '../lib/ics';
import { resetDb } from '../test/resetDb';
import { DuplicateError, undoAction } from './actions';
import { ensureBillOccurrences, recordBillPayment } from './bills';
import { dayAgenda, filterEvents, generateEvents, nextFocusEvent, type FinancialEvent } from './calendar';
import {
  addRoutineTemplate, archiveCustomEvent, completeEvent, dismissEventReminder, postponeTask, rescheduleRoutineRun, saveCustomEvent, saveRoutine,
  setEventNote, setEventReminders, setRoutineStatus, skipRoutineRun, snoozeEvent, toggleRoutineStep,
} from './calendarActions';
import { projectCashFlow, shortfallSummary } from './calendarForecast';
import { paydayBreakdown } from './calendarPayday';
import { dueReminders, isQuietTime, reminderDigest } from './calendarReminders';
import { scheduleDates } from './calendarRoutines';
import { exportIcs } from './calendarSync';
import { calendarNotification, calendarPriorityTasks } from './calendarPriorities';
import { loadFinanceData } from './data';
import { paycheckViews } from './income';
import { saveAllocations } from './paycheckActions';
import { saveGoal } from './savingsActions';

const TODAY = '2027-01-04'; // a Monday
const OFFSETS = DEFAULT_SETTINGS.calendar.reminders.offsets;

async function checking(opening = 100_000, name = 'Checking'): Promise<Account> {
  return repo('accounts').create({ name, type: 'checking', openingBalanceCents: opening, openingDate: '2026-12-01', includeInNetWorth: true } as never);
}
async function bill(over: Partial<Bill> = {}): Promise<Bill> {
  const b = await repo('bills').create({ name: 'Rent', amountCents: 80_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2027-01-10', autopay: false, isEssential: true, ...over } as never);
  await db.bills.update(b.id, { createdAt: '2026-12-20T12:00:00.000Z' });
  return (await db.bills.get(b.id))!;
}
async function job(over: Partial<IncomeSource> = {}): Promise<IncomeSource> {
  return repo('incomeSources').create({ name: 'Job', amountCents: 150_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2027-01-08', incomeType: 'employment', ...over } as never);
}
const events = async (from = TODAY, to = addDays(TODAY, 40), today = TODAY) => generateEvents(await loadFinanceData(), from, to, today, { offsets: OFFSETS });
const byType = (list: FinancialEvent[], type: FinancialEvent['type']) => list.filter((e) => e.type === type);

beforeEach(resetDb);

describe('events come from the records', () => {
  it('shows paydays, bills, subscriptions, debts, installments, savings and deadlines, each once', async () => {
    const acct = await checking();
    const src = await job({ accountId: acct.id });
    const rent = await bill({ accountId: acct.id });
    const sub = await repo('subscriptions').create({ name: 'Music', amountCents: 1_099, frequency: 'monthly', nextRenewalDate: '2027-01-15', status: 'active', accountId: acct.id } as never);
    // A bill that is "the same payment as" a subscription: only the bill shows.
    const covered = await repo('subscriptions').create({ name: 'Phone plan', amountCents: 5_000, frequency: 'monthly', nextRenewalDate: '2027-01-20', status: 'active' } as never);
    await bill({ name: 'Phone', amountCents: 5_000, dueDate: '2027-01-20', coversTable: 'subscriptions', coversId: covered.id });
    await repo('subscriptions').create({ name: 'Video', amountCents: 999, frequency: 'monthly', nextRenewalDate: '2027-01-12', status: 'trial', trialEndsOn: '2027-01-12', cancelDeadline: '2027-01-11' } as never);
    await repo('debts').create({ name: 'Card', debtType: 'credit_card', balanceCents: 50_000, startingBalanceCents: 60_000, minimumPaymentCents: 2_500, aprBps: 2400, nextDueDate: '2027-01-18', promoEndDate: '2027-02-01', promoAprBps: 0 } as never);
    await saveGoal({ name: 'Trip', goalType: 'vacation', targetCents: 100_000, savedCents: 0, contributionCents: 5_000, contributionFrequency: 'per_paycheck', incomeSourceId: src.id });
    await saveGoal({ name: 'Insurance', goalType: 'annual_bills', sinkingFund: true, targetCents: 60_000, targetDate: '2027-02-01' });
    const list = await events();
    expect(byType(list, 'payday').map((e) => e.date)).toEqual(['2027-01-08', '2027-01-22', '2027-02-05']);
    expect(byType(list, 'payday')[0]).toMatchObject({ paymentStatus: 'expected', projected: true, actualCents: null, expectedCents: 150_000, direction: 'in' });
    expect(byType(list, 'bill').map((e) => e.title)).toEqual(['Rent', 'Phone', 'Rent']);
    expect(byType(list, 'subscription').map((e) => e.title)).toContain('Music');
    expect(byType(list, 'subscription').some((e) => e.title.startsWith('Phone'))).toBe(false);
    expect(byType(list, 'trial')).toHaveLength(1);
    expect(byType(list, 'cancel_deadline')).toHaveLength(1);
    expect(byType(list, 'debt').filter((e) => !e.estimate)[0]).toMatchObject({ date: '2027-01-18', expectedCents: 2_500 });
    expect(byType(list, 'promo')[0].date).toBe('2027-02-01');
    expect(byType(list, 'savings').map((e) => e.date)).toEqual(['2027-01-08', '2027-01-22', '2027-02-05']);
    expect(byType(list, 'sinking')[0].title).toBe('Planned expense: Insurance');
    expect(new Set(list.map((e) => e.key)).size).toBe(list.length);
    expect(list.find((e) => e.title === 'Rent')?.source).toMatchObject({ table: 'bills', id: rent.id, href: '/bills' });
    expect(list.find((e) => e.title === 'Music')?.source?.id).toBe(sub.id);
  });

  it('follows the records: a new due date moves the event, a payment marks it paid, and keys stay the same', async () => {
    const acct = await checking();
    const rent = await bill({ accountId: acct.id });
    let ev = (await events()).find((e) => e.type === 'bill')!;
    const key = ev.key;
    expect(ev).toMatchObject({ date: '2027-01-10', paymentStatus: 'upcoming', fundingStatus: 'not_funded' });
    await recordBillPayment({ billId: rent.id, dueDate: '2027-01-10', paidDate: '2027-01-04', amountCents: 30_000, accountId: acct.id }, TODAY);
    ev = (await events()).find((e) => e.key === key)!;
    expect(ev).toMatchObject({ paymentStatus: 'partial', actualCents: 30_000, completed: false });
    await recordBillPayment({ billId: rent.id, dueDate: '2027-01-10', paidDate: '2027-01-04', amountCents: 50_000, accountId: acct.id }, TODAY);
    ev = (await events()).find((e) => e.key === key)!;
    expect(ev).toMatchObject({ paymentStatus: 'paid', actualCents: 80_000, completed: true });
    // A different due day for the next months: the calendar follows the bill.
    await repo('bills').update(rent.id, { dueDate: '2027-02-15' } as never);
    await ensureBillOccurrences(TODAY);
    const feb = (await events(TODAY, '2027-03-31')).filter((e) => e.type === 'bill' && e.date >= '2027-02-01').map((e) => e.date);
    expect(feb).toEqual(['2027-02-15', '2027-03-15']);
  });

  it('keeps expected and received pay apart', async () => {
    const acct = await checking();
    const src = await job({ accountId: acct.id, nextPayDate: '2027-01-01' });
    const { receivePaycheck } = await import('./paycheckActions');
    const p = paycheckViews(await loadFinanceData(), '2027-01-01', '2027-01-01')[0];
    await receivePaycheck({ key: p.key, date: '2027-01-01', amountCents: 149_000, accountId: acct.id });
    const list = byType(await events('2026-12-28'), 'payday');
    expect(list[0]).toMatchObject({ key: `pay-${src.id}-2027-01-01`, paymentStatus: 'received', actualCents: 149_000, completed: true, projected: false });
    expect(list[1]).toMatchObject({ paymentStatus: 'expected', actualCents: null, projected: true });
  });

  it('filters by group, completed, overdue, account and category', async () => {
    const a = await checking(100_000, 'A');
    const b = await checking(100_000, 'B');
    await bill({ accountId: a.id });
    await bill({ name: 'Water', amountCents: 4_000, dueDate: '2026-12-28', accountId: b.id });
    await job();
    const list = await events('2026-12-20');
    const prefs = { ...DEFAULT_SETTINGS.calendar };
    expect(filterEvents(list, { ...prefs, hiddenGroups: ['income'] }).some((e) => e.type === 'payday')).toBe(false);
    expect(filterEvents(list, { ...prefs, hiddenAccounts: [b.id] }).some((e) => e.title === 'Water')).toBe(false);
    expect(filterEvents(list, { ...prefs, showOverdue: false }).some((e) => e.overdue)).toBe(false);
    expect(list.find((e) => e.title === 'Water')).toMatchObject({ overdue: true, paymentStatus: 'overdue' });
  });

  it('builds a daily agenda with income and payments kept apart', async () => {
    const acct = await checking();
    await job({ accountId: acct.id, nextPayDate: '2027-01-10' });
    const rent = await bill({ accountId: acct.id });
    await bill({ name: 'Gym', amountCents: 3_000, dueDate: '2027-01-02', accountId: acct.id });
    await recordBillPayment({ billId: rent.id, dueDate: '2027-01-10', paidDate: '2027-01-04', amountCents: 80_000, accountId: acct.id }, TODAY);
    await bill({ name: 'Internet', amountCents: 6_000, dueDate: '2027-01-10', accountId: acct.id });
    const day = dayAgenda(await events('2026-12-20'), '2027-01-10', TODAY);
    expect(day.expectedIncome.map((e) => e.title)).toEqual(['Job payday']);
    expect(day.receivedIncome).toHaveLength(0);
    expect(day.upcomingPayments.map((e) => e.title)).toEqual(['Internet']);
    expect(day.completedPayments.map((e) => e.title)).toEqual(['Rent']);
    expect(day.outstanding.map((e) => e.title)).toEqual(['Gym']);
    expect(day).toMatchObject({ expectedInCents: 150_000, dueOutCents: 6_000, paidOutCents: 80_000, netCents: 144_000 });
  });
});

describe('custom events, tasks and duplicates', () => {
  it('adds custom events, refuses ones that copy an obligation, and never moves a bill', async () => {
    await bill();
    const dup = saveCustomEvent({ title: 'Rent', date: '2027-01-10', direction: 'out', amountCents: 80_000 });
    await expect(dup).rejects.toBeInstanceOf(DuplicateError);
    await expect(saveCustomEvent({ title: 'Pay landlord', date: '2027-01-11', direction: 'out', amountCents: 80_000 })).rejects.toThrow(/count the same money twice/);
    const { event } = await saveCustomEvent({ title: 'Car registration', date: '2027-01-20', direction: 'out', amountCents: 9_000, inForecast: true });
    await expect(saveCustomEvent({ title: 'car registration', date: '2027-01-20' })).rejects.toThrow(/already on the calendar/);
    const list = await events();
    expect(list.find((e) => e.key === `cal-${event.id}-2027-01-20`)).toMatchObject({ type: 'custom', expectedCents: 9_000, direction: 'out', projected: true });
    const rentEvent = list.find((e) => e.type === 'bill')!;
    await expect(postponeTask(rentEvent, '2027-01-20')).rejects.toThrow(/not moved/);
    expect((await events()).find((e) => e.key === rentEvent.key)!.date).toBe('2027-01-10');
    await archiveCustomEvent(event.id);
    expect((await events()).some((e) => e.type === 'custom')).toBe(false);
  });

  it('moves an unfinished custom task without losing it, ticks it off, and keeps notes and reminders per event', async () => {
    const { event } = await saveCustomEvent({ title: 'Call the bank', date: '2027-01-05', isTask: true, frequency: 'weekly' });
    let ev = (await events()).find((e) => e.key === `cal-${event.id}-2027-01-05`)!;
    await postponeTask(ev, '2027-01-07');
    ev = (await events()).find((e) => e.key === `cal-${event.id}-2027-01-05`)!;
    expect(ev).toMatchObject({ date: '2027-01-07', originalDate: '2027-01-05', postponed: true });
    // The next week's occurrence is not affected.
    expect((await events()).find((e) => e.key === `cal-${event.id}-2027-01-12`)!.date).toBe('2027-01-12');
    await setEventNote(ev, 'Ask about the fee');
    await setEventReminders(ev, [3, 1]);
    const undo = await completeEvent(ev);
    ev = (await events()).find((e) => e.key === `cal-${event.id}-2027-01-05`)!;
    expect(ev).toMatchObject({ completed: true, calendarNote: 'Ask about the fee', reminderOffsets: [3, 1] });
    // Undo brings it back, still moved and with its note.
    await undoAction(undo);
    ev = (await events()).find((e) => e.key === `cal-${event.id}-2027-01-05`)!;
    expect(ev).toMatchObject({ completed: false, date: '2027-01-07', calendarNote: 'Ask about the fee' });
    expect(await db.calendarEventStates.count()).toBe(1);
  });

  it('shows tasks you added, and moving one changes only the task', async () => {
    const r = await repo('reminders').create({ title: 'Check statement', dueDate: '2027-01-03', frequency: 'once', isRequired: true, done: false } as never);
    let ev = (await events('2027-01-01')).find((e) => e.type === 'task')!;
    expect(ev).toMatchObject({ overdue: true, isTask: true });
    await postponeTask(ev, '2027-01-06');
    expect((await db.reminders.get(r.id))!.dueDate).toBe('2027-01-06');
    ev = (await events('2027-01-01')).find((e) => e.type === 'task')!;
    await completeEvent(ev);
    expect((await db.reminders.get(r.id))!.done).toBe(true);
  });
});

describe('routines', () => {
  it('schedules daily, weekly, monthly (month end, leap years) and payday routines', async () => {
    const data = await loadFinanceData();
    const r = (over: object) => ({ id: 'r', name: 'R', kind: 'monthly', steps: [], startDate: '2027-01-01', status: 'active', sortOrder: 0, ...over }) as never;
    expect(scheduleDates(r({ monthDay: 31 }), data, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(scheduleDates(r({ monthDay: 29, startDate: '2028-01-01' }), data, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
    expect(scheduleDates(r({ kind: 'weekly', weekday: 5 }), data, '2027-01-01', '2027-01-20')).toEqual(['2027-01-01', '2027-01-08', '2027-01-15']);
    expect(scheduleDates(r({ kind: 'daily' }), data, '2027-01-01', '2027-01-03')).toHaveLength(3);
    await job({ nextPayDate: '2027-01-08' });
    expect(scheduleDates(r({ kind: 'payday' }), await loadFinanceData(), '2027-01-01', '2027-01-31')).toEqual(['2027-01-08', '2027-01-22']);
  });

  it('keeps ticks when a run is moved, pauses and resumes without losing history, and can be skipped', async () => {
    const { routine } = await addRoutineTemplate('weekly', '2027-01-01', { weekday: 1 });
    expect(routine.steps.map((s) => s.label)).toEqual(['Review category spending', 'Reconcile account balances', 'Prepare for upcoming bills']);
    let ev = (await events()).find((e) => e.type === 'routine' && e.date === TODAY)!;
    await toggleRoutineStep(routine.id, TODAY, routine.steps[0].id, true);
    await rescheduleRoutineRun(routine.id, TODAY, '2027-01-06');
    ev = (await events()).find((e) => e.key === `routine-${routine.id}-${TODAY}`)!;
    expect(ev).toMatchObject({ date: '2027-01-06', originalDate: TODAY, completed: false });
    expect(ev.routine!.done).toEqual([routine.steps[0].id]);
    for (const s of routine.steps.slice(1)) await toggleRoutineStep(routine.id, TODAY, s.id, true);
    ev = (await events()).find((e) => e.key === `routine-${routine.id}-${TODAY}`)!;
    expect(ev).toMatchObject({ completed: true, paymentStatus: 'done' });
    // Paused until a date: no new runs until then; the finished one stays.
    await setRoutineStatus(routine.id, 'paused', '2027-01-25');
    let runs = (await events()).filter((e) => e.type === 'routine').map((e) => e.originalDate);
    expect(runs).toEqual([TODAY, '2027-01-25', '2027-02-01', '2027-02-08']);
    await setRoutineStatus(routine.id, 'disabled');
    runs = (await events()).filter((e) => e.type === 'routine').map((e) => e.originalDate);
    expect(runs).toEqual([TODAY]);
    await setRoutineStatus(routine.id, 'active');
    await skipRoutineRun(routine.id, '2027-01-11');
    expect((await events()).find((e) => e.key === `routine-${routine.id}-2027-01-11`)).toMatchObject({ paymentStatus: 'skipped', completed: true });
  });

  it('shows the latest missed run once, not every missed day', async () => {
    await saveRoutine({ name: 'Daily check', kind: 'daily', steps: ['Look'], startDate: '2026-12-01' });
    const list = (await events('2026-12-01', TODAY)).filter((e) => e.type === 'routine');
    expect(list.map((e) => e.originalDate)).toEqual([TODAY]);
    const weekly = await addRoutineTemplate('weekly', '2026-12-01', { weekday: 5 });
    const w = (await events('2026-12-01', TODAY)).filter((e) => e.source?.id === weekly.routine.id);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ originalDate: '2027-01-01', overdue: true });
  });

  it('keeps routine dates steady across a daylight-saving change', async () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const data = await loadFinanceData();
      const r = { id: 'r', name: 'R', kind: 'weekly', weekday: 1, steps: [], startDate: '2027-03-01', status: 'active', sortOrder: 0 } as never;
      expect(scheduleDates(r, data, '2027-03-01', '2027-03-22')).toEqual(['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22']);
      expect(addDays('2027-03-13', 1)).toBe('2027-03-14');
      expect(addDays('2027-11-06', 1)).toBe('2027-11-07');
    } finally {
      process.env.TZ = before;
    }
  });
});

describe('cash flow projection', () => {
  it('projects daily balances, finds shortfalls before they happen, and never counts expected pay as money you have', async () => {
    const acct = await checking(50_000);
    await job({ accountId: acct.id, nextPayDate: '2027-01-15', amountCents: 100_000 });
    await bill({ accountId: acct.id, dueDate: '2027-01-10', amountCents: 80_000 });
    await saveCustomEvent({ title: 'School trip', date: '2027-01-06', direction: 'out', amountCents: 5_000, accountId: acct.id, inForecast: true });
    const list = await events(addDays(TODAY, -60), addDays(TODAY, 30));
    const p = projectCashFlow(await loadFinanceData(), list, TODAY, '2027-01-20');
    expect(p.ready).toBe(true);
    expect(p.availableNowCents).toBe(50_000);
    expect(p.days.find((d) => d.date === '2027-01-06')!.balanceCents).toBe(45_000);
    expect(p.days.find((d) => d.date === '2027-01-10')!.accounts[acct.id]).toBe(-35_000);
    expect(p.firstShortfall).toMatchObject({ date: '2027-01-10', balanceCents: -35_000 });
    expect(p.days.find((d) => d.date === '2027-01-15')!.balanceCents).toBe(65_000);
    expect(shortfallSummary(p).map((s) => s.accountId)).toEqual([null, acct.id]);
    expect(p.assumptions.join(' ')).toMatch(/not money you have/);
    // Without the custom event counted.
    const q = projectCashFlow(await loadFinanceData(), list, TODAY, '2027-01-20', { includeCustom: false });
    expect(q.days.find((d) => d.date === '2027-01-10')!.balanceCents).toBe(-30_000);
  });

  it('says what is missing instead of guessing', async () => {
    expect(projectCashFlow(await loadFinanceData(), [], TODAY, '2027-01-20')).toMatchObject({ ready: false, reason: expect.stringMatching(/everyday account/) });
    await repo('accounts').create({ name: 'New', type: 'checking', openingBalanceCents: null, includeInNetWorth: true } as never);
    expect(projectCashFlow(await loadFinanceData(), [], TODAY, '2027-01-20')).toMatchObject({ ready: false, reason: expect.stringMatching(/balance/) });
  });
});

describe('paydays', () => {
  it('shows what a paycheck covers, what is held, the shortfall and what is not assigned', async () => {
    const acct = await checking();
    await job({ accountId: acct.id, nextPayDate: '2027-01-08', amountCents: 100_000 });
    await bill({ accountId: acct.id, dueDate: '2027-01-12', amountCents: 80_000 });
    await bill({ name: 'Power', accountId: acct.id, dueDate: '2027-01-14', amountCents: 9_000 });
    const data = await loadFinanceData();
    const p = paycheckViews(data, '2027-01-08', '2027-01-08')[0];
    const rent = generateEvents(data, TODAY, '2027-01-31', TODAY).find((e) => e.title === 'Rent')!;
    const rentBill = data.bills.find((b) => b.name === 'Rent')!;
    await saveAllocations(p.key, [{ group: 'bills', targetType: 'bill', targetId: rentBill.id, dueKey: `bill:${rentBill.id}:2027-01-12`, dueDate: '2027-01-12', label: 'Rent', amountCents: 50_000 }]);
    const fresh = await loadFinanceData();
    const view = paycheckViews(fresh, '2027-01-08', '2027-01-08')[0];
    const b = paydayBreakdown(fresh, view, TODAY);
    expect(b).toMatchObject({ amountCents: 100_000, received: false, plannedCents: 50_000, reservedCents: 0, unallocatedCents: 50_000, periodEnd: '2027-01-21' });
    expect(b.assigned.map((a) => a.label)).toEqual(['Rent']);
    expect(b.shortfalls.map((s) => [s.item.title, s.stillNeededCents])).toEqual([['Rent', 30_000], ['Power', 9_000]]);
    expect(b.unassigned.map((s) => s.item.title)).toEqual(['Power']);
    expect(rent.fundingStatus).toBe('not_funded');
    expect(generateEvents(fresh, TODAY, '2027-01-31', TODAY).find((e) => e.title === 'Rent')).toMatchObject({ fundingStatus: 'partly_funded', plannedCents: 50_000 });
  });
});

describe('reminders', () => {
  const ev = (over: Partial<FinancialEvent>): FinancialEvent => ({
    key: 'k', type: 'bill', title: 'Rent', date: TODAY, originalDate: TODAY, expectedCents: 1, actualCents: null, direction: 'out', accountId: null, categoryId: null,
    paymentStatus: 'upcoming', fundingStatus: null, reservedCents: 0, plannedCents: 0, source: null, notes: '', calendarNote: '', reminderOffsets: [1], remindersOff: false,
    snoozedUntil: null, dismissedAt: null, completed: false, overdue: false, estimate: false, projected: true, isTask: false, postponed: false, ...over,
  });
  it('fires on the chosen days before, shows overdue items, and respects snooze, dismiss and off', () => {
    const now = '2027-01-04T10:00:00.000Z';
    const list = [
      ev({ key: 'a', date: '2027-01-05', reminderOffsets: [7, 3, 1] }),
      ev({ key: 'b', date: '2027-01-08', reminderOffsets: [7, 3, 1] }),
      ev({ key: 'c', date: '2027-01-20', reminderOffsets: [7] }),
      ev({ key: 'd', date: '2027-01-02', overdue: true, paymentStatus: 'overdue' }),
      ev({ key: 'e', date: TODAY, reminderOffsets: [0], snoozedUntil: '2027-01-04T15:00:00.000Z' }),
      ev({ key: 'f', date: TODAY, reminderOffsets: [0], remindersOff: true }),
      ev({ key: 'g', date: TODAY, reminderOffsets: [0], dismissedAt: '2027-01-04T08:00:00.000Z' }),
      ev({ key: 'h', date: TODAY, reminderOffsets: [0], completed: true }),
    ];
    const due = dueReminders(list, { enabled: true }, TODAY, now);
    expect(due.map((r) => [r.event.key, r.offset, r.when])).toEqual([['d', 0, 'Overdue by 2 days'], ['a', 1, 'Tomorrow'], ['b', 7, 'In 4 days']]);
    expect(dueReminders(list, { enabled: true }, TODAY, '2027-01-04T16:00:00.000Z').some((r) => r.event.key === 'e')).toBe(true);
    expect(dueReminders(list, { enabled: false }, TODAY, now)).toEqual([]);
  });

  it('limits how many show a day, builds daily and weekly summaries, and handles quiet hours past midnight', () => {
    const due = dueReminders([ev({ key: 'a', date: TODAY, reminderOffsets: [0] }), ev({ key: 'b', date: '2027-01-05' }), ev({ key: 'c', date: '2027-01-02', overdue: true })], { enabled: true }, TODAY);
    const d = reminderDigest(due, { summary: 'daily', summaryWeekday: 1, maxPerDay: 2 }, TODAY);
    expect(d.shown).toHaveLength(2);
    expect(d.waiting).toHaveLength(1);
    expect(d.summary).toBe('Today: 1 overdue, 1 today, 1 coming up.');
    expect(reminderDigest(due, { summary: 'weekly', summaryWeekday: 1, maxPerDay: 5 }, TODAY).summary).toMatch(/^This week/);
    expect(reminderDigest(due, { summary: 'weekly', summaryWeekday: 3, maxPerDay: 5 }, TODAY).summary).toBeNull();
    expect(isQuietTime('22:30', '21:00', '08:00')).toBe(true);
    expect(isQuietTime('07:59', '21:00', '08:00')).toBe(true);
    expect(isQuietTime('12:00', '21:00', '08:00')).toBe(false);
    expect(isQuietTime('13:00', '12:00', '14:00')).toBe(true);
    expect(isQuietTime('13:00', '', '')).toBe(false);
  });

  it('stores snoozes and dismissals on the event, and uses a bill’s own reminder days', async () => {
    await bill({ reminderDaysBefore: 5 });
    let e = (await events()).find((x) => x.type === 'bill')!;
    expect(e.reminderOffsets).toEqual([5]);
    await snoozeEvent(e, '2027-01-05T09:00:00.000Z');
    await dismissEventReminder(e, '2027-01-05T10:00:00.000Z');
    e = (await events()).find((x) => x.type === 'bill')!;
    expect(e).toMatchObject({ snoozedUntil: '2027-01-05T09:00:00.000Z', dismissedAt: '2027-01-05T10:00:00.000Z', date: '2027-01-10' });
    expect(await db.calendarEventStates.count()).toBe(1);
  });
});

describe('calendar export (.ics)', () => {
  it('writes valid all-day events with stable ids, escaped text, folded lines and alarms, without amounts unless asked', async () => {
    await bill({ name: 'Rent; flat, 2B' });
    const list = (await events()).filter((e) => e.type === 'bill');
    const text = exportIcs(list, { includeAmounts: false, includeCompleted: true, includeAlarms: true, money: (c) => `$${(c / 100).toFixed(2)}` }, new Date('2027-01-04T12:00:00Z'));
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(text).toContain('DTSTART;VALUE=DATE:20270110\r\nDTEND;VALUE=DATE:20270111');
    expect(text).toContain('SUMMARY:Rent\\; flat\\, 2B\r\n');
    expect(text).toContain(`UID:${list[0].key}@steady.local`);
    expect(text).toContain('TRIGGER:-P1DT0H');
    expect(text).not.toContain('$800.00');
    expect(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect((text.match(/BEGIN:VEVENT/g) ?? []).length).toBe(list.length);
    const withAmounts = exportIcs(list, { includeAmounts: true, includeCompleted: true, includeAlarms: false, money: (c) => `$${(c / 100).toFixed(2)}` });
    expect(withAmounts).toContain('$800.00');
    expect(withAmounts).not.toContain('VALARM');
  });

  it('escapes and folds by the rules', () => {
    expect(escapeIcsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
    const long = `SUMMARY:${'é'.repeat(60)}`;
    const folded = foldIcsLine(long);
    expect(folded.split('\r\n ').join('')).toBe(long);
    expect(folded.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(buildIcs([], { calendarName: 'X' })).toContain('END:VCALENDAR\r\n');
  });
});

describe('focus, persistence and the upgrade', () => {
  it('picks one event at a time: overdue first, then the next', async () => {
    await bill({ name: 'Late', dueDate: '2027-01-02', amountCents: 1_000 });
    await bill({ name: 'Rent' });
    const list = await events('2026-12-20');
    expect(nextFocusEvent(list, TODAY)?.title).toBe('Late');
    expect(nextFocusEvent(list, TODAY, [nextFocusEvent(list, TODAY)!.key])?.title).toBe('Rent');
  });

  it('keeps custom events, routines, runs and event notes after the database is reopened', async () => {
    await saveCustomEvent({ title: 'Tax refund', date: '2027-03-01', direction: 'in', amountCents: 40_000 });
    const { routine } = await addRoutineTemplate('monthly', '2027-01-01', { monthDay: 31 });
    await toggleRoutineStep(routine.id, '2027-01-31', routine.steps[0].id, true);
    const e = (await events()).find((x) => x.type === 'routine')!;
    await setEventNote(e, 'Do it after payday');
    db.close();
    await db.open();
    const list = await events(TODAY, '2027-03-31');
    expect(list.find((x) => x.type === 'custom')?.title).toBe('Tax refund');
    expect(list.filter((x) => x.type === 'routine').map((x) => x.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(list.find((x) => x.key === e.key)).toMatchObject({ calendarNote: 'Do it after payday' });
    expect(list.find((x) => x.key === e.key)!.routine!.done).toEqual([routine.steps[0].id]);
  });

  it('upgrades version 9 to 10 without changing existing records', async () => {
    db.close();
    await Dexie.delete(DB_NAME);
    const v9 = new Dexie(DB_NAME);
    v9.version(9).stores({ reminders: 'id, dueDate, archived, isDemo', bills: 'id, dueDate, archived, isDemo', settings: 'key' });
    await v9.open();
    const base = { createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', archived: 0, archivedAt: null, isDemo: 0, notes: '' };
    await v9.table('reminders').add({ ...base, id: 'r1', title: 'Check card', dueDate: '2027-01-05', frequency: 'monthly', isRequired: true, done: false });
    v9.close();
    const upgraded = new SteadyDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(10);
    expect(await upgraded.reminders.get('r1')).toMatchObject({ title: 'Check card', dueDate: '2027-01-05' });
    expect(await upgraded.calendarEvents.count()).toBe(0);
    upgraded.close();
    await db.open();
  });
});

describe('calendar items on the Dashboard and device notifications', () => {
  it('adds due routines and custom tasks to Dashboard priorities without repeating module reminders', async () => {
    await addRoutineTemplate('daily', addDays(TODAY, -3));
    await saveCustomEvent({ title: 'Call the landlord', date: TODAY, isTask: true });
    await repo('reminders').create({ title: 'Check statement', dueDate: TODAY, frequency: 'once', isRequired: true, done: false } as never);
    const data = await loadFinanceData();
    const tasks = calendarPriorityTasks(data, DEFAULT_SETTINGS, TODAY);
    const titles = tasks.map((t) => t.title);
    expect(titles).toContain('Daily money check');
    expect(titles).toContain('Call the landlord');
    // Tasks from the reminders table already have their own Dashboard item.
    expect(titles).not.toContain('Check statement');
    expect(tasks.every((t) => t.href === '/calendar')).toBe(true);
    expect(calendarPriorityTasks(data, { ...DEFAULT_SETTINGS, calendar: { ...DEFAULT_SETTINGS.calendar, reminders: { ...DEFAULT_SETTINGS.calendar.reminders, enabled: false } } }, TODAY)).toEqual([]);
  });

  it('sends at most one notification a day, never in quiet hours, and only when turned on', async () => {
    await saveCustomEvent({ title: 'Renew passport', date: TODAY, isTask: true });
    const data = await loadFinanceData();
    const on = { ...DEFAULT_SETTINGS, reminders: { ...DEFAULT_SETTINGS.reminders, enabled: true, browserNotifications: true }, calendar: { ...DEFAULT_SETTINGS.calendar, reminders: { ...DEFAULT_SETTINGS.calendar.reminders, notify: true } } };
    const noon = new Date(2027, 0, 4, 12, 0);
    const night = new Date(2027, 0, 4, 22, 30);
    expect(calendarNotification(data, DEFAULT_SETTINGS, TODAY, noon)).toBeNull();
    expect(calendarNotification(data, on, TODAY, noon)).toContain('Renew passport');
    expect(calendarNotification(data, on, TODAY, night)).toBeNull();
    const already = { ...on, calendar: { ...on.calendar, reminders: { ...on.calendar.reminders, lastNotified: TODAY } } };
    expect(calendarNotification(data, already, TODAY, noon)).toBeNull();
  });
});
