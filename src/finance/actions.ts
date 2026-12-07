import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import { incomeSchedule } from './income';
import type { Account, IncomeSource, LinkedTable, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { addDays, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { nextOccurrence } from '../lib/recurrence';
import { reconcileAccount } from './accounts';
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

const ACTION_TABLES = ['accountGroups', 'reconciliations', 'balanceSnapshots', 'transactions', 'bills', 'billOccurrences', 'billPayments', 'billChecklists', 'debts', 'debtPayments', 'goals', 'goalContributions', 'incomeSources', 'subscriptions', 'subscriptionPrices', 'subscriptionReviews', 'accounts', 'reminders', 'categories', 'budgetAdjustments', 'purchaseIdeas', 'spendingChallenges', 'categoryRules', 'paychecks', 'paycheckAllocations', 'envelopes', 'allocationAdjustments', 'allocationTemplates', 'debtRateChanges', 'debtInstallments', 'debtBalances', 'debtStrategies', 'debtSimulations', 'debtMilestones', 'goalMilestones', 'savingsChallenges', 'challengeEntries', 'savingsRules', 'calendarEvents', 'calendarEventStates', 'financialRoutines', 'routineRuns', 'monthlyReviews', 'insightStates', 'reportSnapshots', 'reportViews', 'habitEntries', 'automations', 'automationRuns', 'notifications', 'scheduledReminders', 'routineTemplates', 'checklistLogs', 'priorityStates', 'resetSessions', 'activity'];

export function actionTables() {
  return ACTION_TABLES.map((t) => db.table(t));
}

export async function insert<T extends { id: string }>(table: string, input: object, created: UndoInfo['created']): Promise<T> {
  const record = buildRecord<T>(input);
  await db.table(table).add(record);
  created.push({ table, id: record.id });
  return record;
}

export async function change<T extends { id: string }>(table: string, record: T, changes: Partial<T>, previous: UndoInfo['previous']): Promise<T> {
  previous.push({ table, record: { ...record } });
  const updated = { ...record, ...changes, updatedAt: new Date().toISOString() };
  await db.table(table).put(updated);
  return updated;
}

export function ensureAmount(amountCents: Cents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter an amount greater than zero.');
}

export function linkedTransaction(input: {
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

// Bill payments live in ./bills.ts (occurrences, partial payments, reversals).

// ---------------------------------------------------------------- income

export async function logPaycheck(input: { incomeSourceId?: string | null; scheduledDate?: ISODate | null; date: ISODate; amountCents: Cents; accountId?: string | null; description?: string; allowDuplicate?: boolean }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  return db.transaction('rw', actionTables(), async () => {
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
        const schedule = incomeSchedule(source);
        if (schedule) await change<IncomeSource>('incomeSources', source, { nextPayDate: nextOccurrence(source.nextPayDate, schedule, addDays(source.nextPayDate, 1)) ?? source.nextPayDate }, previous);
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

/** "Update balance" quick action: a reconciliation with the bank (see finance/accounts.ts). */
export async function updateAccountBalance(accountId: string, balanceCents: Cents, options: { date?: ISODate; note?: string } = {}): Promise<UndoInfo> {
  return (await reconcileAccount({ accountId, statementBalanceCents: balanceCents, ...options })).undo;
}

// ---------------------------------------------------------------- debts

// Debt entries live in ./debtActions.ts (payments, charges, reversals, reconciliation).
export { recordDebtPayment } from './debtActions';

// ---------------------------------------------------------------- savings

// Goal entries live in ./savingsActions.ts (contributions, withdrawals, moves between goals, reversals).
export { addSavingsContribution } from './savingsActions';

// ---------------------------------------------------------------- subscriptions

// ---------------------------------------------------------------- undo

export async function undoAction(undo: UndoInfo): Promise<void> {
  await db.transaction('rw', actionTables(), async () => {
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
