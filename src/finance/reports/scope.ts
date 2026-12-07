import type { ReportConfig } from '../../db/settings';
import type { Account, Transaction } from '../../db/types';
import type { ISODate } from '../../lib/dates';
import { sumCents, type Cents } from '../../lib/money';
import { mapById } from '../spending';
import { active, type FinanceData } from '../data';
import { isPaymentEntry } from '../debtMath';
import { isLiability } from '../ledger';
import { CONTRIBUTION_KINDS, WITHDRAWAL_KINDS, entryKind } from '../savingsMath';
import { spendingRows, type SpendingRow } from '../spending';

/** Which accounts and categories a report covers. */
export interface ReportScope {
  /** Accounts included (null = every account not excluded). */
  accounts: Set<string> | null;
  excluded: Set<string>;
  /** Categories included in spending figures (null = all). */
  categories: Set<string> | null;
}

export const FULL_SCOPE: ReportScope = { accounts: null, excluded: new Set(), categories: null };

export function scopeFrom(config: Pick<ReportConfig, 'accountIds' | 'excludedAccounts' | 'categoryIds'>): ReportScope {
  return {
    accounts: config.accountIds.length ? new Set(config.accountIds) : null,
    excluded: new Set(config.excludedAccounts),
    categories: config.categoryIds.length ? new Set(config.categoryIds) : null,
  };
}

export const isFullScope = (s: ReportScope) => !s.accounts && s.excluded.size === 0 && !s.categories;

/** Entries with no account are kept unless the report is limited to chosen accounts. */
export function accountInScope(accountId: string | null | undefined, scope: ReportScope): boolean {
  if (!accountId) return !scope.accounts;
  if (scope.excluded.has(accountId)) return false;
  return !scope.accounts || scope.accounts.has(accountId);
}

export function accountsInScope(data: Pick<FinanceData, 'accounts'>, scope: ReportScope): Account[] {
  return active(data.accounts).filter((a) => accountInScope(a.id, scope));
}

/** Purchases and refunds in the range, limited to the scope (refunds are negative). */
export function scopedSpending(data: FinanceData, from: ISODate, to: ISODate, scope: ReportScope): SpendingRow[] {
  return spendingRows(data.transactions, data.categories, from, to).filter((r) => accountInScope(r.tx.accountId, scope) && (!scope.categories || (r.categoryId != null && scope.categories.has(r.categoryId))));
}

/**
 * Where money went in a range, with each kind of movement kept apart so nothing is counted twice:
 * - spending: purchases less refunds (the interest part of a debt payment counts; its principal does not);
 * - cash outflows: everything that left your cash accounts (purchases paid from them, debt payments,
 *   bill payments), whatever it was for;
 * - internal transfers: moves between your own cash and savings accounts (not spending, not saving);
 * - debt principal: the part of debt payments that lowered what you owe;
 * - savings contributions: money added to goals (moves between goals are left out).
 */
export interface MoneyFlows {
  spendingCents: Cents;
  refundsCents: Cents;
  cashOutflowsCents: Cents;
  internalTransfersCents: Cents;
  debtPrincipalCents: Cents;
  debtInterestCents: Cents;
  savingsContributionsCents: Cents;
  savingsWithdrawalsCents: Cents;
  /** Transactions behind each figure, for drill-down. */
  ids: Record<'spending' | 'cashOut' | 'transfers' | 'debtPrincipal' | 'savings', string[]>;
}

export function moneyFlows(data: FinanceData, from: ISODate, to: ISODate, scope: ReportScope = FULL_SCOPE): MoneyFlows {
  const accounts = mapById(data.accounts);
  const rows = scopedSpending(data, from, to, scope);
  const inRange = (d: ISODate) => d >= from && d <= to;
  const txs = data.transactions.filter((t) => !t.archived && inRange(t.date));
  const isCash = (id: string | null | undefined) => Boolean(id) && !isLiability(accounts.get(id!)) && accounts.has(id!);
  const debtTxIds = new Set(data.debtPayments.filter((p) => !p.archived && p.transactionId).map((p) => p.transactionId!));

  const cashOut: Transaction[] = [];
  const transfers: Transaction[] = [];
  const principalTx: Transaction[] = [];
  for (const t of txs) {
    if (!accountInScope(t.accountId, scope)) continue;
    const fromCash = isCash(t.accountId);
    if (t.kind === 'expense' && fromCash) cashOut.push(t);
    if (t.kind === 'transfer') {
      const target = t.transferAccountId ? accounts.get(t.transferAccountId) : undefined;
      if (fromCash && target && !isLiability(target)) transfers.push(t);
      else if (fromCash) cashOut.push(t);
      // Repayments of a card or loan account that no debt entry already records.
      if (target && isLiability(target) && !debtTxIds.has(t.id)) principalTx.push(t);
    }
    if (t.linkedTable === 'debts' && t.kind === 'expense' && !debtTxIds.has(t.id)) principalTx.push(t);
  }

  let debtPrincipal = 0;
  let debtInterest = 0;
  for (const p of data.debtPayments) {
    if (p.archived || !inRange(p.date) || !isPaymentEntry(p)) continue;
    if (p.accountId && !accountInScope(p.accountId, scope)) continue;
    const interest = (p.interestCents ?? 0) + (p.feeCents ?? 0);
    debtInterest += interest;
    debtPrincipal += p.principalCents ?? Math.max(0, p.amountCents - interest);
  }
  for (const t of principalTx) {
    const i = Math.min(t.amountCents, Math.max(0, t.interestCents ?? 0));
    debtInterest += i;
    debtPrincipal += t.amountCents - i;
  }

  let saved = 0;
  let withdrawn = 0;
  const savingIds: string[] = [];
  for (const c of data.goalContributions) {
    if (c.archived || !inRange(c.date)) continue;
    const kind = entryKind(c);
    // Moves between goals change which goal holds the money, not how much is saved.
    if (kind === 'reallocation_in' || kind === 'reallocation_out') continue;
    if (CONTRIBUTION_KINDS.has(kind)) { saved += c.amountCents; savingIds.push(c.id); } else if (WITHDRAWAL_KINDS.has(kind)) withdrawn += c.amountCents;
  }

  return {
    spendingCents: sumCents(rows.map((r) => r.amount)),
    refundsCents: -sumCents(rows.filter((r) => r.amount < 0).map((r) => r.amount)),
    cashOutflowsCents: sumCents(cashOut.map((t) => t.amountCents)),
    internalTransfersCents: sumCents(transfers.map((t) => t.amountCents)),
    debtPrincipalCents: debtPrincipal,
    debtInterestCents: debtInterest,
    savingsContributionsCents: saved,
    savingsWithdrawalsCents: withdrawn,
    ids: { spending: rows.map((r) => r.tx.id), cashOut: cashOut.map((t) => t.id), transfers: transfers.map((t) => t.id), debtPrincipal: principalTx.map((t) => t.id), savings: savingIds },
  };
}
