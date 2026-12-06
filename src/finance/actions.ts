import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import type { Account, Bill, BillPayment, Debt, DebtPayment, Goal, GoalContribution, IncomeSource, LinkedTable, Subscription, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { addDays, addMonths, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { nextOccurrence } from '../lib/recurrence';
import { isLiability } from './ledger';

/**
 * Quick actions. Each runs in ONE database transaction (all or nothing), refuses duplicates,
 * writes the activity history, and returns what is needed to undo it.
 */

export class DuplicateError extends Error {
  readonly code = 'duplicate';
  /** True when the person may choose "record it anyway" (e.g. a second identical purchase). */
  readonly canOverride: boolean;
  constructor(message: string, canOverride = false) {
    super(message);
    this.canOverride = canOverride;
  }
}

export interface UndoInfo {
  label: string;
  created: Array<{ table: string; id: string }>;
  previous: Array<{ table: string; record: { id: string } }>;
}

const ACTION_TABLES = ['transactions', 'bills', 'billPayments', 'debts', 'debtPayments', 'goals', 'goalContributions', 'incomeSources', 'subscriptions', 'accounts', 'reminders', 'activity'];

function tables() {
  return ACTION_TABLES.map((t) => db.table(t));
}

async function insert<T extends { id: string }>(table: string, input: object, created: UndoInfo['created']): Promise<T> {
  const record = buildRecord<T>(input);
  await db.table(table).add(record);
  created.push({ table, id: record.id });
  return record;
}

async function change<T extends { id: string }>(table: string, record: T, changes: Partial<T>, previous: UndoInfo['previous']): Promise<T> {
  previous.push({ table, record: { ...record } });
  const updated = { ...record, ...changes, updatedAt: new Date().toISOString() };
  await db.table(table).put(updated);
  return updated;
}

function ensureAmount(amountCents: Cents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter an amount greater than zero.');
}

function linkedTransaction(input: {
  date: ISODate; description: string; amountCents: Cents; kind: Transaction['kind']; accountId?: string | null; transferAccountId?: string | null;
  categoryId?: string | null; linkedTable: LinkedTable; linkedId: string; linkedDate?: ISODate | null;
}): Omit<Transaction, keyof import('../db/types').BaseRecord> {
  return { status: 'cleared', categoryId: null, transferAccountId: null, linkedDate: null, accountId: null, ...input };
}

// ---------------------------------------------------------------- transactions

export async function findDuplicateTransaction(input: Pick<Transaction, 'date' | 'amountCents' | 'kind' | 'description'> & { accountId?: string | null }): Promise<Transaction | undefined> {
  const sameDay = await db.transactions.where('date').equals(input.date).toArray();
  return sameDay.find(
    (t) => !t.archived && t.amountCents === input.amountCents && t.kind === input.kind && (t.accountId ?? null) === (input.accountId ?? null) && t.description.trim().toLowerCase() === input.description.trim().toLowerCase(),
  );
}

export async function addTransaction(input: Record<string, unknown>, options: { allowDuplicate?: boolean } = {}): Promise<{ transaction: Transaction; undo: UndoInfo }> {
  const result = validateRecord(ENTITIES.transactions, input);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  const values = result.values as unknown as Transaction;
  if (!options.allowDuplicate && (await findDuplicateTransaction(values))) {
    throw new DuplicateError(`An identical entry (“${values.description}”, same amount and date) is already recorded.`, true);
  }
  const transaction = await repo('transactions').create({ ...values, notes: (values.notes as string) ?? '' } as never);
  return { transaction, undo: { label: `Removed “${transaction.description}”`, created: [{ table: 'transactions', id: transaction.id }], previous: [] } };
}

// ---------------------------------------------------------------- bills

export async function recordBillPayment(input: { billId: string; dueDate?: ISODate; paidDate: ISODate; amountCents: Cents; accountId?: string | null }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', tables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const bill = await db.bills.get(input.billId);
    if (!bill) throw new Error('That bill could not be found.');
    const dueDate = input.dueDate ?? bill.dueDate;
    const existing = (await db.billPayments.where('[billId+dueDate]').equals([bill.id, dueDate]).toArray()).find((p) => !p.archived);
    if (existing) throw new DuplicateError(`${bill.name} is already recorded as paid for the ${dueDate} due date (paid ${existing.paidDate}).`);

    let transactionId: string | null = null;
    if (input.accountId) {
      const tx = await insert<Transaction>('transactions', linkedTransaction({
        date: input.paidDate, description: bill.name, amountCents: input.amountCents, kind: 'expense', accountId: input.accountId,
        categoryId: bill.categoryId ?? null, linkedTable: 'bills', linkedId: bill.id, linkedDate: dueDate,
      }), created);
      transactionId = tx.id;
    }
    await insert<BillPayment>('billPayments', { billId: bill.id, dueDate, paidDate: input.paidDate, amountCents: input.amountCents, accountId: input.accountId ?? null, transactionId }, created);

    if (dueDate === bill.dueDate) {
      if (bill.frequency === 'once') await change<Bill>('bills', bill, { archived: 1, archivedAt: new Date().toISOString() }, previous);
      else await change<Bill>('bills', bill, { dueDate: nextOccurrence(bill.dueDate, bill.frequency, addDays(bill.dueDate, 1)) ?? bill.dueDate }, previous);
    }
    await logActivity({ action: 'create', table: 'billPayments', recordId: bill.id, label: `Paid ${bill.name} (due ${dueDate})`, isDemo: bill.isDemo });
    return { label: `Undid payment of ${bill.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- income

export async function logPaycheck(input: { incomeSourceId?: string | null; scheduledDate?: ISODate | null; date: ISODate; amountCents: Cents; accountId?: string | null; description?: string; allowDuplicate?: boolean }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', tables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const source = input.incomeSourceId ? await db.incomeSources.get(input.incomeSourceId) : undefined;
    const description = input.description?.trim() || source?.name || 'Income';

    if (source) {
      const scheduled = input.scheduledDate ?? source.nextPayDate;
      const logged = (await db.transactions.where('linkedId').equals(source.id).toArray()).find((t) => !t.archived && t.linkedTable === 'incomeSources' && t.linkedDate === scheduled);
      if (logged) throw new DuplicateError(`The ${source.name} paycheck for ${scheduled} is already logged (${logged.date}).`);
      await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description, amountCents: input.amountCents, kind: 'income', accountId: input.accountId ?? source.accountId ?? null,
        linkedTable: 'incomeSources', linkedId: source.id, linkedDate: scheduled,
      }), created);
      if (scheduled === source.nextPayDate) {
        await change<IncomeSource>('incomeSources', source, { nextPayDate: nextOccurrence(source.nextPayDate, source.frequency, addDays(source.nextPayDate, 1)) ?? source.nextPayDate }, previous);
      }
    } else {
      if (!input.allowDuplicate && (await findDuplicateTransaction({ date: input.date, amountCents: input.amountCents, kind: 'income', description, accountId: input.accountId ?? null }))) {
        throw new DuplicateError(`Income “${description}” for this amount and date is already logged.`, true);
      }
      await insert<Transaction>('transactions', { status: 'cleared', date: input.date, description, amountCents: input.amountCents, kind: 'income', accountId: input.accountId ?? null, transferAccountId: null, categoryId: null }, created);
    }
    await logActivity({ action: 'create', table: 'transactions', recordId: created[0].id, label: `Logged paycheck: ${description}`, isDemo: source?.isDemo ?? 0 });
    return { label: `Removed paycheck: ${description}`, created, previous };
  });
}

// ---------------------------------------------------------------- accounts

export async function updateAccountBalance(accountId: string, balanceCents: Cents): Promise<UndoInfo> {
  if (!Number.isInteger(balanceCents)) throw new Error('Enter a balance like 1250.00.');
  const before = await db.accounts.get(accountId);
  if (!before) throw new Error('That account could not be found.');
  // The repository's account rule records when the balance was confirmed.
  await repo('accounts').update(accountId, { balanceCents });
  return { label: `Put back the previous balance for ${before.name}`, created: [], previous: [{ table: 'accounts', record: before }] };
}

// ---------------------------------------------------------------- debts

export async function recordDebtPayment(input: { debtId: string; date: ISODate; amountCents: Cents; accountId?: string | null; coversDueDate?: boolean; allowDuplicate?: boolean }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', tables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const debt = await db.debts.get(input.debtId);
    if (!debt) throw new Error('That debt could not be found.');
    const dueDate = input.coversDueDate !== false ? (debt.nextDueDate ?? null) : null;
    const history = (await db.debtPayments.where('debtId').equals(debt.id).toArray()).filter((p) => !p.archived);
    if (dueDate) {
      const existing = history.find((p) => p.dueDate === dueDate);
      if (existing) throw new DuplicateError(`A payment for ${debt.name} due ${dueDate} is already recorded (${existing.date}). Record this as an extra payment instead?`, false);
    }
    if (!input.allowDuplicate && history.some((p) => p.date === input.date && p.amountCents === input.amountCents)) {
      throw new DuplicateError(`A ${debt.name} payment of this amount on this date is already recorded.`, true);
    }

    let transactionId: string | null = null;
    if (input.accountId) {
      const toCard = debt.accountId && debt.accountId !== input.accountId ? debt.accountId : null;
      // Paying a card or loan account you track is a transfer between your own accounts, so it is
      // never counted as spending; otherwise it is money out, counted under debt payments.
      const tx = await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description: `${debt.name} payment`, amountCents: input.amountCents, kind: toCard ? 'transfer' : 'expense',
        accountId: input.accountId, transferAccountId: toCard, linkedTable: 'debts', linkedId: debt.id, linkedDate: dueDate,
      }), created);
      transactionId = tx.id;
    }
    await insert<DebtPayment>('debtPayments', { debtId: debt.id, date: input.date, dueDate, amountCents: input.amountCents, accountId: input.accountId ?? null, transactionId }, created);
    await change<Debt>('debts', debt, {
      balanceCents: Math.max(0, debt.balanceCents - input.amountCents),
      originalBalanceCents: debt.originalBalanceCents ?? debt.balanceCents,
      nextDueDate: dueDate ? addMonths(dueDate, 1) : debt.nextDueDate,
    }, previous);
    await logActivity({ action: 'create', table: 'debtPayments', recordId: debt.id, label: `Paid ${debt.name}${dueDate ? ` (due ${dueDate})` : ' (extra payment)'}`, isDemo: debt.isDemo });
    return { label: `Undid ${debt.name} payment`, created, previous };
  });
}

// ---------------------------------------------------------------- savings

export async function addSavingsContribution(input: { goalId: string; date: ISODate; amountCents: Cents; fromAccountId?: string | null; allowDuplicate?: boolean }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', tables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const goal = await db.goals.get(input.goalId);
    if (!goal) throw new Error('That goal could not be found.');
    const history = (await db.goalContributions.where('goalId').equals(goal.id).toArray()).filter((c) => !c.archived);
    if (!input.allowDuplicate && history.some((c) => c.date === input.date && c.amountCents === input.amountCents)) {
      throw new DuplicateError(`A contribution of this amount to ${goal.name} on this date is already recorded.`, true);
    }
    let transactionId: string | null = null;
    if (input.fromAccountId && input.fromAccountId !== goal.accountId) {
      const tx = await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description: `Saved for ${goal.name}`, amountCents: input.amountCents, kind: 'transfer',
        accountId: input.fromAccountId, transferAccountId: goal.accountId ?? null, linkedTable: 'goals', linkedId: goal.id,
      }), created);
      transactionId = tx.id;
    }
    await insert<GoalContribution>('goalContributions', { goalId: goal.id, date: input.date, amountCents: input.amountCents, accountId: input.fromAccountId ?? null, transactionId }, created);
    await change<Goal>('goals', goal, { savedCents: goal.savedCents + input.amountCents }, previous);
    await logActivity({ action: 'create', table: 'goalContributions', recordId: goal.id, label: `Added to ${goal.name}`, isDemo: goal.isDemo });
    return { label: `Removed contribution to ${goal.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- subscriptions

export async function recordSubscriptionCharge(input: { subscriptionId: string; renewalDate?: ISODate; date: ISODate; amountCents: Cents; accountId?: string | null }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', tables(), async () => {
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [];
    const sub = await db.subscriptions.get(input.subscriptionId);
    if (!sub) throw new Error('That subscription could not be found.');
    const renewal = input.renewalDate ?? sub.nextRenewalDate;
    const logged = (await db.transactions.where('linkedId').equals(sub.id).toArray()).find((t) => !t.archived && t.linkedTable === 'subscriptions' && t.linkedDate === renewal);
    if (logged) throw new DuplicateError(`The ${sub.name} charge for ${renewal} is already recorded.`);
    await insert<Transaction>('transactions', linkedTransaction({
      date: input.date, description: sub.name, amountCents: input.amountCents, kind: 'expense', accountId: input.accountId ?? sub.accountId ?? null,
      categoryId: sub.categoryId ?? null, linkedTable: 'subscriptions', linkedId: sub.id, linkedDate: renewal,
    }), created);
    if (renewal === sub.nextRenewalDate) {
      await change<Subscription>('subscriptions', sub, { nextRenewalDate: nextOccurrence(sub.nextRenewalDate, sub.frequency, addDays(sub.nextRenewalDate, 1)) ?? sub.nextRenewalDate }, previous);
    }
    await logActivity({ action: 'create', table: 'transactions', recordId: created[0].id, label: `Recorded ${sub.name} charge`, isDemo: sub.isDemo });
    return { label: `Removed ${sub.name} charge`, created, previous };
  });
}

// ---------------------------------------------------------------- undo

export async function undoAction(undo: UndoInfo): Promise<void> {
  await db.transaction('rw', tables(), async () => {
    for (const item of undo.created) await db.table(item.table).delete(item.id);
    for (const item of [...undo.previous].reverse()) await db.table(item.table).put(item.record);
    await logActivity({ action: 'restore', table: 'all', recordId: null, label: undo.label });
  });
}

export function liabilityAccount(account: Account | undefined): boolean {
  return isLiability(account);
}

// ---------------------------------------------------------------- reminders

/** Repeating reminders move to their next date; one-time reminders are marked done. */
export async function completeReminder(reminderId: string): Promise<UndoInfo> {
  return db.transaction('rw', [db.reminders, db.activity], async () => {
    const reminder = await db.reminders.get(reminderId);
    if (!reminder) throw new Error('That reminder could not be found.');
    const previous: UndoInfo['previous'] = [{ table: 'reminders', record: { ...reminder } }];
    const next = reminder.frequency === 'once' ? null : nextOccurrence(reminder.dueDate, reminder.frequency, addDays(reminder.dueDate, 1));
    await db.reminders.put({ ...reminder, ...(next ? { dueDate: next } : { done: true }), updatedAt: new Date().toISOString() });
    await logActivity({ action: 'update', table: 'reminders', recordId: reminder.id, label: `Done: ${reminder.title}`, isDemo: reminder.isDemo });
    return { label: `Undid “${reminder.title}”`, created: [], previous };
  });
}
