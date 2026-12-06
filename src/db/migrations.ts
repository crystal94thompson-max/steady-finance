import type { Transaction as DexieTransaction } from 'dexie';
import { createId, nowISO } from '../lib/ids';

/**
 * Version 2 → 3: accounts move from "last confirmed balance + entries since" to a
 * transaction-based ledger (opening balance + every cleared entry since the opening date).
 *
 * The opening balance is chosen so that every account shows exactly the same balance after
 * the upgrade as before it. A balance snapshot records that figure, so the history starts here.
 * Old account types are renamed (loan → personal loan, other → custom).
 */
type OldAccount = Record<string, unknown> & {
  id: string; type: string; createdAt: string; archived: number; isDemo: number;
  balanceCents?: number; balanceAsOf?: string | null; balanceUpdatedAt?: string | null; name?: string;
};
type Tx = { id: string; date: string; createdAt: string; amountCents: number; kind: string; status: string; archived: number; accountId?: string | null; transferAccountId?: string | null };

const OLD_LIABILITIES = new Set(['credit_card', 'loan', 'line_of_credit']);
const TYPE_RENAMES: Record<string, string> = { loan: 'personal_loan', other: 'custom' };
const DEFAULT_PURPOSE: Record<string, string> = { checking: 'spending', cash: 'spending', savings: 'savings', credit_card: 'spending', loan: 'debt', line_of_credit: 'debt', investment: 'long_term', other: 'other' };

function heldEffect(tx: Tx, id: string): number {
  let held = 0;
  if (tx.accountId === id) held += tx.kind === 'income' ? tx.amountCents : -tx.amountCents;
  if (tx.kind === 'transfer' && tx.transferAccountId === id) held += tx.amountCents;
  return held;
}

/** Exported for tests: the opening balance and date that keep an account's balance unchanged. */
export function openingFor(account: OldAccount, transactions: Tx[]): { openingBalanceCents: number; openingDate: string; balance: number } {
  const sign = OLD_LIABILITIES.has(account.type) ? -1 : 1;
  const anchorTime = account.balanceUpdatedAt ?? account.createdAt;
  const anchorDate = account.balanceAsOf ?? anchorTime.slice(0, 10);
  const touching = transactions.filter((t) => !t.archived && t.status === 'cleared' && (t.accountId === account.id || t.transferAccountId === account.id));
  // Version 2 rule: stored balance + cleared entries created after the anchor and dated on/after it.
  let balance = account.balanceCents ?? 0;
  for (const t of touching) if (t.createdAt > anchorTime && t.date >= anchorDate) balance += sign * heldEffect(t, account.id);
  // Version 3 rule: opening + every cleared entry dated on/after the opening date.
  let since = 0;
  for (const t of touching) if (t.date >= anchorDate) since += sign * heldEffect(t, account.id);
  return { openingBalanceCents: balance - since, openingDate: anchorDate, balance };
}

export async function migrateToTransactionLedger(tx: DexieTransaction): Promise<void> {
  const transactions = (await tx.table('transactions').toArray()) as Tx[];
  const accounts = (await tx.table('accounts').toArray()) as OldAccount[];
  const sorted = [...accounts].sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  const now = nowISO();
  for (const account of accounts) {
    const { openingBalanceCents, openingDate, balance } = openingFor(account, transactions);
    const next: Record<string, unknown> = {
      ...account,
      type: TYPE_RENAMES[account.type] ?? account.type,
      openingBalanceCents,
      openingDate,
      balanceAsOf: openingDate,
      purpose: DEFAULT_PURPOSE[account.type] ?? 'other',
      sortOrder: sorted.indexOf(account),
      excludeFromAvailable: false,
      hideBalance: false,
      draft: false,
    };
    delete next.balanceCents;
    delete next.balanceUpdatedAt;
    await tx.table('accounts').put(next);
    await tx.table('balanceSnapshots').add({
      id: createId(), accountId: account.id, date: now.slice(0, 10), balanceCents: balance, source: 'migration',
      createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: account.isDemo ?? 0,
    });
  }
}
