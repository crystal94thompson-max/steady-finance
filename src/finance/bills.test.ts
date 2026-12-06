// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { repo } from '../db/repository';
import { DEFAULT_SETTINGS } from '../db/settings';
import type { Bill } from '../db/types';
import { adjustForWeekend, nthOccurrence, occurrencesBetween, occurrencesInRange, scheduleLabel } from '../lib/recurrence';
import { resetDb } from '../test/resetDb';
import { DuplicateError, undoAction } from './actions';
import { billFunding, fundingSummary, paycheckPlans, splitEvenly } from './billFunding';
import { billReminderSummary } from './billReminders';
import { annualRecurringCosts, billChanges, monthBillReport, variableBillStats } from './billReports';
import {
  carryOverUnpaid, ensureBillOccurrences, findMatchingTransactions, moveOccurrence, recordBillPayment, reverseBillPayment, setBillStatus, setOccurrenceAmount, skipOccurrence, snoozeReminder, dismissReminder,
} from './bills';
import { expectedDates, occurrenceStatus } from './billSchedule';
import { loadFinanceData } from './data';
import { currentBalance } from './ledger';
import { computeSafeToSpend } from './safeToSpend';
import { recurringItems } from './recurring';

const TODAY = '2026-12-01';

const billFields = (over: Partial<Bill> = {}) => ({
  name: 'Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: '2026-12-01', autopay: false, isEssential: true, ...over,
});

async function makeBill(over: Partial<Bill> = {}, createdAt = '2026-11-20T12:00:00.000Z'): Promise<Bill> {
  const bill = await repo('bills').create(billFields(over) as never);
  await db.bills.update(bill.id, { createdAt });
  return (await db.bills.get(bill.id))!;
}

async function checking(opening = 500_000) {
  return repo('accounts').create({ name: 'Checking', type: 'checking', openingBalanceCents: opening, openingDate: '2026-11-01', includeInNetWorth: true } as never);
}

const occs = async (billId: string) => (await db.billOccurrences.where('billId').equals(billId).toArray()).sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

describe('recurring schedules', () => {
  it('handles every frequency', () => {
    expect(nthOccurrence('2026-01-05', 'every4weeks', 2)).toBe('2026-03-02');
    expect(nthOccurrence('2026-01-05', 'biweekly', 1)).toBe('2026-01-19');
    expect(nthOccurrence('2026-01-05', 'weekly', 3)).toBe('2026-01-26');
    expect(nthOccurrence('2026-01-31', 'quarterly', 1)).toBe('2026-04-30');
    expect(occurrencesBetween('2026-01-01', 'semimonthly', '2026-01-01', '2026-02-28')).toEqual(['2026-01-01', '2026-01-16', '2026-02-01', '2026-02-16']);
    expect(nthOccurrence('2026-01-10', { frequency: 'custom', customEvery: 10, customUnit: 'days' }, 2)).toBe('2026-01-30');
    expect(nthOccurrence('2026-01-10', { frequency: 'custom', customEvery: 6, customUnit: 'weeks' }, 1)).toBe('2026-02-21');
    expect(nthOccurrence('2026-01-31', { frequency: 'custom', customEvery: 2, customUnit: 'months' }, 2)).toBe('2026-05-31');
    expect(scheduleLabel({ frequency: 'custom', customEvery: 6, customUnit: 'weeks' })).toBe('Every 6 weeks');
    expect(scheduleLabel({ frequency: 'custom', customEvery: 1, customUnit: 'months' })).toBe('Every month');
  });

  it('keeps the anchor day through shorter months and leap years', () => {
    expect(occurrencesBetween('2027-01-31', 'monthly', '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(occurrencesBetween('2028-01-31', 'monthly', '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
    expect(occurrencesBetween('2028-02-29', 'yearly', '2028-01-01', '2032-12-31')).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });

  it('moves weekend dates the chosen way', () => {
    expect(adjustForWeekend('2026-12-05', 'before')).toBe('2026-12-04'); // Saturday → Friday
    expect(adjustForWeekend('2026-12-06', 'before')).toBe('2026-12-04'); // Sunday → Friday
    expect(adjustForWeekend('2026-12-05', 'after')).toBe('2026-12-07'); // Saturday → Monday
    expect(adjustForWeekend('2026-12-06', 'after')).toBe('2026-12-07');
    expect(adjustForWeekend('2026-12-07', 'after')).toBe('2026-12-07');
    expect(adjustForWeekend('2026-12-05', 'none')).toBe('2026-12-05');
  });

  it('finds dates before the anchor for paydays', () => {
    expect(occurrencesInRange('2026-12-11', 'biweekly', '2026-11-01', '2026-12-31')).toEqual(['2026-11-13', '2026-11-27', '2026-12-11', '2026-12-25']);
  });

  it('expected dates respect the end date and do not invent old history', () => {
    const bill = { ...billFields({ dueDate: '2025-01-15', endDate: '2027-01-31' }), createdAt: '2026-12-01T00:00:00Z' } as unknown as Bill;
    const dates = expectedDates(bill, '2027-06-30').map((d) => d.scheduledDate);
    expect(dates[0]).toBe('2025-01-15'); // the first due date itself
    expect(dates.slice(1)).toEqual(['2026-11-15', '2026-12-15', '2027-01-15']);
  });

  it('autopay is never the same as paid', () => {
    const occ = { id: 'o', billId: 'b', scheduledDate: '2026-12-10', dueDate: '2026-12-10', amountDueCents: 1000 } as never;
    expect(occurrenceStatus(occ, { autopay: true }, 0, TODAY)).toBe('scheduled');
    expect(occurrenceStatus(occ, { autopay: true }, 0, '2026-12-11')).toBe('overdue');
    expect(occurrenceStatus(occ, { autopay: true }, 400, TODAY)).toBe('partial');
    expect(occurrenceStatus(occ, { autopay: false }, 1000, TODAY)).toBe('paid');
    expect(occurrenceStatus(occ, { autopay: false }, 0, '2026-12-10')).toBe('due-today');
    expect(occurrenceStatus({ ...(occ as object), skipped: true } as never, { autopay: false }, 0, '2026-12-20')).toBe('skipped');
  });
});

describe('bill occurrences (database)', () => {
  beforeEach(resetDb);

  it('creates upcoming due dates once, however often it runs', async () => {
    const bill = await makeBill();
    await ensureBillOccurrences(TODAY);
    await ensureBillOccurrences(TODAY);
    await ensureBillOccurrences(TODAY);
    expect((await occs(bill.id)).map((o) => o.scheduledDate)).toEqual(['2026-12-01', '2027-01-01', '2027-02-01']);
    // A later day adds only the new date.
    const r = await ensureBillOccurrences('2026-12-20');
    expect(r.added).toBe(0);
    await ensureBillOccurrences('2027-01-05');
    expect((await occs(bill.id)).map((o) => o.scheduledDate)).toEqual(['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01']);
    // The unique index refuses a second copy of the same date.
    const [first] = await occs(bill.id);
    await expect(db.billOccurrences.add({ ...first, id: 'copy' })).rejects.toBeTruthy();
  });

  it('applies the weekend rule to the due date but keeps the scheduled date', async () => {
    const bill = await makeBill({ dueDate: '2026-12-05', weekendRule: 'after' }); // a Saturday
    await ensureBillOccurrences(TODAY);
    const [o] = await occs(bill.id);
    expect(o).toMatchObject({ scheduledDate: '2026-12-05', dueDate: '2026-12-07' });
  });

  it('follows a change of due date without touching paid ones', async () => {
    const acct = await checking();
    const bill = await makeBill({ dueDate: '2026-11-15' });
    await ensureBillOccurrences(TODAY);
    await recordBillPayment({ billId: bill.id, dueDate: '2026-11-15', paidDate: '2026-11-15', amountCents: 120_000, accountId: acct.id }, TODAY);
    await repo('bills').update(bill.id, { dueDate: '2026-12-20' } as never);
    await ensureBillOccurrences(TODAY);
    const dates = (await occs(bill.id)).map((o) => o.dueDate);
    expect(dates).toContain('2026-11-15'); // paid: kept
    expect(dates).not.toContain('2026-12-15'); // old schedule: removed
    expect(dates).toContain('2026-12-20');
    expect(dates).toContain('2027-01-20');
  });

  it('pausing drops future unpaid dates and resuming brings them back', async () => {
    const bill = await makeBill({ dueDate: '2026-12-15' });
    await ensureBillOccurrences(TODAY);
    expect((await occs(bill.id)).length).toBe(2);
    await setBillStatus(bill.id, 'paused', TODAY);
    expect((await occs(bill.id)).length).toBe(0);
    await setBillStatus(bill.id, 'active', TODAY);
    expect((await occs(bill.id)).length).toBe(2);
  });

  it('a new amount applies to future dates only', async () => {
    const bill = await makeBill({ dueDate: '2026-11-25' });
    await ensureBillOccurrences(TODAY);
    await repo('bills').update(bill.id, { amountCents: 125_000 } as never);
    await ensureBillOccurrences(TODAY);
    const list = await occs(bill.id);
    expect(list.find((o) => o.dueDate === '2026-11-25')!.amountDueCents).toBe(120_000);
    expect(list.find((o) => o.dueDate === '2026-12-25')!.amountDueCents).toBe(125_000);
  });
});

describe('bill payments (database)', () => {
  beforeEach(resetDb);

  it('records partial payments, updates the balance, and refuses paying twice', async () => {
    const acct = await checking(500_000);
    const bill = await makeBill();
    await ensureBillOccurrences(TODAY);
    await recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 60_000, accountId: acct.id }, TODAY);
    let data = await loadFinanceData();
    let item = recurringItems(data, '2026-12-01', '2026-12-31', TODAY, { sources: ['bill'] })[0];
    expect(item).toMatchObject({ status: 'partial', paidCents: 60_000, remainingCents: 60_000 });
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(440_000);

    await recordBillPayment({ billId: bill.id, paidDate: '2026-12-03', amountCents: 60_000, accountId: acct.id }, TODAY);
    data = await loadFinanceData();
    item = recurringItems(data, '2026-12-01', '2026-12-31', TODAY, { sources: ['bill'] })[0];
    expect(item.status).toBe('paid');
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(380_000);

    await expect(recordBillPayment({ billId: bill.id, dueDate: '2026-12-01', paidDate: '2026-12-04', amountCents: 1_000, accountId: acct.id }, TODAY)).rejects.toBeInstanceOf(DuplicateError);
    expect(await db.transactions.count()).toBe(2);
    // The next payment without a date goes to the next unpaid due date.
    await recordBillPayment({ billId: bill.id, paidDate: '2026-12-28', amountCents: 120_000, accountId: acct.id }, TODAY);
    expect((await db.billPayments.toArray()).filter((p) => p.dueDate === '2027-01-01')).toHaveLength(1);
  });

  it('asks before recording the same partial payment twice', async () => {
    const acct = await checking();
    const bill = await makeBill();
    await recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 10_000, accountId: acct.id }, TODAY);
    const again = recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 10_000, accountId: acct.id }, TODAY);
    await expect(again).rejects.toMatchObject({ canOverride: true });
    await recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 10_000, accountId: acct.id, allowDuplicate: true }, TODAY);
    expect(await db.billPayments.count()).toBe(2);
  });

  it('does not take more than is due on a fixed bill, but a variable bill can come in higher', async () => {
    const acct = await checking();
    const fixed = await makeBill();
    await expect(recordBillPayment({ billId: fixed.id, paidDate: TODAY, amountCents: 130_000, accountId: acct.id }, TODAY)).rejects.toThrow(/more than/);
    await recordBillPayment({ billId: fixed.id, paidDate: TODAY, amountCents: 130_000, actualAmountCents: 130_000, accountId: acct.id }, TODAY);
    const power = await makeBill({ name: 'Power', amountCents: 9_000, isVariableAmount: true, dueDate: '2026-12-10' });
    await recordBillPayment({ billId: power.id, paidDate: '2026-12-09', amountCents: 11_250, accountId: acct.id }, TODAY);
    const [o] = await occs(power.id);
    expect(o).toMatchObject({ amountDueCents: 11_250, amountIsActual: true });
  });

  it('links an entry that is already recorded instead of adding another', async () => {
    const acct = await checking(500_000);
    const bill = await makeBill({ name: 'Phone', amountCents: 6_000, dueDate: '2026-12-10' });
    const tx = await repo('transactions').create({ date: '2026-12-09', description: 'PHONE CO', amountCents: 6_000, kind: 'expense', status: 'cleared', accountId: acct.id } as never);
    const matches = await findMatchingTransactions({ amountCents: 6_000, date: '2026-12-10', accountId: acct.id });
    expect(matches.map((t) => t.id)).toEqual([tx.id]);
    const undo = await recordBillPayment({ billId: bill.id, paidDate: '2026-12-09', amountCents: 6_000, linkTransactionId: tx.id }, TODAY);
    expect(await db.transactions.count()).toBe(1);
    expect(await db.transactions.get(tx.id)).toMatchObject({ linkedTable: 'bills', linkedId: bill.id });
    expect(await findMatchingTransactions({ amountCents: 6_000, date: '2026-12-10', accountId: acct.id })).toEqual([]);
    const data = await loadFinanceData();
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(494_000); // counted once
    // The same entry cannot be used for a second payment.
    const other = await makeBill({ name: 'Other', amountCents: 6_000, dueDate: '2026-12-10' });
    await expect(recordBillPayment({ billId: other.id, paidDate: '2026-12-09', amountCents: 6_000, linkTransactionId: tx.id }, TODAY)).rejects.toBeInstanceOf(DuplicateError);
    await undoAction(undo);
    expect((await db.transactions.get(tx.id))!.linkedId).toBeFalsy();
    expect(await db.billPayments.count()).toBe(0);
  });

  it('reverses a payment: removes the entry it created and puts the balance back', async () => {
    const acct = await checking(500_000);
    const bill = await makeBill();
    await recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 120_000, accountId: acct.id }, TODAY);
    const [payment] = await db.billPayments.toArray();
    const undo = await reverseBillPayment(payment.id);
    let data = await loadFinanceData();
    expect(data.transactions).toHaveLength(0);
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(500_000);
    expect(recurringItems(data, TODAY, TODAY, TODAY, { sources: ['bill'] })[0].status).toBe('due-today');
    await undoAction(undo); // undo the reversal
    data = await loadFinanceData();
    expect(data.billPayments).toHaveLength(1);
    expect(currentBalance(data.accounts[0], data.transactions)).toBe(380_000);
  });

  it('reversing a linked payment keeps the original entry', async () => {
    const acct = await checking();
    const bill = await makeBill({ amountCents: 5_000 });
    const tx = await repo('transactions').create({ date: TODAY, description: 'x', amountCents: 5_000, kind: 'expense', status: 'cleared', accountId: acct.id } as never);
    await recordBillPayment({ billId: bill.id, paidDate: TODAY, amountCents: 5_000, linkTransactionId: tx.id }, TODAY);
    const [payment] = await db.billPayments.toArray();
    await reverseBillPayment(payment.id);
    expect(await db.transactions.get(tx.id)).toMatchObject({ linkedId: null, archived: 0 });
  });

  it('a bill that is the same payment as a debt lowers the debt once and is not counted twice', async () => {
    const acct = await checking();
    const debt = await repo('debts').create({ name: 'Car loan', type: 'auto', balanceCents: 900_000, minimumPaymentCents: 30_000, aprBps: 500, nextDueDate: '2026-12-15' } as never);
    const bill = await makeBill({ name: 'Car payment', amountCents: 30_000, dueDate: '2026-12-15', coversTable: 'debts', coversId: debt.id });
    let data = await loadFinanceData();
    const items = recurringItems(data, TODAY, '2026-12-31', TODAY);
    expect(items.map((i) => i.title)).toEqual(['Car payment']);
    await recordBillPayment({ billId: bill.id, paidDate: '2026-12-14', amountCents: 30_000, accountId: acct.id }, TODAY);
    expect(await db.debts.get(debt.id)).toMatchObject({ balanceCents: 870_000, nextDueDate: '2027-01-15' });
    expect(await db.debtPayments.count()).toBe(1);
    const [payment] = await db.billPayments.toArray();
    await reverseBillPayment(payment.id);
    expect(await db.debts.get(debt.id)).toMatchObject({ balanceCents: 900_000, nextDueDate: '2026-12-15' });
    expect(await db.debtPayments.count()).toBe(0);
    data = await loadFinanceData();
    expect(annualRecurringCosts(data).lines.map((l) => l.name)).toEqual(['Car payment']);
  });

  it('skip, move and set the amount for one due date only', async () => {
    const bill = await makeBill({ amountCents: 8_000, isVariableAmount: true });
    await ensureBillOccurrences(TODAY);
    const [dec, jan] = await occs(bill.id);
    await skipOccurrence(dec.id);
    await moveOccurrence(jan.id, '2027-01-04');
    await setOccurrenceAmount(jan.id, 9_500);
    await ensureBillOccurrences(TODAY); // a resync keeps the changes
    const [dec2, jan2] = await occs(bill.id);
    expect(dec2.skipped).toBe(true);
    expect(jan2).toMatchObject({ dueDate: '2027-01-04', scheduledDate: '2027-01-01', amountDueCents: 9_500 });
    expect((await db.bills.get(bill.id))!.dueDate).toBe('2026-12-01');
  });
});

describe('monthly checklist', () => {
  beforeEach(resetDb);

  it('starts a checklist each month, keeps old ones and rolls unpaid items forward without copies', async () => {
    const acct = await checking();
    const rent = await makeBill();
    const phone = await makeBill({ name: 'Phone', amountCents: 6_000, dueDate: '2026-12-20' });
    await ensureBillOccurrences(TODAY);
    const dec = await db.billChecklists.where('month').equals('2026-12').first();
    expect(dec!.occurrenceIds).toHaveLength(2);
    await recordBillPayment({ billId: rent.id, paidDate: TODAY, amountCents: 120_000, accountId: acct.id }, TODAY);
    const before = await db.billOccurrences.count();
    const { count } = await carryOverUnpaid('2026-12', '2027-01', '2026-12-31');
    expect(count).toBe(1);
    expect(await db.billOccurrences.count()).toBe(before); // moved, not copied
    await ensureBillOccurrences('2027-01-02');
    const jan = await db.billChecklists.where('month').equals('2027-01').first();
    const phoneDec = (await occs(phone.id))[0];
    expect(jan!.occurrenceIds).toContain(phoneDec.id);
    expect((await db.billChecklists.where('month').equals('2026-12').first())!.occurrenceIds).toHaveLength(2); // December is kept
    const data = await loadFinanceData();
    // Committed amounts are still counted once, in the month each was due.
    expect(monthBillReport(data, '2026-12', '2027-01-02')).toMatchObject({ committedCents: 126_000, paidCents: 120_000, remainingCents: 6_000 });
    expect(monthBillReport(data, '2027-01', '2027-01-02').committedCents).toBe(126_000);
  });
});

describe('paycheck allocation, reminders and reports', () => {
  beforeEach(resetDb);

  async function setup() {
    const acct = await checking(300_000);
    const job = await repo('incomeSources').create({ name: 'Job', amountCents: 200_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: '2026-12-11', accountId: acct.id } as never);
    return { acct, job };
  }

  it('splits rent across two paychecks and shows what is reserved and still needed', async () => {
    const { job } = await setup();
    await makeBill({ dueDate: '2027-01-01', incomeSourceId: job.id, paycheckSplit: '2' as never });
    await ensureBillOccurrences('2026-12-12');
    const data = await loadFinanceData();
    const [f] = billFunding(data, '2026-12-12');
    expect(f.shares).toMatchObject([{ paydayDate: '2026-12-11', amountCents: 60_000, arrived: true }, { paydayDate: '2026-12-25', amountCents: 60_000, arrived: false }]);
    expect(f).toMatchObject({ reservedCents: 60_000, stillToReserveCents: 60_000, fullyFunded: false });
    expect(fundingSummary([f])).toMatchObject({ reservedCents: 60_000, total: 1, fullyFunded: 0 });
    const plans = paycheckPlans(data, '2026-12-12');
    expect(plans[0]).toMatchObject({ date: '2026-12-25', setAsideCents: 60_000, leftCents: 140_000 });
    expect(splitEvenly(1001, 2)).toEqual([500, 501]);
  });

  it('reserved money is not counted as free to spend', async () => {
    const { job } = await setup();
    await makeBill({ dueDate: '2027-01-01', incomeSourceId: job.id, paycheckSplit: '2' as never });
    const data = await loadFinanceData();
    const result = computeSafeToSpend(data, '2026-12-12');
    expect(result.until).toBe('2026-12-24');
    const reserved = result.lines.find((l) => l.key === 'reserved')!;
    expect(reserved.amount).toBe(-60_000);
    expect(result.lines.find((l) => l.key === 'bills')!.amount).toBe(0);
    expect(result.amount).toBe(240_000);
  });

  it('dashboard totals use what is left after a part payment, counted once', async () => {
    const acct = await checking(300_000);
    const rent = await makeBill({ dueDate: '2026-12-05', accountId: acct.id });
    await ensureBillOccurrences(TODAY);
    await recordBillPayment({ billId: rent.id, paidDate: TODAY, amountCents: 50_000, accountId: acct.id }, TODAY);
    const data = await loadFinanceData();
    const s = computeSafeToSpend(data, TODAY);
    // 300,000 − 50,000 paid = 250,000 cash; 70,000 still owed on rent.
    expect(s.lines.find((l) => l.key === 'cash')!.amount).toBe(250_000);
    expect(s.lines.find((l) => l.key === 'bills')!.items).toEqual([{ label: 'Rent (rest of it)', amount: -70_000, date: '2026-12-05' }]);
    const { computeOverview } = await import('./overview');
    expect(computeOverview(data, '2026-12').bills).toMatchObject({ paid: 50_000, remaining: 70_000, total: 120_000, count: 1 });
    const { buildObligations } = await import('./obligations');
    expect(buildObligations(data, TODAY).find((o) => o.kind === 'bill')).toMatchObject({ amountCents: 70_000, partial: true });
  });

  it('gives one reminder summary and respects snooze, dismiss and turning reminders off', async () => {
    await setup();
    const rent = await makeBill({ dueDate: '2026-12-03' });
    await makeBill({ name: 'Phone', amountCents: 6_000, dueDate: '2026-12-02', autopay: true });
    const quiet = await makeBill({ name: 'Gym', amountCents: 3_000, dueDate: '2026-12-02', remindersEnabled: false });
    await makeBill({ name: 'Water', amountCents: 4_000, dueDate: '2026-12-09', reminderDaysBefore: 10 });
    await ensureBillOccurrences(TODAY);
    let summary = billReminderSummary(await loadFinanceData(), DEFAULT_SETTINGS, TODAY);
    expect(summary.items.map((i) => i.title)).toEqual(['Phone', 'Rent', 'Water']);
    expect(summary.text).toBe('3 bills coming up, 1 on autopay to confirm.');
    expect(summary.items.some((i) => i.sourceId === quiet.id)).toBe(false);
    const [rentOcc] = await occs(rent.id);
    await snoozeReminder(rentOcc.id, '2026-12-03');
    const water = summary.items.find((i) => i.title === 'Water')!;
    await dismissReminder(water.occurrence!.id);
    summary = billReminderSummary(await loadFinanceData(), DEFAULT_SETTINGS, TODAY);
    expect(summary.items.map((i) => i.title)).toEqual(['Phone']);
  });

  it('reports variable averages, increases and the yearly cost without double counting', async () => {
    const acct = await checking(900_000);
    const power = await makeBill({ name: 'Power', amountCents: 9_000, isVariableAmount: true, dueDate: '2026-10-10' }, '2026-10-01T00:00:00Z');
    await ensureBillOccurrences('2026-10-01');
    await recordBillPayment({ billId: power.id, dueDate: '2026-10-10', paidDate: '2026-10-10', amountCents: 8_000, actualAmountCents: 8_000, accountId: acct.id }, '2026-10-10');
    await recordBillPayment({ billId: power.id, dueDate: '2026-11-10', paidDate: '2026-11-10', amountCents: 10_000, accountId: acct.id }, '2026-11-10');
    const sub = await repo('subscriptions').create({ name: 'Music', amountCents: 1_000, frequency: 'monthly', nextRenewalDate: '2026-12-09', status: 'active' } as never);
    await makeBill({ name: 'Music (bill)', amountCents: 1_000, dueDate: '2026-12-09', coversTable: 'subscriptions', coversId: sub.id });
    const data = await loadFinanceData();
    const [stats] = variableBillStats(data);
    expect(stats).toMatchObject({ samples: 2, averageCents: 9_000, lowestCents: 8_000, highestCents: 10_000 });
    expect(billChanges(data)[0]).toMatchObject({ name: 'Power', changeCents: 2_000, changeBps: 2_500 });
    const annual = annualRecurringCosts(data);
    expect(annual.lines.map((l) => l.name).sort()).toEqual(['Music (bill)', 'Power']);
    expect(annual.yearlyCents).toBe(9_000 * 12 + 1_000 * 12);
    // Calendar list: the covered subscription appears once (as the bill).
    expect(recurringItems(data, '2026-12-01', '2026-12-31', TODAY).filter((i) => i.title.startsWith('Music'))).toHaveLength(1);
  });
});
