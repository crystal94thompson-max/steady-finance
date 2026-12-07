import type { BudgetAdjustment, Category, CategoryRule, IncomeSource, PurchaseIdea, SpendingChallenge, Transaction } from '../db/types';
import { addDays, daysBetween, today as todayISO, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { nthOccurrence } from '../lib/recurrence';
import { monthRange, weekStart } from './period';
import { incomeSchedule, paysPerYear } from './income';
import { spendingAmount } from './ledger';

/**
 * Spending tracker and category budgets. Everything here is a pure calculation over the one
 * shared transaction ledger, so the Spending page, Dashboard and Reports always agree.
 *
 * What counts as spending (see also finance/ledger.ts):
 *  - purchases ('expense') add; refunds subtract from the category of the purchase they refund,
 *  - transfers between your accounts, card and loan repayments and savings transfers are never
 *    purchases (they are kind 'transfer'),
 *  - a payment linked to a bill, subscription or debt is still counted once, in its category;
 *    nothing is added for the bill or subscription itself, so nothing is counted twice,
 *  - for debt payments, only the interest part is a cost; the principal pays down what is owed.
 */

// ---------------------------------------------------------------- categories

export interface CategoryNode {
  category: Category;
  children: Category[];
}

const byOrder = (a: Category, b: Category) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);

/** Spending categories as a tree (main categories with their subcategories), in the person's order. */
export function categoryTree(categories: Category[], options: { includeArchived?: boolean; kind?: Category['kind'] } = {}): CategoryNode[] {
  const kind = options.kind ?? 'expense';
  const visible = categories.filter((c) => c.kind === kind && (options.includeArchived || !c.archived));
  const ids = new Set(visible.map((c) => c.id));
  const tops = visible.filter((c) => !c.parentId || !ids.has(c.parentId)).sort(byOrder);
  return tops.map((category) => ({ category, children: visible.filter((c) => c.parentId === category.id).sort(byOrder) }));
}

/** The main category and subcategory a transaction belongs to (a refund uses the purchase's category when it has none). */
export function categoryOf(tx: Transaction, categoriesById: Map<string, Category>, txById?: Map<string, Transaction>): { categoryId: string | null; subcategoryId: string | null } {
  let categoryId = tx.categoryId ?? null;
  let subcategoryId = tx.subcategoryId ?? null;
  if (!categoryId && tx.refundOfId && txById) {
    const original = txById.get(tx.refundOfId);
    if (original) {
      categoryId = original.categoryId ?? null;
      subcategoryId = original.subcategoryId ?? null;
    }
  }
  const cat = categoryId ? categoriesById.get(categoryId) : undefined;
  if (cat?.parentId && categoriesById.has(cat.parentId)) {
    subcategoryId = subcategoryId ?? cat.id;
    categoryId = cat.parentId;
  }
  return { categoryId, subcategoryId };
}

export function mapById<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.id, r]));
}

// ---------------------------------------------------------------- budget periods

export interface Period {
  start: ISODate;
  end: ISODate;
}

export interface PeriodContext {
  weekStartsOn: 0 | 1;
  incomeSources: IncomeSource[];
}

/** The paycheck that starts each "paycheck" budget period: the chosen one, else the first active one. */
export function paycheckSource(category: Pick<Category, 'budgetIncomeSourceId'>, incomeSources: IncomeSource[]): IncomeSource | undefined {
  const active = incomeSources.filter((s) => !s.archived && s.frequency !== 'once' && incomeSchedule(s) !== null);
  return active.find((s) => s.id === category.budgetIncomeSourceId) ?? active.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
}

/** The budget period of a category that contains `date`. Paycheck periods fall back to monthly when there is no paycheck. */
export function periodFor(category: Pick<Category, 'budgetPeriod' | 'budgetEveryDays' | 'budgetStart' | 'budgetIncomeSourceId' | 'createdAt'>, date: ISODate, ctx: PeriodContext): Period {
  switch (category.budgetPeriod ?? 'monthly') {
    case 'weekly': {
      const start = weekStart(date, ctx.weekStartsOn);
      return { start, end: addDays(start, 6) };
    }
    case 'custom': {
      const every = Math.max(1, Math.floor(category.budgetEveryDays ?? 30));
      const anchor = category.budgetStart || category.createdAt.slice(0, 10);
      const k = Math.floor(daysBetween(anchor, date) / every);
      const start = addDays(anchor, k * every);
      return { start, end: addDays(start, every - 1) };
    }
    case 'paycheck': {
      const source = paycheckSource(category, ctx.incomeSources);
      if (!source) return monthRange(date.slice(0, 7));
      const schedule = incomeSchedule(source)!;
      let n = 0;
      // Step to the payday on or before `date`, then the period runs to the day before the next payday.
      while (nthOccurrence(source.nextPayDate, schedule, n) > date && n > -2000) n -= 1;
      while (nthOccurrence(source.nextPayDate, schedule, n + 1) <= date && n < 2000) n += 1;
      const start = nthOccurrence(source.nextPayDate, schedule, n);
      return { start, end: addDays(nthOccurrence(source.nextPayDate, schedule, n + 1), -1) };
    }
    default:
      return monthRange(date.slice(0, 7));
  }
}

export function periodDays(period: Period): number {
  return daysBetween(period.start, period.end) + 1;
}

/** How a period is described: "This month", "Dec 1 – Dec 7"… (the caller formats dates). */
export const PERIOD_LABELS: Record<NonNullable<Category['budgetPeriod']>, string> = {
  weekly: 'week', paycheck: 'paycheck', monthly: 'month', custom: 'period',
};

/** A budget expressed per month, for monthly views and safe-to-spend. */
export function monthlyBudgetEquivalent(category: Category, ctx: Pick<PeriodContext, 'incomeSources'>): Cents {
  const amount = category.budgetCents ?? category.monthlyBudgetCents ?? 0;
  if (!amount) return 0;
  switch (category.budgetPeriod ?? 'monthly') {
    case 'weekly': return Math.round((amount * 52) / 12);
    case 'custom': return Math.round((amount * 365.25) / 12 / Math.max(1, category.budgetEveryDays ?? 30));
    case 'paycheck': {
      const source = paycheckSource(category, ctx.incomeSources);
      if (!source) return amount;
      return Math.round((amount * paysPerYear(source)) / 12);
    }
    default: return amount;
  }
}

export function budgetAmount(category: Category): Cents {
  return category.budgetCents ?? category.monthlyBudgetCents ?? 0;
}

export function hasBudget(category: Category): boolean {
  return budgetAmount(category) > 0;
}

// ---------------------------------------------------------------- spending in a range

export type SpendingSource = 'everyday' | 'bill' | 'subscription' | 'debt';

export function spendingSource(tx: Transaction): SpendingSource {
  if (tx.linkedTable === 'bills') return 'bill';
  if (tx.linkedTable === 'subscriptions') return 'subscription';
  if (tx.linkedTable === 'debts') return 'debt';
  return 'everyday';
}

/** One purchase or refund, with its category worked out and its signed amount (refunds negative). */
export interface SpendingRow {
  tx: Transaction;
  amount: Cents;
  categoryId: string | null;
  subcategoryId: string | null;
  pending: boolean;
  source: SpendingSource;
  necessity: 'essential' | 'discretionary' | null;
  planned: 'planned' | 'unplanned' | null;
}

/**
 * Purchases and refunds in [from, to]. Transfers, income, interest and adjustments are left out.
 * A debt payment recorded as money out counts only its interest part (the principal is not a purchase).
 */
export function spendingRows(transactions: Transaction[], categories: Category[], from: ISODate, to: ISODate): SpendingRow[] {
  const cats = mapById(categories);
  const txById = mapById(transactions);
  const rows: SpendingRow[] = [];
  for (const tx of transactions) {
    if (tx.archived || tx.date < from || tx.date > to) continue;
    if (tx.kind !== 'expense' && tx.kind !== 'refund') continue;
    let amount = spendingAmount(tx);
    if (tx.linkedTable === 'debts') amount = Math.min(amount, tx.interestCents ?? 0);
    if (amount === 0) continue;
    const { categoryId, subcategoryId } = categoryOf(tx, cats, txById);
    const category = categoryId ? cats.get(categoryId) : undefined;
    const source = spendingSource(tx);
    rows.push({
      tx, amount, categoryId, subcategoryId, pending: tx.status === 'pending', source,
      necessity: tx.necessity ?? (category?.isEssential ? 'essential' : null),
      planned: tx.planned ?? (source === 'bill' || source === 'subscription' ? 'planned' : null),
    });
  }
  return rows;
}

export interface Totals {
  cleared: Cents;
  pending: Cents;
  total: Cents;
}

export function totalsOf(rows: SpendingRow[]): Totals {
  const cleared = sumCents(rows.filter((r) => !r.pending).map((r) => r.amount));
  const pending = sumCents(rows.filter((r) => r.pending).map((r) => r.amount));
  return { cleared, pending, total: cleared + pending };
}

// ---------------------------------------------------------------- budgets

export type BudgetLevel = 'none' | 'ok' | 'warn' | 'over';

export interface BudgetStatus {
  category: Category;
  period: Period;
  /** The budget set for the period. */
  baseCents: Cents;
  /** Unused budget carried from earlier periods (rollover only). */
  rolloverCents: Cents;
  /** Moved in (+) or out (−) for this period. */
  adjustmentsCents: Cents;
  budgetedCents: Cents;
  actualCents: Cents;
  pendingCents: Cents;
  remainingCents: Cents;
  /** (actual + pending) ÷ budgeted; 0 when there is no budget. */
  usedFraction: number;
  /** Estimate for the end of the period at the current pace (current period only). */
  projectedCents: Cents;
  projectedIsEstimate: boolean;
  daysLeft: number;
  warnAtBps: number;
  level: BudgetLevel;
}

export interface BudgetInput {
  transactions: Transaction[];
  categories: Category[];
  budgetAdjustments: BudgetAdjustment[];
  incomeSources: IncomeSource[];
}

export interface BudgetOptions {
  today?: ISODate;
  weekStartsOn: 0 | 1;
  /** Default warning level in basis points. */
  warnAtBps: number;
}

function spentIn(rows: SpendingRow[], categoryId: string, period: Period): { actual: Cents; pending: Cents } {
  let actual = 0;
  let pending = 0;
  for (const r of rows) {
    if (r.categoryId !== categoryId || r.tx.date < period.start || r.tx.date > period.end) continue;
    if (r.pending) pending += r.amount;
    else actual += r.amount;
  }
  return { actual, pending };
}

function adjustmentsIn(adjustments: BudgetAdjustment[], categoryId: string, period: Period): Cents {
  let total = 0;
  for (const a of adjustments) {
    if (a.archived || a.periodDate < period.start || a.periodDate > period.end) continue;
    if (a.toCategoryId === categoryId) total += a.amountCents;
    if (a.fromCategoryId === categoryId) total -= a.amountCents;
  }
  return total;
}

/**
 * Budget status for one main category in the period containing `date`. With rollover, unused
 * budget from each earlier period (since the budget started) is carried forward; spending more
 * than planned is never carried as a debt into the next period.
 */
export function budgetStatus(category: Category, input: BudgetInput, options: BudgetOptions, date: ISODate = options.today ?? todayISO(), rows?: SpendingRow[]): BudgetStatus {
  const ctx: PeriodContext = { weekStartsOn: options.weekStartsOn, incomeSources: input.incomeSources };
  const today = options.today ?? todayISO();
  const period = periodFor(category, date, ctx);
  const base = budgetAmount(category);
  const allRows = rows ?? spendingRows(input.transactions, input.categories, '0000-01-01', '9999-12-31');

  let rollover = 0;
  if (category.rollover && base > 0) {
    const firstDay = category.budgetStart || category.createdAt.slice(0, 10);
    const earlier: Period[] = [];
    let p = periodFor(category, addDays(period.start, -1), ctx);
    while (p.end >= firstDay && earlier.length < 120) {
      earlier.unshift(p);
      p = periodFor(category, addDays(p.start, -1), ctx);
    }
    for (const prev of earlier) {
      const spent = spentIn(allRows, category.id, prev);
      const budgeted = base + rollover + adjustmentsIn(input.budgetAdjustments, category.id, prev);
      rollover = Math.max(0, budgeted - spent.actual - spent.pending);
    }
  }

  const adjustments = adjustmentsIn(input.budgetAdjustments, category.id, period);
  const budgeted = base + rollover + adjustments;
  const { actual, pending } = spentIn(allRows, category.id, period);
  const used = actual + pending;
  const isCurrent = today >= period.start && today <= period.end;
  const elapsed = isCurrent ? daysBetween(period.start, today) + 1 : periodDays(period);
  const projected = Math.max(0, isCurrent ? Math.round((used / elapsed) * periodDays(period)) : used);
  const warnAtBps = category.warnAtBps ?? options.warnAtBps;
  const usedFraction = budgeted > 0 ? Math.max(0, used) / budgeted : 0;
  const level: BudgetLevel = budgeted <= 0 ? (used > 0 && base > 0 ? 'over' : 'none') : used > budgeted ? 'over' : usedFraction * 10_000 >= warnAtBps ? 'warn' : 'ok';
  return {
    category, period, baseCents: base, rolloverCents: rollover, adjustmentsCents: adjustments, budgetedCents: budgeted, actualCents: actual, pendingCents: pending,
    remainingCents: budgeted - used, usedFraction, projectedCents: projected, projectedIsEstimate: isCurrent && elapsed < periodDays(period),
    daysLeft: isCurrent ? daysBetween(today, period.end) : 0, warnAtBps, level,
  };
}

/** Status of every main spending category that has a budget, in the person's order. */
export function budgetStatuses(input: BudgetInput, options: BudgetOptions, date?: ISODate): BudgetStatus[] {
  const rows = spendingRows(input.transactions, input.categories, '0000-01-01', '9999-12-31');
  return categoryTree(input.categories)
    .map((n) => n.category)
    .filter(hasBudget)
    .map((c) => budgetStatus(c, input, options, date, rows));
}

/** Plain, neutral wording for a budget's state. */
export function budgetMessage(status: BudgetStatus, money: (c: Cents) => string): string {
  if (status.level === 'none') return 'No budget set';
  if (status.remainingCents >= 0) return `${money(status.remainingCents)} left`;
  return `${money(-status.remainingCents)} more than planned`;
}

// ---------------------------------------------------------------- insights

export interface Bucket {
  key: string;
  cleared: Cents;
  pending: Cents;
}

function bucket(rows: SpendingRow[], keyOf: (r: SpendingRow) => string): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const r of rows) {
    const key = keyOf(r);
    const b = map.get(key) ?? { key, cleared: 0, pending: 0 };
    if (r.pending) b.pending += r.amount;
    else b.cleared += r.amount;
    map.set(key, b);
  }
  return [...map.values()];
}

export function byDay(rows: SpendingRow[]): Bucket[] {
  return bucket(rows, (r) => r.tx.date).sort((a, b) => a.key.localeCompare(b.key));
}

export function byWeek(rows: SpendingRow[], weekStartsOn: 0 | 1): Bucket[] {
  return bucket(rows, (r) => weekStart(r.tx.date, weekStartsOn)).sort((a, b) => a.key.localeCompare(b.key));
}

export function byMonth(rows: SpendingRow[]): Bucket[] {
  return bucket(rows, (r) => r.tx.date.slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key));
}

/** Totals by main category ('' = no category), largest first. */
export function byCategory(rows: SpendingRow[]): Bucket[] {
  return bucket(rows, (r) => r.categoryId ?? '').sort((a, b) => b.cleared + b.pending - (a.cleared + a.pending));
}

/** A merchant name reduced to what identifies it ("GROCERY MART #1234" → "grocery mart"). */
export function normalizeMerchant(text: string): string {
  return text
    .toLowerCase()
    .replace(/#\s*\d+/g, ' ')
    .replace(/\b(store|str|pos|purchase|debit|card)\b/g, ' ')
    .replace(/\d{3,}/g, ' ')
    .replace(/[^a-z0-9&' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Totals by merchant, largest first. The label is the most recent spelling used. */
export function byMerchant(rows: SpendingRow[]): Array<Bucket & { label: string; count: number }> {
  const labels = new Map<string, { label: string; date: string; count: number }>();
  for (const r of rows) {
    const key = normalizeMerchant(r.tx.description) || r.tx.description.toLowerCase();
    const seen = labels.get(key);
    if (!seen || r.tx.date > seen.date) labels.set(key, { label: r.tx.description, date: r.tx.date, count: (seen?.count ?? 0) + 1 });
    else seen.count += 1;
  }
  return bucket(rows, (r) => normalizeMerchant(r.tx.description) || r.tx.description.toLowerCase())
    .map((b) => ({ ...b, label: labels.get(b.key)?.label ?? b.key, count: labels.get(b.key)?.count ?? 0 }))
    .sort((a, b) => b.cleared + b.pending - (a.cleared + a.pending));
}

export function byNecessity(rows: SpendingRow[]): Record<'essential' | 'discretionary' | 'unset', Totals> {
  return {
    essential: totalsOf(rows.filter((r) => r.necessity === 'essential')),
    discretionary: totalsOf(rows.filter((r) => r.necessity === 'discretionary')),
    unset: totalsOf(rows.filter((r) => !r.necessity)),
  };
}

export function byPlanned(rows: SpendingRow[]): Record<'planned' | 'unplanned' | 'unset', Totals> {
  return {
    planned: totalsOf(rows.filter((r) => r.planned === 'planned')),
    unplanned: totalsOf(rows.filter((r) => r.planned === 'unplanned')),
    unset: totalsOf(rows.filter((r) => !r.planned)),
  };
}

export function bySource(rows: SpendingRow[]): Record<SpendingSource, Totals> {
  return {
    everyday: totalsOf(rows.filter((r) => r.source === 'everyday')),
    bill: totalsOf(rows.filter((r) => r.source === 'bill')),
    subscription: totalsOf(rows.filter((r) => r.source === 'subscription')),
    debt: totalsOf(rows.filter((r) => r.source === 'debt')),
  };
}

/** Average spending per day over the days of the range that have passed (pending included). */
export function averageDaily(rows: SpendingRow[], from: ISODate, to: ISODate, today: ISODate = todayISO()): Cents {
  const end = to < today ? to : today;
  if (end < from) return 0;
  return Math.round(totalsOf(rows).total / (daysBetween(from, end) + 1));
}

export interface PeriodComparison {
  current: Totals;
  previous: Totals;
  /** current.total − previous.total */
  changeCents: Cents;
  /** Change by main category ('' = no category), largest change first. */
  categories: Array<{ categoryId: string; current: Cents; previous: Cents; change: Cents }>;
}

export function comparePeriods(current: SpendingRow[], previous: SpendingRow[]): PeriodComparison {
  const a = totalsOf(current);
  const b = totalsOf(previous);
  const cur = new Map(byCategory(current).map((x) => [x.key, x.cleared + x.pending]));
  const prev = new Map(byCategory(previous).map((x) => [x.key, x.cleared + x.pending]));
  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const categories = [...keys].map((categoryId) => ({ categoryId, current: cur.get(categoryId) ?? 0, previous: prev.get(categoryId) ?? 0, change: (cur.get(categoryId) ?? 0) - (prev.get(categoryId) ?? 0) }))
    .sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
  return { current: a, previous: b, changeCents: a.total - b.total, categories };
}

/** The period of the same length just before [from, to]. */
export function previousRange(from: ISODate, to: ISODate): Period {
  const length = daysBetween(from, to) + 1;
  return { start: addDays(from, -length), end: addDays(from, -1) };
}

/**
 * Debt payments split into principal (paying down what is owed; not spending) and interest
 * (a cost), plus interest and fees charged directly to accounts.
 */
export function debtCosts(transactions: Transaction[], from: ISODate, to: ISODate): { principalCents: Cents; interestCents: Cents; chargedInterestCents: Cents } {
  let principal = 0;
  let interest = 0;
  let charged = 0;
  for (const tx of transactions) {
    if (tx.archived || tx.date < from || tx.date > to) continue;
    if (tx.kind === 'interest') charged += tx.amountCents;
    else if (tx.linkedTable === 'debts' && (tx.kind === 'expense' || tx.kind === 'transfer')) {
      const i = Math.min(tx.amountCents, Math.max(0, tx.interestCents ?? 0));
      interest += i;
      principal += tx.amountCents - i;
    }
  }
  return { principalCents: principal, interestCents: interest, chargedInterestCents: charged };
}

// ---------------------------------------------------------------- refunds and splits

/** How much of a purchase can still be refunded (its amount less refunds already recorded against it). */
export function refundableCents(original: Transaction, transactions: Transaction[]): Cents {
  const refunded = sumCents(transactions.filter((t) => !t.archived && t.kind === 'refund' && t.refundOfId === original.id).map((t) => t.amountCents));
  return Math.max(0, original.amountCents - refunded);
}

export function refundsOf(original: Transaction, transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => !t.archived && t.refundOfId === original.id);
}

export function splitParts(tx: Transaction, transactions: Transaction[]): Transaction[] {
  if (!tx.splitGroupId) return [tx];
  return transactions.filter((t) => !t.archived && t.splitGroupId === tx.splitGroupId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** A problem with a split, or null when the parts add up. */
export function splitProblem(totalCents: Cents, parts: Array<{ amountCents: Cents | null }>): string | null {
  if (parts.length < 2) return 'Add at least two parts.';
  if (parts.some((p) => p.amountCents === null || p.amountCents <= 0)) return 'Each part needs an amount greater than zero.';
  const sum = sumCents(parts.map((p) => p.amountCents));
  if (sum !== totalCents) return sum < totalCents ? `The parts add up to less than the total (${(totalCents - sum) / 100} left to assign).` : `The parts add up to more than the total (${(sum - totalCents) / 100} too much).`;
  return null;
}

// ---------------------------------------------------------------- suggestions and rules

/** The details of an entry a rule can look at besides the merchant name. */
export interface RuleContext {
  amountCents?: Cents | null;
  accountId?: string | null;
  notes?: string | null;
}

/** True when the rule has conditions besides the merchant name. */
export function ruleHasConditions(rule: Pick<CategoryRule, 'descriptionMatch' | 'minAmountCents' | 'maxAmountCents' | 'accountId'>): boolean {
  return Boolean(rule.descriptionMatch?.trim()) || rule.minAmountCents != null || rule.maxAmountCents != null || Boolean(rule.accountId);
}

/**
 * Does an approved rule apply? The merchant text must match (when set), and so must every other
 * condition that is set: text in the notes, an amount range and an account. Without the entry's
 * details, a rule with extra conditions never applies.
 */
export function ruleMatches(rule: Pick<CategoryRule, 'match' | 'matchType' | 'enabled' | 'archived'> & Partial<Pick<CategoryRule, 'descriptionMatch' | 'minAmountCents' | 'maxAmountCents' | 'accountId'>>, description: string, ctx?: RuleContext): boolean {
  if (!rule.enabled || rule.archived) return false;
  const match = (rule.match ?? '').toLowerCase().trim();
  const extra = ruleHasConditions(rule);
  if (!match && !extra) return false;
  if (match) {
    const text = description.toLowerCase().trim();
    const ok = rule.matchType === 'equals' ? text === match || normalizeMerchant(text) === normalizeMerchant(match) : text.includes(match) || normalizeMerchant(text).includes(normalizeMerchant(match));
    if (!ok) return false;
  }
  if (!extra) return true;
  if (!ctx) return false;
  if (rule.descriptionMatch?.trim()) {
    const want = rule.descriptionMatch.toLowerCase().trim();
    if (!`${description} ${ctx.notes ?? ''}`.toLowerCase().includes(want)) return false;
  }
  const amount = ctx.amountCents == null ? null : Math.abs(ctx.amountCents);
  if (rule.minAmountCents != null && (amount == null || amount < rule.minAmountCents)) return false;
  if (rule.maxAmountCents != null && (amount == null || amount > rule.maxAmountCents)) return false;
  if (rule.accountId && rule.accountId !== (ctx.accountId ?? null)) return false;
  return true;
}

/** The first approved rule that applies to an entry. */
export function ruleFor(description: string, rules: CategoryRule[], ctx?: RuleContext): CategoryRule | undefined {
  return rules.find((r) => ruleMatches(r, description, ctx));
}

/**
 * A category suggestion for a merchant: an approved rule first, otherwise the category most
 * recently used for the same merchant. Suggestions are only ever filled in, never forced.
 */
export function suggestCategory(description: string, transactions: Transaction[], rules: CategoryRule[], ctx?: RuleContext): { categoryId: string; subcategoryId: string | null; necessity: Transaction['necessity']; from: 'rule' | 'history'; ruleId?: string } | null {
  if (!description.trim()) return null;
  const rule = ruleFor(description, rules, ctx);
  if (rule) return { categoryId: rule.categoryId, subcategoryId: rule.subcategoryId ?? null, necessity: rule.necessity ?? null, from: 'rule', ruleId: rule.id };
  const key = normalizeMerchant(description);
  if (!key) return null;
  const match = transactions
    .filter((t) => !t.archived && t.categoryId && !t.needsReview && t.kind === 'expense' && normalizeMerchant(t.description) === key)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
  return match ? { categoryId: match.categoryId!, subcategoryId: match.subcategoryId ?? null, necessity: match.necessity ?? null, from: 'history' } : null;
}

/** Merchant names used before, most used first (for the merchant suggestions list). */
export function merchantSuggestions(transactions: Transaction[], limit = 50): string[] {
  const groups = new Map<string, { count: number; date: string; spellings: Map<string, { count: number; first: string }> }>();
  for (const t of transactions) {
    if (t.archived || (t.kind !== 'expense' && t.kind !== 'refund')) continue;
    const label = t.description.trim();
    const key = label.toLowerCase();
    if (!key) continue;
    const g = groups.get(key) ?? { count: 0, date: t.date, spellings: new Map() };
    g.count += 1;
    if (t.date > g.date) g.date = t.date;
    const sp = g.spellings.get(label) ?? { count: 0, first: t.createdAt };
    sp.count += 1;
    if (t.createdAt < sp.first) sp.first = t.createdAt;
    g.spellings.set(label, sp);
    groups.set(key, g);
  }
  // Each merchant is offered once, in the spelling used most (the first one used on a tie).
  const label = (g: { spellings: Map<string, { count: number; first: string }> }) =>
    [...g.spellings.entries()].sort((a, b) => b[1].count - a[1].count || a[1].first.localeCompare(b[1].first))[0][0];
  return [...groups.values()].sort((a, b) => b.count - a.count || b.date.localeCompare(a.date)).slice(0, limit).map(label);
}

export interface RuleSuggestion {
  match: string;
  categoryId: string;
  count: number;
}

/**
 * Rules worth suggesting, learned from transactions the person has already categorized:
 * a merchant seen at least `minCount` times, always (or nearly always) in the same category,
 * with no rule yet and not turned down before. Nothing is created until the person approves.
 */
export function suggestRules(transactions: Transaction[], rules: CategoryRule[], dismissed: string[], minCount = 3): RuleSuggestion[] {
  const groups = new Map<string, Map<string, number>>();
  for (const t of transactions) {
    if (t.archived || t.needsReview || t.kind !== 'expense' || !t.categoryId || t.splitGroupId || t.linkedTable) continue;
    const key = normalizeMerchant(t.description);
    if (key.length < 3) continue;
    const g = groups.get(key) ?? new Map<string, number>();
    g.set(t.categoryId, (g.get(t.categoryId) ?? 0) + 1);
    groups.set(key, g);
  }
  const no = new Set(dismissed.map((d) => d.toLowerCase()));
  const out: RuleSuggestion[] = [];
  for (const [match, g] of groups) {
    const total = [...g.values()].reduce((a, b) => a + b, 0);
    const [categoryId, count] = [...g.entries()].sort((a, b) => b[1] - a[1])[0];
    if (count < minCount || count / total < 0.9 || no.has(match)) continue;
    if (rules.some((r) => !r.archived && ruleMatches({ ...r, enabled: true }, match))) continue;
    out.push({ match, categoryId, count });
  }
  return out.sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------- review inbox

export type ReviewReason = 'imported' | 'no-category' | 'no-account' | 'flagged';

export const REVIEW_REASON_LABELS: Record<ReviewReason, string> = {
  imported: 'Imported', 'no-category': 'No category', 'no-account': 'No account', flagged: 'Marked to finish later',
};

/** Why a transaction is in the review inbox (empty = it is not). Linked bill and debt payments are left out unless flagged. */
export function reviewReasons(tx: Transaction): ReviewReason[] {
  if (tx.archived) return [];
  const reasons: ReviewReason[] = [];
  const purchase = tx.kind === 'expense' || tx.kind === 'refund';
  if (tx.needsReview) reasons.push(tx.importBatchId ? 'imported' : 'flagged');
  if (purchase && !tx.linkedTable && !tx.categoryId && !tx.refundOfId) reasons.push('no-category');
  if (purchase && !tx.accountId) reasons.push('no-account');
  return reasons;
}

export function reviewInbox(transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => reviewReasons(t).length > 0).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

/** Imported entries that look like a transfer or card repayment rather than a purchase. */
export function looksLikeTransfer(description: string): boolean {
  return /\b(transfer|xfer|payment thank you|autopay|card payment|credit card payment|online payment|to savings|from savings|loan payment)\b/i.test(description);
}

export interface WeeklyReviewItem {
  id: string;
  label: string;
}

export const WEEKLY_REVIEW_ITEMS: WeeklyReviewItem[] = [
  { id: 'inbox', label: 'Go through the review inbox' },
  { id: 'pending', label: 'Check that pending entries have cleared' },
  { id: 'missing', label: 'Add any spending you have not entered yet' },
  { id: 'budgets', label: 'Look at budgets for this period' },
  { id: 'receipts', label: 'Attach any receipts you want to keep' },
];

// ---------------------------------------------------------------- purchases to think about

/** When the waiting period ends (ISO date-time). */
export function waitEndsAt(idea: Pick<PurchaseIdea, 'waitStartedAt' | 'waitHours'>): string {
  return new Date(new Date(idea.waitStartedAt).getTime() + idea.waitHours * 3_600_000).toISOString();
}

export function hoursLeft(idea: Pick<PurchaseIdea, 'waitStartedAt' | 'waitHours'>, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(waitEndsAt(idea)).getTime() - now.getTime()) / 3_600_000));
}

export function waitLabel(hours: number): string {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? '24 hours' : days === 7 ? '7 days' : days === 30 ? '30 days' : `${days} days`;
  }
  return `${hours} hours`;
}

export function timeLeftLabel(hours: number): string {
  if (hours <= 0) return 'Waiting period over';
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} left`;
  const days = Math.ceil(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} left`;
}

// ---------------------------------------------------------------- no-spend challenges

export type ChallengeDayState = 'no-spend' | 'spent' | 'today' | 'future';

export interface ChallengeDay {
  date: ISODate;
  state: ChallengeDayState;
  /** Spending that counted toward the challenge that day. */
  cents: Cents;
}

export interface ChallengeProgress {
  days: ChallengeDay[];
  noSpendDays: number;
  /** Days that have finished (today is not counted until it ends). */
  daysSoFar: number;
  totalDays: number;
  currentStreak: number;
  bestStreak: number;
  finished: boolean;
}

/**
 * Day-by-day progress. A day counts as no-spend when nothing was spent in the counted
 * categories, leaving out allowed essentials (chosen categories, essential categories and
 * entries marked essential). A missed day never removes earlier progress: the total and the
 * best streak stay.
 */
export function challengeProgress(challenge: SpendingChallenge, transactions: Transaction[], categories: Category[], today: ISODate = todayISO()): ChallengeProgress {
  const cats = mapById(categories);
  const counted = new Set(challenge.categoryIds ?? []);
  const allowed = new Set(challenge.allowedCategoryIds ?? []);
  const rows = spendingRows(transactions, categories, challenge.startDate, challenge.endDate).filter((r) => {
    if (r.amount <= 0) return false;
    if (r.necessity === 'essential') return false;
    if (r.categoryId && (allowed.has(r.categoryId) || cats.get(r.categoryId)?.isEssential)) return false;
    return counted.size === 0 || (r.categoryId !== null && counted.has(r.categoryId));
  });
  const spentByDay = new Map<string, Cents>();
  for (const r of rows) spentByDay.set(r.tx.date, (spentByDay.get(r.tx.date) ?? 0) + r.amount);

  const days: ChallengeDay[] = [];
  for (let d = challenge.startDate; d <= challenge.endDate && days.length < 400; d = addDays(d, 1)) {
    const cents = spentByDay.get(d) ?? 0;
    const state: ChallengeDayState = d > today ? 'future' : cents > 0 ? 'spent' : d === today ? 'today' : 'no-spend';
    days.push({ date: d, state, cents });
  }
  let best = 0;
  let run = 0;
  for (const day of days) {
    if (day.state === 'no-spend') { run += 1; best = Math.max(best, run); } else if (day.state === 'spent') run = 0;
  }
  // The current streak counts back from yesterday (today still in progress), or from today once it is over.
  let current = 0;
  for (const day of [...days].reverse()) {
    if (day.state === 'future' || day.state === 'today') continue;
    if (day.state === 'spent') break;
    current += 1;
  }
  const past = days.filter((d) => d.state === 'no-spend' || d.state === 'spent');
  return {
    days, noSpendDays: past.filter((d) => d.state === 'no-spend').length, daysSoFar: past.length, totalDays: days.length,
    currentStreak: current, bestStreak: best, finished: challenge.endDate < today,
  };
}

// ---------------------------------------------------------------- default categories

/** Suggested starting categories. Created only when the person asks, with no budgets set. */
export const DEFAULT_SPENDING_CATEGORIES: Array<{ name: string; color: string; isEssential: boolean }> = [
  { name: 'Groceries', color: 'green', isEssential: true },
  { name: 'Dining out', color: 'ochre', isEssential: false },
  { name: 'Personal spending', color: 'blush', isEssential: false },
  { name: 'Household supplies', color: 'sage', isEssential: true },
  { name: 'Transportation', color: 'blue', isEssential: true },
  { name: 'Pet care', color: 'purple', isEssential: false },
  { name: 'Entertainment', color: 'blush', isEssential: false },
  { name: 'Clothing', color: 'slate', isEssential: false },
  { name: 'Health and wellness', color: 'green', isEssential: true },
  { name: 'Education', color: 'blue', isEssential: false },
  { name: 'Gifts', color: 'purple', isEssential: false },
  { name: 'Travel', color: 'ochre', isEssential: false },
  { name: 'Miscellaneous', color: 'charcoal', isEssential: false },
];

// ---------------------------------------------------------------- ranges

export type RangeKey = 'this-month' | 'last-month' | 'last-30' | 'this-week' | 'this-year' | 'all';

export function rangeFor(key: string, today: ISODate, weekStartsOn: 0 | 1): Period {
  switch (key) {
    case 'last-month': {
      const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1);
      return monthRange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    case 'last-30': return { start: addDays(today, -29), end: today };
    case 'this-week': { const s = weekStart(today, weekStartsOn); return { start: s, end: addDays(s, 6) }; }
    case 'this-year': return { start: `${today.slice(0, 4)}-01-01`, end: `${today.slice(0, 4)}-12-31` };
    case 'all': return { start: '0000-01-01', end: '9999-12-31' };
    default: return monthRange(today.slice(0, 7));
  }
}

export const RANGE_LABELS: Record<RangeKey, string> = {
  'this-month': 'This month', 'last-month': 'Last month', 'last-30': 'Last 30 days', 'this-week': 'This week', 'this-year': 'This year', all: 'All dates',
};
