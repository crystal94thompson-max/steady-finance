import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { ENTITIES } from '../db/entities';
import { buildRecord, repo } from '../db/repository';
import type { Account, AccountGroup, BalanceSnapshot, Reconciliation, Transaction } from '../db/types';
import { validateRecord } from '../db/validation';
import { today as todayISO, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import type { UndoInfo } from './actions';
import { balanceAt, currentBalance, hasKnownBalance, touchesAccount } from './ledger';

/**
 * Account actions. Each runs in one database transaction and returns what is needed to undo it.
 * Nothing here deletes history: archiving keeps every transaction, reconciliation and snapshot.
 */

const ACCOUNT_TABLES = () => [db.accounts, db.accountGroups, db.transactions, db.reconciliations, db.balanceSnapshots, db.activity];

async function snapshot(account: Account, date: ISODate, balanceCents: Cents, source: BalanceSnapshot['source'], created: UndoInfo['created']) {
  const record = buildRecord<BalanceSnapshot>({ accountId: account.id, date, balanceCents, source }, account.isDemo);
  await db.balanceSnapshots.add(record);
  created.push({ table: 'balanceSnapshots', id: record.id });
}

/** Save a new account (complete or not). Used by the setup wizard. */
export async function createAccount(input: Record<string, unknown>): Promise<{ account: Account; undo: UndoInfo }> {
  const result = validateRecord(ENTITIES.accounts, input);
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  const account = await repo('accounts').create({ ...result.values, notes: (result.values.notes as string) ?? '' } as never);
  const created: UndoInfo['created'] = [{ table: 'accounts', id: account.id }];
  if (hasKnownBalance(account)) {
    await snapshot(account, account.openingDate, account.openingBalanceCents!, 'opening', created);
  }
  return { account, undo: { label: `Removed ${account.name}`, created, previous: [] } };
}

/**
 * Save from the guided setup. `finished: false` keeps it marked "Finish setup" so it can be
 * resumed; a finished account with no balance yet also stays marked until the balance is added.
 */
export async function saveWizardAccount(input: Record<string, unknown>, options: { existingId?: string | null; finished: boolean }): Promise<Account> {
  const known = input.openingBalanceCents !== null && input.openingBalanceCents !== undefined && input.openingBalanceCents !== '';
  const payload = { ...input, draft: !options.finished || !known };
  if (!options.existingId) return (await createAccount(payload)).account;
  const existing = await db.accounts.get(options.existingId);
  if (!existing) throw new Error('That account could not be found.');
  const result = validateRecord(ENTITIES.accounts, { ...existing, ...payload });
  if (!result.ok) throw new Error(Object.values(result.errors)[0]);
  const hadBalance = hasKnownBalance(existing);
  const updated = await repo('accounts').update(existing.id, { ...result.values, draft: payload.draft, notes: (result.values.notes as string) ?? existing.notes ?? '' } as never);
  if (!hadBalance && hasKnownBalance(updated)) {
    await snapshot(updated, updated.openingDate, updated.openingBalanceCents!, 'opening', []);
  }
  return updated;
}

export interface ReconcileInput {
  accountId: string;
  /** What the bank shows (for cards and loans: what is owed). */
  statementBalanceCents: Cents;
  date?: ISODate;
  note?: string;
}

/**
 * Bring the app's balance in line with the bank. The difference is saved as a balance
 * adjustment entry, so the ledger stays complete and the change is visible in the history.
 * If the account had no balance yet, the opening balance is set instead (no adjustment).
 */
export async function reconcileAccount(input: ReconcileInput): Promise<{ undo: UndoInfo; adjustmentCents: Cents }> {
  if (!Number.isInteger(input.statementBalanceCents)) throw new Error('Enter a balance like 1250.00.');
  const date = input.date ?? todayISO();
  return db.transaction('rw', ACCOUNT_TABLES(), async () => {
    const account = await db.accounts.get(input.accountId);
    if (!account) throw new Error('That account could not be found.');
    const created: UndoInfo['created'] = [];
    const previous: UndoInfo['previous'] = [{ table: 'accounts', record: { ...account } }];
    const transactions = (await db.transactions.toArray()).filter((t) => touchesAccount(t, account.id));
    const now = new Date().toISOString();
    let adjustmentCents = 0;
    let adjustmentTransactionId: string | null = null;
    let ledgerBalanceCents: Cents;

    if (!hasKnownBalance(account)) {
      // First balance: choose the opening so the balance on `date` matches the bank.
      const openingDate = [date, ...transactions.filter((t) => !t.archived).map((t) => t.date)].sort()[0];
      const zeroBased = balanceAt({ ...account, openingBalanceCents: 0, openingDate }, transactions, date);
      ledgerBalanceCents = input.statementBalanceCents;
      await db.accounts.put({ ...account, openingBalanceCents: input.statementBalanceCents - zeroBased, openingDate, balanceAsOf: date, draft: false, updatedAt: now });
    } else {
      ledgerBalanceCents = balanceAt(account, transactions, date);
      adjustmentCents = input.statementBalanceCents - ledgerBalanceCents;
      if (adjustmentCents !== 0) {
        const tx = buildRecord<Transaction>({
          date, description: 'Balance adjustment (checked with bank)', amountCents: adjustmentCents, kind: 'adjustment', status: 'cleared',
          accountId: account.id, transferAccountId: null, categoryId: null, notes: input.note ?? '',
        }, account.isDemo);
        await db.transactions.add(tx);
        created.push({ table: 'transactions', id: tx.id });
        adjustmentTransactionId = tx.id;
      }
      const balanceAsOf = !account.balanceAsOf || date > account.balanceAsOf ? date : account.balanceAsOf;
      await db.accounts.put({ ...account, balanceAsOf, draft: false, updatedAt: now });
    }
    const rec = buildRecord<Reconciliation>({
      accountId: account.id, date, statementBalanceCents: input.statementBalanceCents, ledgerBalanceCents, adjustmentCents, adjustmentTransactionId, notes: input.note ?? '',
    }, account.isDemo);
    await db.reconciliations.add(rec);
    created.push({ table: 'reconciliations', id: rec.id });
    await snapshot(account, date, input.statementBalanceCents, 'reconcile', created);
    await logActivity({ action: 'update', table: 'accounts', recordId: account.id, label: adjustmentCents ? `Checked ${account.name} with the bank (adjusted by ${(adjustmentCents / 100).toFixed(2)})` : `Checked ${account.name} with the bank`, isDemo: account.isDemo });
    return { adjustmentCents, undo: { label: `Undid the balance check for ${account.name}`, created, previous } };
  });
}

/** Archive an account. Its transactions, reconciliations and snapshots are all kept. */
export async function archiveAccount(accountId: string): Promise<UndoInfo> {
  return db.transaction('rw', ACCOUNT_TABLES(), async () => {
    const account = await db.accounts.get(accountId);
    if (!account) throw new Error('That account could not be found.');
    const created: UndoInfo['created'] = [];
    const transactions = (await db.transactions.toArray()).filter((t) => touchesAccount(t, account.id));
    if (hasKnownBalance(account)) await snapshot(account, todayISO(), currentBalance(account, transactions), 'archive', created);
    const now = new Date().toISOString();
    await db.accounts.put({ ...account, archived: 1, archivedAt: now, updatedAt: now });
    await logActivity({ action: 'archive', table: 'accounts', recordId: account.id, label: `Archived ${account.name} (history kept)`, isDemo: account.isDemo });
    return { label: `Restored ${account.name}`, created, previous: [{ table: 'accounts', record: { ...account } }] };
  });
}

/** How many entries involve this account (used to protect history). */
export async function accountActivityCount(accountId: string): Promise<number> {
  const [from, to, recs] = await Promise.all([
    db.transactions.where('accountId').equals(accountId).count(),
    db.transactions.where('transferAccountId').equals(accountId).count(),
    db.reconciliations.where('accountId').equals(accountId).count(),
  ]);
  return from + to + recs;
}

/** Swap an account with its neighbour inside the list it is shown in. */
export async function moveAccount(orderedIds: string[], accountId: string, delta: -1 | 1): Promise<void> {
  const index = orderedIds.indexOf(accountId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= orderedIds.length) return;
  const next = [...orderedIds];
  [next[index], next[target]] = [next[target], next[index]];
  await reorder('accounts', next);
}

async function reorder(table: 'accounts' | 'accountGroups', ids: string[]) {
  const now = new Date().toISOString();
  await db.transaction('rw', db.table(table), async () => {
    for (const [i, id] of ids.entries()) await db.table(table).update(id, { sortOrder: i, updatedAt: now });
  });
}

// ---------------------------------------------------------------- groups

export async function createGroup(name: string): Promise<AccountGroup> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Give the group a name.');
  const existing = (await db.accountGroups.toArray()).filter((g) => !g.archived);
  if (existing.some((g) => g.name.toLowerCase() === trimmed.toLowerCase())) throw new Error(`There is already a group called “${trimmed}”.`);
  return repo('accountGroups').create({ name: trimmed, sortOrder: existing.length } as never);
}

export async function renameGroup(groupId: string, name: string): Promise<void> {
  if (!name.trim()) throw new Error('Give the group a name.');
  await repo('accountGroups').update(groupId, { name: name.trim() } as never);
}

export async function moveGroup(orderedIds: string[], groupId: string, delta: -1 | 1): Promise<void> {
  const index = orderedIds.indexOf(groupId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= orderedIds.length) return;
  const next = [...orderedIds];
  [next[index], next[target]] = [next[target], next[index]];
  await reorder('accountGroups', next);
}

/** Remove a group. Its accounts are kept and go back to their usual category. */
export async function deleteGroup(groupId: string): Promise<void> {
  await db.transaction('rw', db.accounts, db.accountGroups, db.activity, async () => {
    const group = await db.accountGroups.get(groupId);
    await db.accounts.where('groupId').equals(groupId).modify({ groupId: null });
    await db.accountGroups.delete(groupId);
    await logActivity({ action: 'delete', table: 'accountGroups', recordId: groupId, label: `Removed the group ${group?.name ?? ''} (accounts kept)` });
  });
}

// ---------------------------------------------------------------- snapshots

/**
 * Once a day, record each account's balance if it changed since the last snapshot.
 * This keeps a history of what was shown, even if older entries are edited later.
 */
export async function takeDailySnapshots(date: ISODate = todayISO()): Promise<number> {
  return db.transaction('rw', db.accounts, db.transactions, db.balanceSnapshots, async () => {
    const accounts = (await db.accounts.toArray()).filter((a) => !a.archived && hasKnownBalance(a));
    if (accounts.length === 0) return 0;
    const transactions = await db.transactions.toArray();
    const snapshots = await db.balanceSnapshots.toArray();
    let added = 0;
    for (const account of accounts) {
      const own = snapshots.filter((s) => s.accountId === account.id && !s.archived).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
      if (own.some((s) => s.date === date)) continue;
      const balance = currentBalance(account, transactions);
      if (own.length && own[own.length - 1].balanceCents === balance) continue;
      await db.balanceSnapshots.add(buildRecord<BalanceSnapshot>({ accountId: account.id, date, balanceCents: balance, source: 'daily' }, account.isDemo));
      added += 1;
    }
    return added;
  });
}
