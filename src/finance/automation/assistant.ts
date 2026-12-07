import type { Category, InsightState, Transaction } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { active, type FinanceData } from '../data';
import { normalizeMerchant, reviewInbox, reviewReasons, suggestCategory, suggestRules, type RuleSuggestion } from '../spending';
import { subscriptionForTransaction } from '../subscriptions';

/**
 * Help with transactions: entries that need a decision, possible duplicates and charges that look
 * regular. Everything here is a suggestion. Merging, new rules and new subscriptions are only made
 * after you confirm them.
 */

// ---------------------------------------------------------------- possible duplicates

export interface DuplicatePair {
  key: string;
  first: Transaction;
  second: Transaction;
  reason: string;
}

export const duplicateKey = (a: Pick<Transaction, 'id' | 'date'>, b: Pick<Transaction, 'id' | 'date'>) => {
  const [x, y] = [a, b].sort((p, q) => p.date.localeCompare(q.date) || p.id.localeCompare(q.id));
  return `possible_duplicate:${x.id}:${y.id}`;
};

/**
 * Spending entries with the same merchant, the same amount and the same account within three days.
 * They may both be right (two coffees), so they are only ever shown as possible duplicates.
 */
export function duplicatePairs(transactions: Transaction[], today: ISODate, days = 45, dismissed: InsightState[] = []): DuplicatePair[] {
  const hidden = new Set(dismissed.filter((s) => !s.archived && (s.status === 'dismissed' || s.status === 'confirmed')).map((s) => s.insightKey));
  const recent = active(transactions).filter((t) => (t.kind === 'expense' || t.kind === 'income') && t.date >= addDays(today, -days) && t.date <= today && !t.splitGroupId);
  const out: DuplicatePair[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i];
      const b = recent[j];
      if (a.kind !== b.kind || a.amountCents !== b.amountCents || (a.accountId ?? '') !== (b.accountId ?? '')) continue;
      if (Math.abs(daysBetween(a.date, b.date)) > 3) continue;
      const na = normalizeMerchant(a.description);
      if (!na || na !== normalizeMerchant(b.description)) continue;
      const key = duplicateKey(a, b);
      if (seen.has(key) || hidden.has(key)) continue;
      seen.add(key);
      const [first, second] = [a, b].sort((p, q) => p.date.localeCompare(q.date) || p.id.localeCompare(q.id));
      out.push({ key, first, second, reason: a.date === b.date ? 'Same merchant, amount, account and date.' : 'Same merchant, amount and account within three days.' });
    }
  }
  return out.sort((x, y) => y.second.date.localeCompare(x.second.date));
}

// ---------------------------------------------------------------- regular charges

export interface RecurringCandidate {
  key: string;
  merchant: string;
  /** Typical amount (the median). */
  amountCents: Cents;
  every: 'weekly' | 'monthly' | 'yearly';
  count: number;
  lastDate: ISODate;
  nextDate: ISODate;
  accountId: string | null;
  categoryId: string | null;
  transactionIds: string[];
  /** Same amount every time (otherwise it varies a little). */
  steady: boolean;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/**
 * Merchants charged at a regular rhythm (about weekly, monthly or yearly) for about the same
 * amount, that are not yet tracked as a subscription or bill. At least three charges are needed.
 */
export function recurringCandidates(data: FinanceData, today: ISODate, dismissedKeys: string[] = []): RecurringCandidate[] {
  const hidden = new Set(dismissedKeys);
  const tracked = new Set<string>();
  for (const s of active(data.subscriptions)) tracked.add(normalizeMerchant(s.name));
  for (const b of active(data.bills)) tracked.add(normalizeMerchant(b.name));
  const groups = new Map<string, Transaction[]>();
  for (const t of active(data.transactions)) {
    if (t.kind !== 'expense' || t.linkedTable || t.splitGroupId || t.date > today || t.date < addDays(today, -400)) continue;
    if (subscriptionForTransaction(data.subscriptions.filter((s) => !s.archived), t)) continue;
    const key = normalizeMerchant(t.description);
    if (key.length < 3 || tracked.has(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: RecurringCandidate[] = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((t, i) => daysBetween(sorted[i].date, t.date)).filter((g) => g > 0);
    if (gaps.length < 2) continue;
    const gap = median(gaps);
    const every = gap >= 6 && gap <= 8 ? 'weekly' : gap >= 26 && gap <= 35 ? 'monthly' : gap >= 355 && gap <= 375 ? 'yearly' : null;
    if (!every) continue;
    // Most gaps must fit the rhythm, and amounts must stay within 10% of the typical amount.
    const fits = gaps.filter((g) => Math.abs(g - gap) <= Math.max(3, gap * 0.15)).length / gaps.length;
    const amounts = sorted.map((t) => t.amountCents);
    const typical = median(amounts);
    const close = amounts.every((a) => Math.abs(a - typical) <= Math.max(100, typical * 0.1));
    if (fits < 0.75 || !close) continue;
    const last = sorted[sorted.length - 1];
    if (daysBetween(last.date, today) > gap * 2 + 7) continue; // stopped a while ago
    const id = `recurring:${key}`;
    if (hidden.has(id)) continue;
    out.push({
      key: id, merchant: last.description.trim(), amountCents: typical, every, count: sorted.length, lastDate: last.date, nextDate: addDays(last.date, every === 'weekly' ? 7 : every === 'monthly' ? 30 : 365),
      accountId: last.accountId ?? null, categoryId: last.categoryId ?? null, transactionIds: sorted.map((t) => t.id), steady: amounts.every((a) => a === typical),
    });
  }
  return out.sort((a, b) => b.count - a.count || a.merchant.localeCompare(b.merchant));
}

// ---------------------------------------------------------------- entries that need a decision

export type Certainty = 'rule' | 'history' | 'none';

export interface UncertainEntry {
  transaction: Transaction;
  reasons: string[];
  suggestion: { categoryId: string; subcategoryId: string | null; from: 'rule' | 'history'; ruleId?: string } | null;
  certainty: Certainty;
}

const REASON_TEXT: Record<string, string> = {
  imported: 'Imported: check the details', 'no-category': 'No category yet', 'no-account': 'No account yet', flagged: 'You marked it to finish later',
};

/** The transaction inbox: entries without a category or account, imported entries and ones you flagged, each with a suggestion when one can be made. */
export function uncertainEntries(data: FinanceData): UncertainEntry[] {
  const rules = data.categoryRules.filter((r) => !r.archived);
  return reviewInbox(data.transactions).map((t) => {
    const s = t.kind === 'expense' ? suggestCategory(t.description, data.transactions.filter((x) => x.id !== t.id), rules, t) : null;
    return {
      transaction: t, reasons: reviewReasons(t).map((r) => REASON_TEXT[r] ?? r),
      suggestion: s ? { categoryId: s.categoryId, subcategoryId: s.subcategoryId, from: s.from, ruleId: s.ruleId } : null,
      certainty: s?.from ?? 'none',
    };
  });
}

/** Rules worth suggesting from what you already categorized (never made without your approval). */
export function ruleSuggestions(data: FinanceData, dismissed: string[]): RuleSuggestion[] {
  return suggestRules(data.transactions, data.categoryRules, dismissed);
}

/** Entries an approved rule would fill in right now (no category yet, in the inbox). */
export function ruleMatchesNow(data: FinanceData): Array<{ transaction: Transaction; categoryId: string; subcategoryId: string | null; ruleId: string }> {
  return uncertainEntries(data)
    .filter((u) => u.suggestion?.from === 'rule' && !u.transaction.categoryId && u.transaction.kind === 'expense')
    .map((u) => ({ transaction: u.transaction, categoryId: u.suggestion!.categoryId, subcategoryId: u.suggestion!.subcategoryId, ruleId: u.suggestion!.ruleId! }));
}

export function categoryName(categories: Category[], id: string | null | undefined): string {
  return categories.find((c) => c.id === id)?.name ?? 'No category';
}
