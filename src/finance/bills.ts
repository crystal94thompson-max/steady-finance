import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import type { Bill, BillAttachment, BillChecklist, BillOccurrence, BillPayment, Debt, DebtPayment, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { addDays, addMonths, today as todayISO, type ISODate } from '../lib/dates';
import { createId, nowISO } from '../lib/ids';
import type { Cents } from '../lib/money';
import { DuplicateError, type UndoInfo } from './actions';
import {
  BILL_HORIZON_DAYS, checklistMonthOf, matchingTransactions, expectedDates, isBillActive, isUntouched, occurrenceStatus, OPEN_STATUSES, paidAmount, paymentsFor,
} from './billSchedule';

/**
 * Bill actions. A bill is a definition; each time it is due is an occurrence; each payment is a
 * BillPayment linked to an occurrence and (usually) a transaction, which updates the account.
 * Nothing here pays anyone: recording a payment only notes what you already paid.
 */

const BILL_TABLES = () => [db.bills, db.billOccurrences, db.billPayments, db.billChecklists, db.transactions, db.debts, db.debtPayments, db.activity];

async function put<T extends { id: string }>(table: string, record: T, changes: Partial<T>, previous: UndoInfo['previous']): Promise<T> {
  previous.push({ table, record: { ...record } });
  const updated = { ...record, ...changes, updatedAt: nowISO() };
  await db.table(table).put(updated);
  return updated;
}

async function add<T extends { id: string }>(table: string, input: object, created: UndoInfo['created'], isDemo: 0 | 1 = 0): Promise<T> {
  const record = buildRecord<T>(input, isDemo);
  await db.table(table).add(record);
  created.push({ table, id: record.id });
  return record;
}

function occurrenceRecord(bill: Bill, scheduledDate: ISODate, dueDate: ISODate): BillOccurrence {
  const now = nowISO();
  return {
    id: createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: bill.isDemo, notes: '',
    billId: bill.id, scheduledDate, dueDate, amountDueCents: bill.amountCents,
  };
}

// ---------------------------------------------------------------- generating due dates

export interface SyncResult { added: number; updated: number; removed: number }

/**
 * Bring one bill's occurrences in line with its schedule. Idempotent: the same scheduled date is
 * never created twice (also enforced by a unique index). Occurrences the person has acted on
 * (paid, skipped, rolled over or changed) are never changed or removed.
 */
async function syncBill(bill: Bill | undefined, existing: BillOccurrence[], payments: BillPayment[], today: ISODate): Promise<SyncResult> {
  const result: SyncResult = { added: 0, updated: 0, removed: 0 };
  const untouched = existing.filter((o) => isUntouched(o, payments));
  if (!bill || !isBillActive(bill)) {
    // Deleted, archived or paused: keep history, drop due dates nobody has acted on from today on.
    const drop = untouched.filter((o) => !bill || o.dueDate >= today);
    if (drop.length) await db.billOccurrences.bulkDelete(drop.map((o) => o.id));
    result.removed = drop.length;
    return result;
  }
  const expected = expectedDates(bill, addDays(today, BILL_HORIZON_DAYS));
  const byScheduled = new Map(expected.map((e) => [e.scheduledDate, e.dueDate]));
  const have = new Set(existing.map((o) => o.scheduledDate));
  for (const occ of untouched) {
    const due = byScheduled.get(occ.scheduledDate);
    if (due === undefined) {
      await db.billOccurrences.delete(occ.id);
      have.delete(occ.scheduledDate);
      result.removed += 1;
    } else if (occ.dueDate >= today && (occ.dueDate !== due || occ.amountDueCents !== bill.amountCents)) {
      // A future date picks up schedule and amount changes; past dates keep what they were.
      await db.billOccurrences.put({ ...occ, dueDate: due, amountDueCents: bill.amountCents, updatedAt: nowISO() });
      result.updated += 1;
    }
  }
  const missing = expected.filter((e) => !have.has(e.scheduledDate));
  if (missing.length) await db.billOccurrences.bulkAdd(missing.map((e) => occurrenceRecord(bill, e.scheduledDate, e.dueDate)));
  result.added = missing.length;
  return result;
}

/** Create upcoming due dates for every bill and keep this month's checklist up to date. Safe to run any time. */
export async function ensureBillOccurrences(today: ISODate = todayISO()): Promise<SyncResult> {
  return db.transaction('rw', db.bills, db.billOccurrences, db.billPayments, db.billChecklists, async () => {
    const [bills, occurrences, payments] = await Promise.all([db.bills.toArray(), db.billOccurrences.toArray(), db.billPayments.toArray()]);
    const total: SyncResult = { added: 0, updated: 0, removed: 0 };
    const billIds = new Set(bills.map((b) => b.id));
    const groups = new Map<string, BillOccurrence[]>();
    for (const o of occurrences) groups.set(o.billId, [...(groups.get(o.billId) ?? []), o]);
    for (const bill of bills) {
      const r = await syncBill(bill, groups.get(bill.id) ?? [], payments, today);
      total.added += r.added; total.updated += r.updated; total.removed += r.removed;
    }
    for (const [billId, list] of groups) {
      if (billIds.has(billId)) continue;
      const r = await syncBill(undefined, list, payments, today);
      total.removed += r.removed;
    }
    await ensureChecklistInTx(today.slice(0, 7));
    return total;
  });
}

async function ensureChecklistInTx(month: string): Promise<BillChecklist> {
  const occurrences = (await db.billOccurrences.toArray()).filter((o) => !o.archived && checklistMonthOf(o) === month);
  const existing = await db.billChecklists.where('month').equals(month).first();
  const ids = occurrences.map((o) => o.id);
  if (!existing) {
    const record = buildRecord<BillChecklist>({ month, occurrenceIds: ids });
    // Nothing due that month yet: no record is stored (an empty app stays empty).
    if (ids.length === 0) return record;
    await db.billChecklists.add(record);
    return record;
  }
  // Items are only ever added, so a month keeps what it held (rolled-over items included).
  const merged = [...new Set([...existing.occurrenceIds, ...ids])];
  if (merged.length !== existing.occurrenceIds.length) {
    const updated = { ...existing, occurrenceIds: merged, updatedAt: nowISO() };
    await db.billChecklists.put(updated);
    return updated;
  }
  return existing;
}

/** The checklist for a month, created if it does not exist yet. */
export async function ensureChecklist(month: string): Promise<BillChecklist> {
  return db.transaction('rw', db.billOccurrences, db.billChecklists, () => ensureChecklistInTx(month));
}

// ---------------------------------------------------------------- creating and changing bills

/** Save a new bill (from the guided setup or the form) and create its due dates. */
export async function createBill(input: Record<string, unknown>, today: ISODate = todayISO()): Promise<Bill> {
  const result = validateRecord(ENTITIES.bills, input);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  const bill = await repo('bills').create({ ...result.values, status: result.values.status ?? 'active', notes: (result.values.notes as string) ?? '' } as never);
  await ensureBillOccurrences(today);
  return bill;
}

export async function setBillStatus(billId: string, status: 'active' | 'paused', today: ISODate = todayISO()): Promise<void> {
  await repo('bills').update(billId, { status } as never);
  await ensureBillOccurrences(today);
}

/** Mark a bill as the same payment as a subscription or debt, so that one is not counted a second time. */
export async function linkBillTo(billId: string, coversTable: 'subscriptions' | 'debts' | null, coversId: string | null): Promise<void> {
  await repo('bills').update(billId, { coversTable: coversTable && coversId ? coversTable : null, coversId: coversTable && coversId ? coversId : null } as never);
}

export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

export async function addBillAttachment(billId: string, file: { name: string; type: string; size: number; dataUrl: string }): Promise<BillAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('That file is larger than 2 MB. Try a smaller copy, such as a photo or a single page.');
  const bill = await db.bills.get(billId);
  if (!bill) throw new Error('That bill could not be found.');
  const attachment: BillAttachment = { id: createId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl: file.dataUrl, addedAt: nowISO() };
  await repo('bills').update(billId, { attachments: [...(bill.attachments ?? []), attachment] } as never);
  return attachment;
}

export async function removeBillAttachment(billId: string, attachmentId: string): Promise<void> {
  const bill = await db.bills.get(billId);
  if (!bill) return;
  await repo('bills').update(billId, { attachments: (bill.attachments ?? []).filter((a) => a.id !== attachmentId) } as never);
}

// ---------------------------------------------------------------- payments

/** Unlinked entries that look like this payment (same amount, within a few days), so it can be linked instead of entered twice. */
export async function findMatchingTransactions(input: { amountCents: Cents; date: ISODate; accountId?: string | null }): Promise<Transaction[]> {
  const candidates = await db.transactions.where('date').between(addDays(input.date, -4), addDays(input.date, 4), true, true).toArray();
  const used = new Set((await db.billPayments.toArray()).filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId!));
  return matchingTransactions(candidates, input, used);
}

export interface RecordBillPaymentInput {
  billId: string;
  /** The occurrence being paid. If omitted, `dueDate` picks it; if both are omitted, the earliest unpaid one. */
  occurrenceId?: string | null;
  dueDate?: ISODate;
  paidDate: ISODate;
  amountCents: Cents;
  accountId?: string | null;
  /** The bill's real amount this time, when it differs from what was expected. */
  actualAmountCents?: Cents | null;
  /** Link an entry that is already recorded instead of creating a new one. */
  linkTransactionId?: string | null;
  allowDuplicate?: boolean;
}

/**
 * Note a payment you made. It counts toward one occurrence (several partial payments are fine),
 * creates or links the matching transaction (which updates the account balance), and refuses
 * anything that would count the same money twice.
 */
export async function recordBillPayment(input: RecordBillPaymentInput, today: ISODate = todayISO()): Promise<UndoInfo> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error('Enter an amount greater than zero.');
  return db.transaction('rw', BILL_TABLES(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const bill = await db.bills.get(input.billId);
    if (!bill) throw new Error('That bill could not be found.');
    const payments = (await db.billPayments.where('billId').equals(bill.id).toArray()).filter((p) => !p.archived);
    let occurrences = (await db.billOccurrences.where('billId').equals(bill.id).toArray()).filter((o) => !o.archived);
    if (occurrences.length === 0 || (input.dueDate && !occurrences.some((o) => o.dueDate === input.dueDate || o.scheduledDate === input.dueDate))) {
      await syncBill(bill, occurrences, payments, today);
      occurrences = (await db.billOccurrences.where('billId').equals(bill.id).toArray()).filter((o) => !o.archived);
    }
    let occ = input.occurrenceId ? occurrences.find((o) => o.id === input.occurrenceId)
      : input.dueDate ? occurrences.find((o) => o.dueDate === input.dueDate) ?? occurrences.find((o) => o.scheduledDate === input.dueDate)
        : occurrences.filter((o) => OPEN_STATUSES.includes(occurrenceStatus(o, bill, paidAmount(o, payments), today))).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    if (!occ && input.dueDate) {
      // A date outside the schedule (for example an extra one-off bill): record it as its own due date.
      occ = await add<BillOccurrence>('billOccurrences', { billId: bill.id, scheduledDate: input.dueDate, dueDate: input.dueDate, amountDueCents: bill.amountCents, manual: true }, created, bill.isDemo);
    }
    if (!occ) throw new Error(`There is no unpaid due date for ${bill.name}.`);

    const own = paymentsFor(occ, payments);
    const alreadyPaid = own.reduce((s, p) => s + p.amountCents, 0);
    if (input.actualAmountCents != null && input.actualAmountCents !== occ.amountDueCents) {
      if (input.actualAmountCents <= 0) throw new Error('The bill amount must be more than zero.');
      occ = await put<BillOccurrence>('billOccurrences', occ, { amountDueCents: input.actualAmountCents, amountIsActual: true, manual: true }, previous);
    }
    if (alreadyPaid >= occ.amountDueCents && !occ.skipped) {
      const last = own[own.length - 1];
      throw new DuplicateError(`${bill.name} due ${occ.dueDate} is already paid in full${last ? ` (${last.paidDate})` : ''}.`);
    }
    if (!input.allowDuplicate && own.some((p) => p.paidDate === input.paidDate && p.amountCents === input.amountCents)) {
      throw new DuplicateError(`A ${bill.name} payment of this amount on this date is already recorded.`, true);
    }
    const remaining = occ.amountDueCents - alreadyPaid;
    if (input.amountCents > remaining) {
      if (!bill.isVariableAmount) throw new Error(`That is more than the ${(remaining / 100).toFixed(2)} still due. If the bill was higher this time, enter the bill amount for this time too.`);
      occ = await put<BillOccurrence>('billOccurrences', occ, { amountDueCents: alreadyPaid + input.amountCents, amountIsActual: true, manual: true }, previous);
    }
    if (occ.skipped) occ = await put<BillOccurrence>('billOccurrences', occ, { skipped: false }, previous);

    // The transaction: link an existing entry, or create one (which updates the account balance).
    let transactionId: string | null = null;
    let createdTransaction = false;
    let accountId = input.accountId ?? null;
    const debt = bill.coversTable === 'debts' && bill.coversId ? await db.debts.get(bill.coversId) : undefined;
    if (input.linkTransactionId) {
      const tx = await db.transactions.get(input.linkTransactionId);
      if (!tx || tx.archived) throw new Error('That entry could not be found.');
      if (tx.linkedId && tx.linkedId !== bill.id) throw new DuplicateError('That entry is already linked to something else.');
      const linked = (await db.billPayments.where('transactionId').equals(tx.id).toArray()).filter((p) => !p.archived);
      if (linked.length) throw new DuplicateError('That entry is already counted as a bill payment.');
      if (tx.amountCents !== input.amountCents) throw new Error('The entry amount and the payment amount must match.');
      await put<Transaction>('transactions', tx, { linkedTable: 'bills', linkedId: bill.id, linkedDate: occ.dueDate, categoryId: tx.categoryId ?? bill.categoryId ?? null }, previous);
      transactionId = tx.id;
      accountId = tx.accountId ?? null;
    } else if (accountId) {
      const toLoan = debt?.accountId && debt.accountId !== accountId ? debt.accountId : null;
      const tx = await add<Transaction>('transactions', {
        date: input.paidDate, description: bill.name, amountCents: input.amountCents, kind: toLoan ? 'transfer' : 'expense', status: 'cleared',
        accountId, transferAccountId: toLoan, categoryId: toLoan ? null : bill.categoryId ?? null, linkedTable: 'bills', linkedId: bill.id, linkedDate: occ.dueDate, notes: '',
      }, created, bill.isDemo);
      transactionId = tx.id;
      createdTransaction = true;
    }

    // A bill that is the same payment as a tracked debt also lowers that debt (once per due date).
    let debtPaymentId: string | null = null;
    if (debt && !debt.archived) {
      const covers = own.length === 0 ? debt.nextDueDate ?? null : null;
      const dp = await add<DebtPayment>('debtPayments', {
        debtId: debt.id, date: input.paidDate, dueDate: covers, amountCents: input.amountCents, accountId, transactionId, kind: covers ? 'minimum' : 'extra',
        effectCents: -Math.min(input.amountCents, debt.balanceCents), principalCents: null, interestCents: null, feeCents: null, installmentId: null, reconciledAt: null, createdTransaction: false,
      }, created, bill.isDemo);
      debtPaymentId = dp.id;
      await put<Debt>('debts', debt, {
        balanceCents: Math.max(0, debt.balanceCents - input.amountCents),
        originalBalanceCents: debt.originalBalanceCents ?? debt.balanceCents,
        status: debt.balanceCents - input.amountCents <= 0 && (debt.status ?? 'active') === 'active' ? 'paid_off' : debt.status,
        nextDueDate: covers ? addMonths(covers, 1) : debt.nextDueDate,
      }, previous);
    }

    await add<BillPayment>('billPayments', {
      billId: bill.id, occurrenceId: occ.id, dueDate: occ.dueDate, paidDate: input.paidDate, amountCents: input.amountCents, accountId, transactionId, createdTransaction, debtPaymentId,
    }, created, bill.isDemo);
    const paidNow = alreadyPaid + input.amountCents;
    const part = paidNow >= occ.amountDueCents ? '' : ' (part payment)';
    await logActivity({ action: 'create', table: 'billPayments', recordId: bill.id, label: `Paid ${bill.name}${part} for ${occ.dueDate}`, isDemo: bill.isDemo });
    return { label: `Undid the ${bill.name} payment`, created, previous };
  });
}

/**
 * Reverse a recorded payment (for example one entered by mistake, or a payment that bounced).
 * The transaction it created is removed (so the account balance goes back); an entry it only
 * linked is kept and unlinked. A linked debt gets its balance back. Can be undone.
 */
export async function reverseBillPayment(paymentId: string): Promise<UndoInfo> {
  return db.transaction('rw', BILL_TABLES(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const payment = await db.billPayments.get(paymentId);
    if (!payment || payment.archived) throw new Error('That payment could not be found.');
    const bill = await db.bills.get(payment.billId);
    if (payment.transactionId) {
      const tx = await db.transactions.get(payment.transactionId);
      if (tx) {
        if (payment.createdTransaction) {
          previous.push({ table: 'transactions', record: { ...tx } });
          await db.transactions.delete(tx.id);
        } else {
          await put<Transaction>('transactions', tx, { linkedTable: null, linkedId: null, linkedDate: null }, previous);
        }
      }
    }
    const debtPaymentId = payment.debtPaymentId;
    if (debtPaymentId) {
      const dp = await db.debtPayments.get(debtPaymentId);
      const debt = dp ? await db.debts.get(dp.debtId) : undefined;
      if (dp) {
        previous.push({ table: 'debtPayments', record: { ...dp } });
        await db.debtPayments.delete(dp.id);
      }
      if (dp && debt) {
        const restoreDue = dp.dueDate && debt.nextDueDate === addMonths(dp.dueDate, 1) ? dp.dueDate : debt.nextDueDate;
        await put<Debt>('debts', debt, { balanceCents: debt.balanceCents - (dp.effectCents ?? -dp.amountCents), nextDueDate: restoreDue, status: debt.status === 'paid_off' ? 'active' : debt.status }, previous);
      }
    }
    previous.push({ table: 'billPayments', record: { ...payment } });
    await db.billPayments.delete(payment.id);
    await logActivity({ action: 'delete', table: 'billPayments', recordId: payment.billId, label: `Reversed a ${bill?.name ?? 'bill'} payment of ${(payment.amountCents / 100).toFixed(2)} (${payment.paidDate})`, isDemo: payment.isDemo });
    return { label: `Restored the ${bill?.name ?? 'bill'} payment`, created, previous };
  });
}

// ---------------------------------------------------------------- one due date

async function changeOccurrence(occurrenceId: string, changes: Partial<BillOccurrence>, label: (bill: Bill | undefined, occ: BillOccurrence) => string): Promise<UndoInfo> {
  return db.transaction('rw', db.bills, db.billOccurrences, db.billChecklists, db.activity, async () => {
    const previous: UndoInfo['previous'] = [];
    const occ = await db.billOccurrences.get(occurrenceId);
    if (!occ) throw new Error('That due date could not be found.');
    const bill = await db.bills.get(occ.billId);
    const updated = await put<BillOccurrence>('billOccurrences', occ, changes, previous);
    if (updated.carriedToMonth) await ensureChecklistInTx(updated.carriedToMonth);
    const text = label(bill, occ);
    await logActivity({ action: 'update', table: 'billOccurrences', recordId: occ.billId, label: text, isDemo: occ.isDemo });
    return { label: `Undid: ${text}`, created: [], previous };
  });
}

export const skipOccurrence = (id: string, skipped = true) =>
  changeOccurrence(id, { skipped }, (b, o) => `${skipped ? 'Skipped' : 'Un-skipped'} ${b?.name ?? 'bill'} due ${o.dueDate}`);

export function setOccurrenceAmount(id: string, amountCents: Cents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter an amount greater than zero.');
  return changeOccurrence(id, { amountDueCents: amountCents, amountIsActual: true, manual: true }, (b, o) => `Set ${b?.name ?? 'bill'} due ${o.dueDate} to ${(amountCents / 100).toFixed(2)}`);
}

/** Move one due date (this time only). The schedule itself does not change. */
export const moveOccurrence = (id: string, dueDate: ISODate) =>
  changeOccurrence(id, { dueDate, manual: true }, (b, o) => `Moved ${b?.name ?? 'bill'} from ${o.dueDate} to ${dueDate}`);

/** Note that a payment is scheduled (for example in the bank app). It is still unpaid until recorded. */
export const setPaymentScheduled = (id: string, date: ISODate | null) =>
  changeOccurrence(id, { paymentScheduledFor: date }, (b, o) => (date ? `Payment for ${b?.name ?? 'bill'} due ${o.dueDate} scheduled for ${date}` : `Cleared the scheduled payment for ${b?.name ?? 'bill'}`));

export const dismissReminder = (id: string) => changeOccurrence(id, { reminderDismissed: true }, (b) => `Dismissed the reminder for ${b?.name ?? 'bill'}`);
export const snoozeReminder = (id: string, until: ISODate) => changeOccurrence(id, { snoozedUntil: until, reminderDismissed: false }, (b) => `Snoozed the reminder for ${b?.name ?? 'bill'} until ${until}`);

export async function setBillReminders(billId: string, enabled: boolean): Promise<void> {
  await repo('bills').update(billId, { remindersEnabled: enabled } as never);
}

/**
 * Move every unpaid item in one month's checklist into another month's. The same occurrence
 * moves (nothing is copied), so its amount is never counted twice; the old month keeps a note.
 */
export async function carryOverUnpaid(fromMonth: string, toMonth: string, today: ISODate = todayISO()): Promise<{ count: number; undo: UndoInfo }> {
  return db.transaction('rw', db.bills, db.billOccurrences, db.billPayments, db.billChecklists, db.activity, async () => {
    const previous: UndoInfo['previous'] = [];
    const created: UndoInfo['created'] = [];
    const [occurrences, payments, bills] = await Promise.all([db.billOccurrences.toArray(), db.billPayments.toArray(), db.bills.toArray()]);
    const billById = new Map(bills.map((b) => [b.id, b]));
    const unpaid = occurrences.filter((o) => {
      if (o.archived || checklistMonthOf(o) !== fromMonth) return false;
      const status = occurrenceStatus(o, billById.get(o.billId), paidAmount(o, payments), today);
      return OPEN_STATUSES.includes(status);
    });
    const hadChecklist = await db.billChecklists.where('month').equals(toMonth).first();
    for (const o of unpaid) await put<BillOccurrence>('billOccurrences', o, { carriedToMonth: toMonth }, previous);
    if (hadChecklist) previous.push({ table: 'billChecklists', record: { ...hadChecklist } });
    const list = await ensureChecklistInTx(toMonth);
    if (!hadChecklist) created.push({ table: 'billChecklists', id: list.id });
    await logActivity({ action: 'update', table: 'billOccurrences', recordId: null, label: `Rolled ${unpaid.length} unpaid ${unpaid.length === 1 ? 'bill' : 'bills'} from ${fromMonth} into ${toMonth}` });
    return { count: unpaid.length, undo: { label: 'Undid the roll-over', created, previous } };
  });
}
