import type { Account, Transaction } from '../db/types';
import { LIABILITY_ACCOUNT_TYPES } from '../lib/calculations';
import type { Cents } from '../lib/money';

/**
 * Ledger rules — the one place that decides how money moves.
 *
 * Balances: an account stores the balance last confirmed from the bank (balanceCents)
 * and when it was set (balanceUpdatedAt). The balance shown is that figure plus every
 * cleared transaction entered *after* it was set and dated on/after that day. So:
 *  - typing a new balance never double-counts earlier entries,
 *  - pending transactions do not change the balance until they clear,
 *  - restoring a backup or importing old history cannot shift balances.
 *
 * Classification:
 *  - transfers (including credit card payments) are never spending or income,
 *  - payments linked to bills or debts are counted as bills / debt payments, not everyday spending.
 */

/** Accounts whose money can be spent right now. Savings is kept separate on purpose. */
export const SPENDABLE_ACCOUNT_TYPES = new Set(['checking', 'cash']);
export const SAVINGS_ACCOUNT_TYPES = new Set(['savings']);

export function isLiability(account: Pick<Account, 'type'> | undefined): boolean {
  return Boolean(account && LIABILITY_ACCOUNT_TYPES.has(account.type));
}

export function balanceAnchor(account: Account): { time: string; date: string } {
  const time = account.balanceUpdatedAt ?? account.createdAt;
  return { time, date: account.balanceAsOf ?? time.slice(0, 10) };
}

/** Was this transaction entered after the account's balance was last confirmed? */
export function isAfterAnchor(tx: Transaction, account: Account): boolean {
  const anchor = balanceAnchor(account);
  return tx.createdAt > anchor.time && tx.date >= anchor.date;
}

/**
 * Change in *money held* for an account caused by a transaction
 * (negative = money left). For liability accounts the stored balance is the amount owed,
 * so the owed amount moves the opposite way.
 */
export function transactionEffect(tx: Transaction, account: Account): Cents {
  let held = 0;
  if (tx.accountId === account.id) held += tx.kind === 'income' ? tx.amountCents : -tx.amountCents;
  if (tx.kind === 'transfer' && tx.transferAccountId === account.id) held += tx.amountCents;
  return isLiability(account) ? -held : held;
}

export function touchesAccount(tx: Transaction, accountId: string): boolean {
  return tx.accountId === accountId || (tx.kind === 'transfer' && tx.transferAccountId === accountId);
}

/** The balance to show now: confirmed balance + cleared entries since. */
export function currentBalance(account: Account, transactions: Transaction[]): Cents {
  let balance = account.balanceCents;
  for (const tx of transactions) {
    if (tx.archived || tx.status !== 'cleared' || !touchesAccount(tx, account.id)) continue;
    if (!isAfterAnchor(tx, account)) continue;
    balance += transactionEffect(tx, account);
  }
  return balance;
}

/** Money that has been spent or moved out but has not left the account yet. */
export function pendingOutflow(account: Account, transactions: Transaction[]): Cents {
  let total = 0;
  for (const tx of transactions) {
    if (tx.archived || tx.status !== 'pending' || tx.accountId !== account.id || tx.kind === 'income') continue;
    if (!isAfterAnchor(tx, account)) continue;
    total += tx.amountCents;
  }
  return total;
}

/** Everyday spending: money out that is not a transfer, bill payment or debt payment. */
export function isEverydaySpending(tx: Transaction): boolean {
  return !tx.archived && tx.kind === 'expense' && tx.linkedTable !== 'bills' && tx.linkedTable !== 'debts';
}

/** Any money spent (used for category budgets): every expense, never transfers. */
export function isSpending(tx: Transaction): boolean {
  return !tx.archived && tx.kind === 'expense';
}

/** Money received: income only, never transfers between your own accounts. Pending income is not counted yet. */
export function isIncomeReceived(tx: Transaction): boolean {
  return !tx.archived && tx.kind === 'income' && tx.status === 'cleared';
}
