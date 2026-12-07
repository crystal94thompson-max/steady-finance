import type { AllocationGroup, Category, IncomeNature, ReportSnapshot, Subscription, Transaction } from '../../db/types';
import { addDays, addMonths, daysBetween, type ISODate } from '../../lib/dates';
import { sumCents, type Cents } from '../../lib/money';
import { GROUP_ORDER } from '../allocations';
import { active, type FinanceData } from '../data';
import { creditUtilization, debtOverview, debtViews, isPaymentEntry, optionsFromStrategy, simDebtsFrom, simulatePayoff, utilizationHistory } from '../debtMath';
import { paycheckViews } from '../income';
import { balanceAgeDays, currentBalance, hasKnownBalance, isBalanceStale, isLiability } from '../ledger';
import { computeNetWorth, netWorthHistory } from '../netWorth';
import { coveredKeys } from '../recurring';
import { challengeViews, entryKind, essentialCosts, goalViews, isContributionEntry, monthsCovered, savingsFunding } from '../savingsMath';
import { averageDaily, budgetStatus, categoryTree, hasBudget, mapById, normalizeMerchant, periodFor, type BudgetStatus, type SpendingRow } from '../spending';
import { actualSavings, chargeAmount, chargeDates, costByCategory, isCharging, monthlyCost, priceChanges, priceHistory, projectedSavings, subscriptionTotals, yearlyCost } from '../subscriptions';
import { daysInRange, lastMonths, type ReportRange } from './periods';
import { FULL_SCOPE, accountInScope, accountsInScope, moneyFlows, scopedSpending, type ReportScope } from './scope';

/** A slice of a total, with the records behind it so a chart or figure can show them. */
export interface Bucket {
  key: string;
  label: string;
  cents: Cents;
  count: number;
  /** Transaction (or entry) ids behind the figure. */
  ids: string[];
  children?: Bucket[];
}

export interface TrendPoint { month: string; cents: Cents; ids?: string[] }

function grouped<T>(items: T[], key: (t: T) => string, label: (k: string, t: T) => string, cents: (t: T) => Cents, id: (t: T) => string): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const it of items) {
    const k = key(it);
    let b = map.get(k);
    if (!b) { b = { key: k, label: label(k, it), cents: 0, count: 0, ids: [] }; map.set(k, b); }
    b.cents += cents(it);
    b.count += 1;
    b.ids.push(id(it));
  }
  return [...map.values()].sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));
}

const monthEnd = (m: string) => addDays(addMonths(`${m}-01`, 1), -1);
const endOf = (range: Pick<ReportRange, 'to'>, today: ISODate) => (range.to < today ? range.to : today);

// ================================================================ income

export const INCOME_NATURE_LABELS: Record<IncomeNature, string> = {
  earned: 'Earned income', reimbursement: 'Reimbursement', borrowed: 'Borrowed money', gift: 'Gift', other: 'Other money in',
};

export const incomeNature = (t: Pick<Transaction, 'incomeType'>): IncomeNature => t.incomeType ?? 'earned';

export interface IncomeReport {
  /** Pay the schedule expected in the period (a plan, never counted as money). */
  expectedCents: Cents;
  expectedCount: number;
  /** Earned income that arrived and cleared. */
  receivedCents: Cents;
  receivedIds: string[];
  pendingCents: Cents;
  bySource: Bucket[];
  regular: Bucket;
  irregular: Bucket;
  /** Money in that is not income, shown apart so it never inflates income. */
  notIncome: Bucket[];
  allocation: { groups: Array<{ group: AllocationGroup; cents: Cents }>; allocatedCents: Cents; unallocatedCents: Cents; receivedPaycheckCents: Cents };
  trend: Array<{ month: string; expectedCents: Cents; receivedCents: Cents }>;
}

function earnedIncome(data: FinanceData, from: ISODate, to: ISODate, scope: ReportScope): Transaction[] {
  return data.transactions.filter((t) => !t.archived && t.kind === 'income' && t.date >= from && t.date <= to && accountInScope(t.accountId, scope) && incomeNature(t) === 'earned');
}

export function incomeReport(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope = FULL_SCOPE): IncomeReport {
  const { from, to } = range;
  const sources = mapById(data.incomeSources);
  const earned = earnedIncome(data, from, to, scope);
  const cleared = earned.filter((t) => t.status === 'cleared');
  const sourceOf = (t: Transaction) => (t.linkedTable === 'incomeSources' && t.linkedId ? sources.get(t.linkedId) : undefined);
  const bySource = grouped(cleared, (t) => sourceOf(t)?.id ?? 'none', (_k, t) => sourceOf(t)?.name ?? 'Not linked to an income source', (t) => t.amountCents, (t) => t.id);
  const isIrregular = (t: Transaction) => { const s = sourceOf(t); return !s || Boolean(s.irregular); };
  const reg = cleared.filter((t) => !isIrregular(t));
  const irr = cleared.filter(isIrregular);
  const bucket = (key: string, label: string, list: Transaction[]): Bucket => ({ key, label, cents: sumCents(list.map((t) => t.amountCents)), count: list.length, ids: list.map((t) => t.id) });

  // Money in that is not earned income.
  const inRange = data.transactions.filter((t) => !t.archived && t.date >= from && t.date <= to);
  const other = inRange.filter((t) => t.kind === 'income' && incomeNature(t) !== 'earned' && accountInScope(t.accountId, scope));
  const notIncome: Bucket[] = (['reimbursement', 'borrowed', 'gift', 'other'] as IncomeNature[]).map((n) => bucket(n, INCOME_NATURE_LABELS[n], other.filter((t) => incomeNature(t) === n)));
  notIncome.push(bucket('refund', 'Refunds', inRange.filter((t) => t.kind === 'refund' && accountInScope(t.accountId, scope))));
  notIncome.push(bucket('transfer', 'Transfers between your accounts', inRange.filter((t) => t.kind === 'transfer' && t.transferAccountId && accountInScope(t.transferAccountId, scope))));

  // Expected: scheduled and logged paychecks in the period. Dates before the source's next payday
  // that were never logged are history from before tracking started, not missed pay.
  const views = paycheckViews(data, from, to).filter((p) => p.received || p.record || (p.source && !p.source.irregular && p.expectedDate >= p.source.nextPayDate));
  const received = views.filter((p) => p.received);
  const groups = new Map<AllocationGroup, Cents>();
  for (const p of received) for (const a of p.allocations) groups.set(a.group, (groups.get(a.group) ?? 0) + a.amountCents);
  const allocated = sumCents([...groups.values()]);
  const receivedPaycheckCents = sumCents(received.map((p) => p.receivedCents ?? 0));

  const end = endOf(range, today);
  const trend = lastMonths(end, 12).map((m) => {
    const mFrom = `${m}-01`;
    const mTo = monthEnd(m);
    const v = paycheckViews(data, mFrom, mTo).filter((p) => p.received || p.record || (p.source && !p.source.irregular && p.expectedDate >= p.source.nextPayDate));
    return { month: m, expectedCents: sumCents(v.map((p) => p.expectedCents ?? 0)), receivedCents: sumCents(earnedIncome(data, mFrom, mTo, scope).filter((t) => t.status === 'cleared').map((t) => t.amountCents)) };
  });

  return {
    expectedCents: sumCents(views.map((p) => p.expectedCents ?? 0)), expectedCount: views.length,
    receivedCents: sumCents(cleared.map((t) => t.amountCents)), receivedIds: cleared.map((t) => t.id),
    pendingCents: sumCents(earned.filter((t) => t.status === 'pending').map((t) => t.amountCents)),
    bySource,
    regular: bucket('regular', 'Regular income', reg),
    irregular: bucket('irregular', 'Irregular or unlinked income', irr),
    notIncome,
    allocation: {
      groups: GROUP_ORDER.filter((g) => groups.get(g)).map((g) => ({ group: g, cents: groups.get(g)! })),
      allocatedCents: allocated, unallocatedCents: Math.max(0, receivedPaycheckCents - allocated), receivedPaycheckCents,
    },
    trend,
  };
}

// ================================================================ spending

export interface SpendingReport {
  totalCents: Cents;
  pendingCents: Cents;
  refundsCents: Cents;
  ids: string[];
  byCategory: Bucket[];
  byMerchant: Bucket[];
  byAccount: Bucket[];
  necessity: Bucket[];
  planned: Bucket[];
  averageDailyCents: Cents;
  largest: Array<{ id: string; date: ISODate; description: string; cents: Cents }>;
  purchaseCount: number;
  daysWithSpending: number;
  daysCounted: number;
  trend: TrendPoint[];
  /** Separate from spending, so nothing is counted twice. */
  flows: ReturnType<typeof moneyFlows>;
}

export function spendingReport(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope = FULL_SCOPE): SpendingReport {
  const rows = scopedSpending(data, range.from, range.to, scope);
  const cats = mapById(data.categories);
  const accounts = mapById(data.accounts);
  const amount = (r: SpendingRow) => r.amount;
  const id = (r: SpendingRow) => r.tx.id;
  const catName = (cid: string | null) => (cid ? cats.get(cid)?.name ?? 'Unknown category' : 'No category');
  const byCategory = grouped(rows, (r) => r.categoryId ?? 'none', (_k, r) => catName(r.categoryId), amount, id).map((b) => ({
    ...b,
    children: grouped(rows.filter((r) => (r.categoryId ?? 'none') === b.key && r.subcategoryId), (r) => r.subcategoryId!, (_k, r) => catName(r.subcategoryId), amount, id),
  }));
  const byMerchant = grouped(rows, (r) => normalizeMerchant(r.tx.description) || 'unknown', (_k, r) => r.tx.description.trim() || 'No description', amount, id).slice(0, 12);
  const byAccount = grouped(rows, (r) => r.tx.accountId ?? 'none', (_k, r) => (r.tx.accountId ? accounts.get(r.tx.accountId)?.name ?? 'Unknown account' : 'No account'), amount, id);
  const necessity = grouped(rows, (r) => r.necessity ?? 'unset', (k) => (k === 'essential' ? 'Essential' : k === 'discretionary' ? 'Discretionary' : 'Not marked'), amount, id);
  const planned = grouped(rows, (r) => r.planned ?? 'unset', (k) => (k === 'planned' ? 'Planned' : k === 'unplanned' ? 'Unplanned' : 'Not marked'), amount, id);
  const purchases = rows.filter((r) => r.amount > 0);
  const end = endOf(range, today);
  const trend = lastMonths(end, 12).map((m) => {
    const r = scopedSpending(data, `${m}-01`, monthEnd(m), scope);
    return { month: m, cents: sumCents(r.map(amount)), ids: r.map(id) };
  });
  return {
    totalCents: sumCents(rows.map(amount)),
    pendingCents: sumCents(rows.filter((r) => r.pending).map(amount)),
    refundsCents: -sumCents(rows.filter((r) => r.amount < 0).map(amount)),
    ids: rows.map(id),
    byCategory, byMerchant, byAccount, necessity, planned,
    averageDailyCents: averageDaily(rows, range.from, range.to, today),
    largest: [...purchases].sort((a, b) => b.amount - a.amount || b.tx.date.localeCompare(a.tx.date)).slice(0, 5).map((r) => ({ id: r.tx.id, date: r.tx.date, description: r.tx.description, cents: r.amount })),
    purchaseCount: purchases.length,
    daysWithSpending: new Set(purchases.map((r) => r.tx.date)).size,
    daysCounted: range.from > today ? 0 : daysBetween(range.from, end) + 1,
    trend,
    flows: moneyFlows(data, range.from, range.to, scope),
  };
}

// ================================================================ budgets

export interface BudgetHistoryPoint { label: string; start: ISODate; end: ISODate; budgetedCents: Cents; actualCents: Cents; fromSnapshot: boolean }

export interface BudgetLine {
  status: BudgetStatus;
  history: BudgetHistoryPoint[];
  overCount: number;
  underCount: number;
  /** Over (or well under) the budget in at least three of the last six finished periods. */
  pattern: 'often_over' | 'often_under' | null;
  /** A budget that matches what was usually spent; applied only if you choose to. */
  suggestionCents: Cents | null;
}

export interface BudgetReport {
  lines: BudgetLine[];
  budgetedCents: Cents;
  actualCents: Cents;
  remainingCents: Cents;
  over: BudgetLine[];
  underused: BudgetLine[];
  adjustmentsCents: Cents;
  rolloverCents: Cents;
}

const UNDER_SHARE = 0.6;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/**
 * Budgeted against actual for the period that holds the report's end date, and how each budget
 * went in the six periods before. Finished months use the saved snapshot when there is one, so
 * changing a budget later does not rewrite what it was.
 */
export function budgetReport(data: FinanceData, range: ReportRange, today: ISODate, opts: { weekStartsOn: 0 | 1; warnAtBps: number }, scope: ReportScope = FULL_SCOPE): BudgetReport {
  const input = { transactions: data.transactions, categories: data.categories, budgetAdjustments: data.budgetAdjustments, incomeSources: data.incomeSources };
  const rows = scopedSpending(data, '0000-01-01', '9999-12-31', scope);
  const options = { today, weekStartsOn: opts.weekStartsOn, warnAtBps: opts.warnAtBps };
  const ctx = { weekStartsOn: opts.weekStartsOn, incomeSources: data.incomeSources };
  const at = endOf(range, today);
  const snapshots = new Map(active(data.reportSnapshots).map((s) => [s.month, s]));
  const cats = categoryTree(data.categories).map((n) => n.category).filter((c) => hasBudget(c) && (!scope.categories || scope.categories.has(c.id)));
  const lines: BudgetLine[] = cats.map((c) => {
    const status = budgetStatus(c, input, options, at, rows);
    const history: BudgetHistoryPoint[] = [];
    let p = periodFor(c, addDays(status.period.start, -1), ctx);
    for (let i = 0; i < 6 && p.end >= (c.budgetStart || c.createdAt.slice(0, 10)); i++) {
      const s = budgetStatus(c, input, options, p.start, rows);
      const monthly = (c.budgetPeriod ?? 'monthly') === 'monthly';
      const snap = monthly ? snapshots.get(p.start.slice(0, 7))?.budgets.find((b) => b.categoryId === c.id) : undefined;
      history.unshift({
        label: monthly ? p.start.slice(0, 7) : `${p.start} to ${p.end}`, start: p.start, end: p.end,
        budgetedCents: snap ? snap.budgetedCents : s.budgetedCents, actualCents: s.actualCents + s.pendingCents, fromSnapshot: Boolean(snap),
      });
      p = periodFor(c, addDays(p.start, -1), ctx);
    }
    const overCount = history.filter((h) => h.budgetedCents > 0 && h.actualCents > h.budgetedCents).length;
    const underCount = history.filter((h) => h.budgetedCents > 0 && h.actualCents < h.budgetedCents * UNDER_SHARE).length;
    const pattern = overCount >= 3 ? 'often_over' : underCount >= 3 ? 'often_under' : null;
    let suggestion: Cents | null = null;
    if (pattern) {
      const typical = median(history.map((h) => Math.max(0, h.actualCents)));
      const rounded = Math.max(500, Math.round(typical / 500) * 500);
      suggestion = rounded !== status.baseCents ? rounded : null;
    }
    return { status, history, overCount, underCount, pattern, suggestionCents: suggestion };
  });
  const sum = (f: (l: BudgetLine) => Cents) => sumCents(lines.map(f));
  return {
    lines,
    budgetedCents: sum((l) => l.status.budgetedCents),
    actualCents: sum((l) => l.status.actualCents + l.status.pendingCents),
    remainingCents: sum((l) => l.status.remainingCents),
    over: lines.filter((l) => l.status.level === 'over'),
    // Only finished periods can be called underused; the current one may still be spent.
    underused: lines.filter((l) => l.status.period.end < today && l.status.budgetedCents > 0 && l.status.actualCents + l.status.pendingCents < l.status.budgetedCents * UNDER_SHARE),
    adjustmentsCents: sum((l) => l.status.adjustmentsCents),
    rolloverCents: sum((l) => l.status.rolloverCents),
  };
}

// ================================================================ subscriptions

export interface SubscriptionReport {
  activeCount: number;
  monthlyCents: Cents;
  yearlyCents: Cents;
  byCategory: Array<{ categoryId: string | null; name: string; monthlyCents: Cents; yearlyCents: Cents; count: number }>;
  /** Charges recorded in the period for subscriptions. */
  spentCents: Cents;
  spentIds: string[];
  increases: Array<{ sub: Subscription; date: ISODate; fromCents: Cents; toCents: Cents; yearlyEffectCents: Cents }>;
  canceled: Array<{ sub: Subscription; cancelledOn: ISODate | null; verifiedCents: Cents }>;
  /** An estimate: what stopping the ones you are considering would avoid over 12 months. Not money saved. */
  potentialCents: Cents;
  potential: Array<{ sub: Subscription; netCents: Cents }>;
  /** Charges that did not happen after a cancellation, worked out from the schedule (net of fees). */
  verifiedCents: Cents;
  upcoming: Array<{ sub: Subscription; date: ISODate; cents: Cents }>;
  upcomingCents: Cents;
}

export function subscriptionReport(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope = FULL_SCOPE): SubscriptionReport {
  const covered = coveredKeys(data.bills);
  const subs = active(data.subscriptions).filter((s) => !s.accountId || accountInScope(s.accountId, scope));
  const totals = subscriptionTotals(subs, today, 30, covered);
  const spent = data.transactions.filter((t) => !t.archived && t.linkedTable === 'subscriptions' && t.kind === 'expense' && t.date >= range.from && t.date <= range.to && accountInScope(t.accountId, scope));
  const increases = subs.flatMap((sub) => priceChanges(priceHistory(sub.id, data.subscriptionPrices))
    .filter((c) => c.changeCents > 0 && c.date >= range.from && c.date <= range.to)
    .map((c) => ({ sub, date: c.date, fromCents: c.fromCents, toCents: c.toCents, yearlyEffectCents: yearlyCost({ ...sub, amountCents: c.toCents - c.fromCents, feesCents: 0 }) })));
  const canceled = subs.filter((s) => s.status === 'cancelled').map((sub) => ({ sub, cancelledOn: sub.cancelledOn ?? null, verifiedCents: actualSavings(sub, today).netCents }));
  const potential = subs.filter((s) => s.status === 'considering' || s.status === 'cancel_scheduled').map((sub) => ({ sub, netCents: projectedSavings(sub, today).netCents }));
  const horizon = addDays(today, 60);
  const upcoming = subs.filter((s) => isCharging(s) && !covered.has(`subscriptions:${s.id}`))
    .flatMap((sub) => chargeDates(sub, today, horizon).map((date) => ({ sub, date, cents: chargeAmount(sub) })))
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    activeCount: totals.activeCount, monthlyCents: totals.monthlyCents, yearlyCents: totals.yearlyCents,
    byCategory: costByCategory(subs, data.categories, covered),
    spentCents: sumCents(spent.map((t) => t.amountCents)), spentIds: spent.map((t) => t.id),
    increases: increases.sort((a, b) => b.date.localeCompare(a.date)),
    canceled,
    potentialCents: sumCents(potential.map((p) => p.netCents)), potential,
    verifiedCents: sumCents(canceled.map((c) => c.verifiedCents)),
    upcoming, upcomingCents: sumCents(upcoming.map((u) => u.cents)),
  };
}

export { monthlyCost };

// ================================================================ debt

export interface DebtReportLine {
  id: string;
  name: string;
  balanceCents: Cents;
  startCents: Cents;
  progress: number;
  paidInPeriodCents: Cents;
  principalInPeriodCents: Cents;
  interestInPeriodCents: Cents;
  /** Change in what is owed in the period (negative = went down). */
  balanceChangeCents: Cents;
  newDebtCents: Cents;
  payoffMonth: string | null;
  /** The estimate saved at the start of the period, to show how it moved. */
  previousPayoffMonth: string | null;
  lastUpdated: ISODate | null;
}

export interface DebtReport {
  count: number;
  owedCents: Cents;
  /** All payments made in the period. */
  paymentsCents: Cents;
  principalCents: Cents;
  interestCents: Cents;
  /** Interest and fees charged in the period. */
  chargedCents: Cents;
  newDebtCents: Cents;
  /** Net change in what is owed: not the same as payments, because of interest and new charges. */
  balanceChangeCents: Cents;
  unsplitCents: Cents;
  lines: DebtReportLine[];
  debtFreeMonth: string | null;
  previousDebtFreeMonth: string | null;
  trend: Array<{ month: string; paidCents: Cents; principalCents: Cents }>;
  utilization: ReturnType<typeof utilizationHistory>;
  utilizationNow: number | null;
}

function snapshotBefore(data: FinanceData, date: ISODate): ReportSnapshot | null {
  const list = active(data.reportSnapshots).filter((s) => monthEnd(s.month) < date).sort((a, b) => b.month.localeCompare(a.month));
  return list[0] ?? null;
}

export function debtReport(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope = FULL_SCOPE): DebtReport {
  const views = debtViews(data, today).filter((v) => !v.debt.accountId || accountInScope(v.debt.accountId, scope));
  const o = debtOverview(views);
  const strategy = data.debtStrategies.find((s) => s.active && !s.archived) ?? null;
  const sim = simulatePayoff(simDebtsFrom(views, today), optionsFromStrategy(strategy, today));
  const payoff = new Map(sim.perDebt.map((d) => [d.id, d.payoffMonth] as const));
  const snap = snapshotBefore(data, range.from);
  const inRange = (d: ISODate) => d >= range.from && d <= range.to;
  const entries = data.debtPayments.filter((p) => !p.archived && inRange(p.date) && views.some((v) => v.debt.id === p.debtId));
  const lines: DebtReportLine[] = views.map((v) => {
    const own = entries.filter((p) => p.debtId === v.debt.id);
    const pays = own.filter(isPaymentEntry);
    const interest = sumCents(pays.map((p) => (p.kind === 'interest_payment' ? p.amountCents : (p.interestCents ?? 0) + (p.feeCents ?? 0))));
    return {
      id: v.debt.id, name: v.debt.name, balanceCents: v.balanceCents, startCents: v.startCents, progress: v.progress,
      paidInPeriodCents: sumCents(pays.map((p) => p.amountCents)),
      principalInPeriodCents: sumCents(pays.map((p) => (p.kind === 'principal' ? p.amountCents : p.principalCents ?? Math.max(0, p.amountCents - ((p.interestCents ?? 0) + (p.feeCents ?? 0)))))),
      interestInPeriodCents: interest,
      balanceChangeCents: sumCents(own.map((p) => p.effectCents ?? 0)),
      newDebtCents: sumCents(own.filter((p) => p.kind === 'charge').map((p) => p.amountCents)),
      payoffMonth: payoff.get(v.debt.id) ?? null,
      previousPayoffMonth: snap?.payoffEstimates?.[v.debt.id] ?? null,
      lastUpdated: v.lastUpdated,
    };
  });
  const charged = sumCents(entries.filter((p) => p.kind === 'interest_charge' || p.kind === 'fee').map((p) => p.amountCents));
  const end = endOf(range, today);
  const trend = lastMonths(end, 12).map((m) => {
    const list = data.debtPayments.filter((p) => !p.archived && p.date.startsWith(m) && isPaymentEntry(p));
    return { month: m, paidCents: sumCents(list.map((p) => p.amountCents)), principalCents: sumCents(list.map((p) => p.principalCents ?? Math.max(0, p.amountCents - (p.interestCents ?? 0) - (p.feeCents ?? 0)))) };
  });
  const util = creditUtilization(data, today);
  return {
    count: views.length, owedCents: o.balanceCents,
    paymentsCents: sumCents(lines.map((l) => l.paidInPeriodCents)),
    principalCents: sumCents(lines.map((l) => l.principalInPeriodCents)),
    interestCents: sumCents(lines.map((l) => l.interestInPeriodCents)),
    chargedCents: charged,
    newDebtCents: sumCents(lines.map((l) => l.newDebtCents)),
    balanceChangeCents: sumCents(lines.map((l) => l.balanceChangeCents)),
    unsplitCents: sumCents(entries.filter((p) => isPaymentEntry(p) && p.principalCents == null && p.interestCents == null && (p.kind === 'minimum' || p.kind === 'extra')).map((p) => p.amountCents)),
    lines,
    debtFreeMonth: sim.debtFreeMonth,
    previousDebtFreeMonth: snap?.debtFreeMonth ?? null,
    trend,
    utilization: utilizationHistory(data, today, 12),
    utilizationNow: util.utilization ?? null,
  };
}

// ================================================================ savings

export interface SavingsReportData {
  contributionsCents: Cents;
  withdrawalsCents: Cents;
  netCents: Cents;
  contributionIds: string[];
  savedCents: Cents;
  emergency: { name: string; savedCents: Cents; targetCents: Cents; months: number | null } | null;
  goals: Array<{ id: string; name: string; savedCents: Cents; targetCents: Cents; share: number; status: string; sinking: boolean; ready: boolean | null; dueDate: ISODate | null }>;
  completedInPeriod: number;
  challenges: Array<{ id: string; name: string; done: number; total: number; savedCents: Cents }>;
  trend: TrendPoint[];
  /** Months in the last six with at least one contribution. */
  steadyMonths: number;
}

export function savingsReport(data: FinanceData, range: ReportRange, today: ISODate): SavingsReportData {
  const flows = moneyFlows(data, range.from, range.to);
  const views = goalViews(data, today);
  const em = views.find((v) => v.type === 'emergency' && v.status !== 'completed') ?? views.find((v) => v.type === 'emergency') ?? null;
  const essentials = em ? essentialCosts(data, em.goal.essentials, today).totalCents : 0;
  const end = endOf(range, today);
  const real = active(data.goalContributions).filter((e) => entryKind(e) !== 'reallocation_in' && entryKind(e) !== 'reallocation_out');
  const trend = lastMonths(end, 12).map((m) => {
    const list = real.filter((e) => e.date.startsWith(m));
    return { month: m, cents: sumCents(list.map((e) => (isContributionEntry(e) ? e.amountCents : -e.amountCents))), ids: list.map((e) => e.id) };
  });
  return {
    contributionsCents: flows.savingsContributionsCents,
    withdrawalsCents: flows.savingsWithdrawalsCents,
    netCents: flows.savingsContributionsCents - flows.savingsWithdrawalsCents,
    contributionIds: flows.ids.savings,
    savedCents: sumCents(views.map((v) => v.savedCents)),
    emergency: em ? { name: em.goal.name, savedCents: em.savedCents, targetCents: em.targetCents, months: essentials > 0 ? monthsCovered(em.savedCents, essentials) : null } : null,
    goals: views.map((v) => ({
      id: v.goal.id, name: v.goal.name, savedCents: v.savedCents, targetCents: v.targetCents, share: v.share, status: v.status, sinking: v.sinking,
      ready: v.sinking ? v.pace === 'reached' || v.pace === 'on_pace' : null, dueDate: v.goal.targetDate ?? null,
    })),
    completedInPeriod: views.filter((v) => v.goal.completedAt && v.goal.completedAt.slice(0, 10) >= range.from && v.goal.completedAt.slice(0, 10) <= range.to).length,
    challenges: challengeViews(data, today).filter((c) => !c.challenge.archived).map((c) => ({ id: c.challenge.id, name: c.challenge.name, done: c.doneCount, total: c.slots.length, savedCents: c.savedCents })),
    trend,
    steadyMonths: lastMonths(end, 6).filter((m) => real.some((e) => e.date.startsWith(m) && isContributionEntry(e))).length,
  };
}

export { savingsFunding };

// ================================================================ net worth

export interface NetWorthReport {
  assetsCents: Cents;
  liabilitiesCents: Cents;
  netCents: Cents;
  liquidCents: Cents;
  retirementCents: Cents;
  investmentCents: Cents;
  otherAssetsCents: Cents;
  history: Array<{ month: string; netCents: Cents; assetsCents: Cents; liabilitiesCents: Cents; changeCents: Cents | null }>;
  /** Balances that may be out of date: not confirmed within the usual window. */
  stale: Array<{ id: string; name: string; days: number }>;
  /** Accounts with no balance entered, left out of the totals. */
  unknown: Array<{ id: string; name: string }>;
  /** Accounts left out of net worth by choice or by the report's filter. */
  excluded: Array<{ id: string; name: string }>;
  liabilities: Array<{ id: string; name: string; cents: Cents }>;
}

export function netWorthReport(data: FinanceData, range: ReportRange, today: ISODate, scope: ReportScope = FULL_SCOPE): NetWorthReport {
  const accounts = accountsInScope(data, scope);
  const scoped = { accounts: data.accounts.filter((a) => accountInScope(a.id, scope)), transactions: data.transactions };
  const nw = computeNetWorth(scoped);
  const end = endOf(range, today);
  const points = netWorthHistory(scoped, end.slice(0, 7), today, 13);
  const history = points.slice(1).map((p, i) => ({ month: p.month, netCents: p.net, assetsCents: p.assets, liabilitiesCents: p.liabilities, changeCents: p.net - points[i].net }));
  return {
    assetsCents: nw.assets, liabilitiesCents: nw.liabilities, netCents: nw.net, liquidCents: nw.liquid,
    retirementCents: nw.retirement, investmentCents: nw.investments, otherAssetsCents: nw.otherAssets,
    history,
    stale: accounts.filter((a) => isBalanceStale(a, today)).map((a) => ({ id: a.id, name: a.name, days: balanceAgeDays(a, today) })),
    unknown: accounts.filter((a) => !hasKnownBalance(a)).map((a) => ({ id: a.id, name: a.name })),
    excluded: active(data.accounts).filter((a) => a.includeInNetWorth === false || !accountInScope(a.id, scope)).map((a) => ({ id: a.id, name: a.name })),
    liabilities: accounts.filter((a) => isLiability(a) && hasKnownBalance(a) && a.includeInNetWorth !== false).map((a) => ({ id: a.id, name: a.name, cents: currentBalance(a, data.transactions) })),
  };
}

// ================================================================ helpers for the UI

export function rangeDays(range: ReportRange): number { return daysInRange(range); }
export function categoryName(categories: Category[], id: string | null): string {
  return id ? categories.find((c) => c.id === id)?.name ?? 'Unknown category' : 'No category';
}
