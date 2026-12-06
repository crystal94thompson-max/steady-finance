import type { Account, AccountGroup, Transaction } from '../db/types';
import type { Cents } from '../lib/money';
import { FAMILY_LABELS, FAMILY_ORDER, PURPOSE_LABELS, typeInfo } from './accountTypes';
import {
  availableBalance, balanceAgeDays, creditAvailable, currentBalance, hasKnownBalance, isBalanceStale, isLiability, isSpendable, lastConfirmed, pendingOutflow, touchesAccount,
} from './ledger';

/**
 * Pure helpers for the Accounts page: which section each account appears in, in what order,
 * and the summary every account card shows. Kept separate from the UI so it is easy to test.
 */

export interface AccountSection {
  /** "group:<id>" for custom groups, "family:<family>" for the standard categories. */
  key: string;
  title: string;
  groupId: string | null;
  accounts: Account[];
  /** Sum of known balances: assets minus amounts owed. */
  totalCents: Cents;
}

export function sortAccounts(accounts: Account[]): Account[] {
  return [...accounts].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
}

/**
 * Custom groups come first, in their saved order (empty ones included, so they can be filled).
 * Ungrouped accounts are shown under their type's family, in a fixed predictable order.
 */
export function buildAccountSections(accounts: Account[], groups: AccountGroup[], transactions: Transaction[]): AccountSection[] {
  const active = sortAccounts(accounts.filter((a) => !a.archived));
  const liveGroups = [...groups].filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const groupIds = new Set(liveGroups.map((g) => g.id));
  const total = (list: Account[]) =>
    list.filter(hasKnownBalance).reduce((sum, a) => sum + (isLiability(a) ? -1 : 1) * currentBalance(a, transactions), 0);

  const sections: AccountSection[] = liveGroups.map((g) => {
    const list = active.filter((a) => a.groupId === g.id);
    return { key: `group:${g.id}`, title: g.name, groupId: g.id, accounts: list, totalCents: total(list) };
  });
  for (const family of FAMILY_ORDER) {
    const list = active.filter((a) => !(a.groupId && groupIds.has(a.groupId)) && typeInfo(a.type).family === family);
    if (list.length) sections.push({ key: `family:${family}`, title: FAMILY_LABELS[family], groupId: null, accounts: list, totalCents: total(list) });
  }
  return sections;
}

export type BalanceFreshness = 'unknown' | 'fresh' | 'stale';

export interface AccountSummary {
  account: Account;
  typeLabel: string;
  liability: boolean;
  balanceKnown: boolean;
  balanceCents: Cents;
  /** For cash accounts: balance less pending items. */
  availableCents: Cents | null;
  pendingCents: Cents;
  /** For cards and credit lines with a limit. */
  creditAvailableCents: Cents | null;
  /** 0–1 share of the credit limit in use. */
  creditUsed: number | null;
  lastConfirmed: string;
  ageDays: number;
  freshness: BalanceFreshness;
  purposeLabel: string | null;
  spendable: boolean;
  /** Spending-type account that was left out of "available to spend" on purpose. */
  excluded: boolean;
  needsSetup: boolean;
  /** Plain-language list of what is still missing. */
  missing: string[];
}

export function accountSummary(account: Account, transactions: Transaction[], today: string): AccountSummary {
  const info = typeInfo(account.type);
  const liability = isLiability(account);
  const balanceKnown = hasKnownBalance(account);
  const own = transactions.filter((t) => touchesAccount(t, account.id));
  const balanceCents = balanceKnown ? currentBalance(account, own) : 0;
  const credit = balanceKnown ? creditAvailable(account, own) : null;
  const missing: string[] = [];
  if (!balanceKnown) missing.push('the balance');
  if (info.fields.includes('creditLimitCents') && account.type !== 'bnpl' && account.creditLimitCents == null) missing.push('the credit limit');
  if (liability && info.fields.includes('minimumPaymentCents') && account.minimumPaymentCents == null) missing.push('the minimum payment');
  return {
    account,
    typeLabel: account.type === 'custom' ? 'Custom' : info.label,
    liability,
    balanceKnown,
    balanceCents,
    availableCents: !liability && balanceKnown ? availableBalance(account, own) : null,
    pendingCents: pendingOutflow(account, own),
    creditAvailableCents: credit,
    creditUsed: credit !== null && account.creditLimitCents ? Math.min(1, Math.max(0, balanceCents / account.creditLimitCents)) : null,
    lastConfirmed: lastConfirmed(account),
    ageDays: balanceKnown ? balanceAgeDays(account, today) : 0,
    freshness: !balanceKnown ? 'unknown' : isBalanceStale(account, today) ? 'stale' : 'fresh',
    purposeLabel: account.purpose ? PURPOSE_LABELS[account.purpose] : null,
    spendable: isSpendable(account),
    excluded: ['checking', 'cash'].includes(account.type) && Boolean(account.excludeFromAvailable),
    needsSetup: Boolean(account.draft) || !balanceKnown,
    missing,
  };
}

export interface LedgerRow {
  transaction: Transaction;
  /** Signed change to this account's shown balance. */
  changeCents: Cents;
  /** Shown balance after this entry (null for pending entries and those before the start date). */
  runningCents: Cents | null;
  counted: boolean;
  /** The other account in a transfer, if any. */
  otherAccountId: string | null;
  direction: 'in' | 'out' | 'adjust';
}

/**
 * Every entry that touches the account, newest first, with a running balance.
 * Entries dated before the start date are listed (they are history) but not counted.
 */
export function accountLedger(account: Account, transactions: Transaction[], effect: (tx: Transaction, account: Account) => Cents): LedgerRow[] {
  const own = transactions
    .filter((t) => !t.archived && touchesAccount(t, account.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let running = account.openingBalanceCents ?? 0;
  const rows = own.map((tx): LedgerRow => {
    const change = effect(tx, account);
    const counted = hasKnownBalance(account) && tx.status === 'cleared' && tx.date >= account.openingDate;
    if (counted) running += change;
    const other = tx.kind === 'transfer' ? (tx.accountId === account.id ? tx.transferAccountId ?? null : tx.accountId ?? null) : null;
    const held = isLiability(account) ? -change : change;
    return { transaction: tx, changeCents: change, runningCents: counted ? running : null, counted, otherAccountId: other, direction: tx.kind === 'adjustment' ? 'adjust' : held >= 0 ? 'in' : 'out' };
  });
  return rows.reverse();
}

/** Transactions with no account. Shown as a gentle note so they can be linked later. */
export function unlinkedTransactions(transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => !t.archived && !t.accountId);
}
