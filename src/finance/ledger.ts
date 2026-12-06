import type { Account, Transaction } from '../db/types';
import { daysBetween, type ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import { isLiabilityAccount, typeInfo } from './accountTypes';

/**
 * Ledger rules: the one place that decides how money moves.
 *
 * Balances are transaction based. An account's balance on any date is its opening balance
 * plus the effect of every cleared transaction dated from the opening date up to that date.
 * Nothing is stored as a running total, so editing or deleting an entry corrects every
 * balance, and the balance on any past date can be worked out again.
 *
 *  - Pending transactions do not change the balance until they clear; they reduce what is
 *    available instead.
 *  - Reconciling with the bank adds a balance adjustment (kind "adjustment"), so the history
 *    shows exactly when and by how much the balance was corrected.
 *  - For credit cards, loans, lines of credit and buy-now-pay-later, the balance is the
 *    amount owed: a purchase raises it, a repayment lowers it.
 *
 * Classification:
 *  - transfers (including card and loan repayments) are never spending or income,
 *  - refunds reduce spending; interest is a cost of debt, not everyday spending,
 *  - adjustments are corrections, never spending or income,
 *  - payments linked to bills or debts count as bills / debt payments, not everyday spending.
 */

/** Account types whose money counts as available to spend (unless excluded). */
export const SPENDABLE_ACCOUNT_TYPES = new Set(['checking', 'cash']);
export const SAVINGS_ACCOUNT_TYPES = new Set(['savings']);

export function isLiability(account: (Pick<Account, 'type'> & { customIsLiability?: boolean }) | undefined): boolean {
  return isLiabilityAccount(account);
}

/** Counts toward "available to spend". */
export function isSpendable(account: Account): boolean {
  return !account.archived && SPENDABLE_ACCOUNT_TYPES.has(account.type) && !account.excludeFromAvailable;
}

export function touchesAccount(tx: Transaction, accountId: string): boolean {
  return tx.accountId === accountId || (tx.kind === 'transfer' && tx.transferAccountId === accountId);
}

/**
 * How a transaction changes the account's shown balance. For assets that is money held;
 * for liabilities it is the amount owed (so a purchase on a card makes it go up).
 */
export function transactionEffect(tx: Transaction, account: Account): Cents {
  if (tx.kind === 'adjustment') return tx.accountId === account.id ? tx.amountCents : 0;
  let held = 0;
  if (tx.accountId === account.id) {
    held += tx.kind === 'income' || tx.kind === 'refund' ? tx.amountCents : -tx.amountCents;
  }
  if (tx.kind === 'transfer' && tx.transferAccountId === account.id) held += tx.amountCents;
  return isLiability(account) ? -held : held;
}

function countsFor(tx: Transaction, account: Account, asOf?: ISODate): boolean {
  if (tx.archived || !touchesAccount(tx, account.id)) return false;
  if (tx.date < account.openingDate) return false;
  return !asOf || tx.date <= asOf;
}

export function hasKnownBalance(account: Account): boolean {
  return account.openingBalanceCents !== null && account.openingBalanceCents !== undefined;
}

/** Balance at the end of `asOf` (or now): opening balance + cleared entries since the opening date. */
export function balanceAt(account: Account, transactions: Transaction[], asOf?: ISODate): Cents {
  let balance = account.openingBalanceCents ?? 0;
  for (const tx of transactions) {
    if (tx.status !== 'cleared' || !countsFor(tx, account, asOf)) continue;
    balance += transactionEffect(tx, account);
  }
  return balance;
}

export function currentBalance(account: Account, transactions: Transaction[]): Cents {
  return balanceAt(account, transactions);
}

/** Money spent or moved out that has not cleared yet (always a positive number). */
export function pendingOutflow(account: Account, transactions: Transaction[]): Cents {
  let total = 0;
  for (const tx of transactions) {
    if (tx.status !== 'pending' || !countsFor(tx, account) || tx.accountId !== account.id) continue;
    if (tx.kind === 'income' || tx.kind === 'refund' || tx.kind === 'adjustment') continue;
    total += tx.amountCents;
  }
  return total;
}

/** Cash you can use now: the balance less anything pending. Not used for liabilities. */
export function availableBalance(account: Account, transactions: Transaction[]): Cents {
  return currentBalance(account, transactions) - pendingOutflow(account, transactions);
}

/** Credit still available on a card or credit line, or null when no limit is recorded. */
export function creditAvailable(account: Account, transactions: Transaction[]): Cents | null {
  if (!isLiability(account) || account.creditLimitCents == null) return null;
  return account.creditLimitCents - currentBalance(account, transactions) - pendingOutflow(account, transactions);
}

/** The date the balance was last confirmed (set up or reconciled). */
export function lastConfirmed(account: Account): ISODate {
  return account.balanceAsOf ?? account.openingDate;
}

export function balanceAgeDays(account: Account, today: ISODate): number {
  return daysBetween(lastConfirmed(account), today);
}

/** Possibly out of date: not confirmed within the usual window for its type. */
export function isBalanceStale(account: Account, today: ISODate): boolean {
  return hasKnownBalance(account) && balanceAgeDays(account, today) > typeInfo(account.type).staleDays;
}

// ---------------------------------------------------------------- classification

/** Signed contribution to spending: purchases add, refunds take away, everything else is 0. */
export function spendingAmount(tx: Transaction): Cents {
  if (tx.archived) return 0;
  if (tx.kind === 'expense') return tx.amountCents;
  if (tx.kind === 'refund') return -tx.amountCents;
  return 0;
}

/** Everyday spending: purchases and refunds that are not bill or debt payments. */
export function isEverydaySpending(tx: Transaction): boolean {
  return !tx.archived && (tx.kind === 'expense' || tx.kind === 'refund') && tx.linkedTable !== 'bills' && tx.linkedTable !== 'debts';
}

export function everydaySpendingAmount(tx: Transaction): Cents {
  return isEverydaySpending(tx) ? spendingAmount(tx) : 0;
}

/** Counts toward category budgets: purchases and refunds, never transfers. */
export function isSpending(tx: Transaction): boolean {
  return !tx.archived && (tx.kind === 'expense' || tx.kind === 'refund');
}

/** Money received: income only, never transfers or refunds. Pending income is not counted yet. */
export function isIncomeReceived(tx: Transaction): boolean {
  return !tx.archived && tx.kind === 'income' && tx.status === 'cleared';
}
