import type { Account } from '../db/types';
import { sumCents, type Cents } from '../lib/money';
import { typeInfo } from './accountTypes';
import type { FinanceData } from './data';
import { balanceAt, creditAvailable, currentBalance, hasKnownBalance, isLiability } from './ledger';
import { addMonthsToKey, monthRange, type MonthKey } from './period';

export interface NetWorthSummary {
  assets: Cents;
  liabilities: Cents;
  net: Cents;
  /** Checking, savings and cash: money you can reach quickly. */
  liquid: Cents;
  investments: Cents;
  retirement: Cents;
  otherAssets: Cents;
  /** Unused credit. Never part of net worth: it is borrowing power, not money you have. */
  creditAvailable: Cents | null;
  /** Active accounts left out because their balance is not entered yet. */
  unknownCount: number;
  accountCount: number;
}

function counts(account: Account): boolean {
  return !account.archived && account.includeInNetWorth !== false && hasKnownBalance(account);
}

/** Total assets minus total liabilities, worked out from the ledger. */
export function computeNetWorth(data: Pick<FinanceData, 'accounts' | 'transactions'>): NetWorthSummary {
  const live = data.accounts.filter((a) => !a.archived);
  const included = live.filter(counts);
  const balances = included.map((a) => ({ a, balance: currentBalance(a, data.transactions) }));
  const assets = balances.filter((b) => !isLiability(b.a));
  const sumOf = (rows: typeof balances) => sumCents(rows.map((r) => r.balance));
  const family = (f: string) => assets.filter((b) => typeInfo(b.a.type).family === f);
  const liquid = sumOf([...family('everyday'), ...family('savings')]);
  const investments = sumOf(assets.filter((b) => b.a.type === 'investment'));
  const retirement = sumOf(assets.filter((b) => b.a.type === 'retirement'));
  const assetTotal = sumOf(assets);
  const liabilities = sumOf(balances.filter((b) => isLiability(b.a)));
  const credit = live.map((a) => creditAvailable(a, data.transactions)).filter((c): c is Cents => c !== null);
  return {
    assets: assetTotal,
    liabilities,
    net: assetTotal - liabilities,
    liquid,
    investments,
    retirement,
    otherAssets: assetTotal - liquid - investments - retirement,
    creditAvailable: credit.length ? sumCents(credit.map((c) => Math.max(0, c))) : null,
    unknownCount: live.filter((a) => !hasKnownBalance(a)).length,
    accountCount: included.length,
  };
}

export interface NetWorthPoint {
  month: MonthKey;
  /** Last day of the month, or today for the current month. */
  date: string;
  assets: Cents;
  liabilities: Cents;
  net: Cents;
  /** Accounts that existed (were opened and not yet archived) on that date. */
  accounts: number;
}

/**
 * Net worth at the end of each month, recalculated from the ledger, so it stays correct when
 * older entries are corrected. Archived accounts count for the months before they were archived.
 */
export function netWorthHistory(data: Pick<FinanceData, 'accounts' | 'transactions'>, endMonth: MonthKey, today: string, months = 12): NetWorthPoint[] {
  const points: NetWorthPoint[] = [];
  const candidates = data.accounts.filter((a) => a.includeInNetWorth !== false && hasKnownBalance(a));
  for (let i = months - 1; i >= 0; i--) {
    const month = addMonthsToKey(endMonth, -i);
    const end = monthRange(month).end;
    const date = end > today ? today : end;
    if (month > today.slice(0, 7)) continue;
    let assets = 0;
    let liabilities = 0;
    let accounts = 0;
    for (const account of candidates) {
      if (account.openingDate > date) continue;
      if (account.archived && account.archivedAt && account.archivedAt.slice(0, 10) <= date) continue;
      const balance = balanceAt(account, data.transactions, date);
      if (isLiability(account)) liabilities += balance;
      else assets += balance;
      accounts += 1;
    }
    points.push({ month, date, assets, liabilities, net: assets - liabilities, accounts });
  }
  return points;
}
