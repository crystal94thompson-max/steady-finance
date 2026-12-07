import type { InsightConfidence, InsightState, InsightStatus } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import { sumCents, type Cents } from '../../lib/money';
import { generateEvents } from '../calendar';
import { projectCashFlow, shortfallSummary } from '../calendarForecast';
import { active, type FinanceData } from '../data';
import { debtViews, milestoneStates } from '../debtMath';
import { entryKind, isContributionEntry } from '../savingsMath';
import { mapById, normalizeMerchant, spendingRows } from '../spending';
import { monthlyCost, priceChanges, priceHistory } from '../subscriptions';
import { budgetReport } from './areas';
import { lastMonths, resolvePeriod } from './periods';

/** A record that supports an insight, so you can check it yourself. */
export interface Evidence {
  table: 'calendar' | 'transactions' | 'subscriptionPrices' | 'subscriptions' | 'bills' | 'debts' | 'debtMilestones' | 'goalContributions' | 'categories' | 'debtPayments';
  id: string;
  label: string;
  date?: ISODate | null;
  amountCents?: Cents | null;
}

export type InsightKind = 'recurring_increase' | 'unusual_spending' | 'possible_duplicate' | 'budget_often_over' | 'funding_shortfall' | 'savings_consistency' | 'discretionary_down' | 'debt_milestone' | 'obligations_changed';

export const INSIGHT_KIND_LABELS: Record<InsightKind, string> = {
  recurring_increase: 'Recurring cost went up',
  unusual_spending: 'Different from usual',
  possible_duplicate: 'Possible duplicate charge',
  budget_often_over: 'Budget often exceeded',
  funding_shortfall: 'Upcoming shortfall',
  savings_consistency: 'Savings consistency',
  discretionary_down: 'Less discretionary spending',
  debt_milestone: 'Debt milestone',
  obligations_changed: 'Change in regular commitments',
};

export interface Insight {
  /** Stable for the same finding, so what you did with it is remembered. */
  key: string;
  kind: InsightKind;
  /** verified: worked out directly from your records. possible: a pattern for you to look at. */
  confidence: InsightConfidence;
  /** Positive findings are shown as wins; the rest as things to look at. */
  tone: 'win' | 'attention';
  title: string;
  detail: string;
  /** How it was worked out, in plain words. */
  basis: string;
  evidence: Evidence[];
  href: string;
  /** Lower comes first. */
  rank: number;
}

export interface InsightOptions {
  weekStartsOn: 0 | 1;
  warnAtBps: number;
  money: (c: Cents) => string;
}

function lastDay(m: string): ISODate {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo, 0));
  return d.toISOString().slice(0, 10);
}

/**
 * Rule-based observations from your records. Every insight lists the records behind it. Nothing is
 * predicted beyond what the schedules already say, and the wording describes, it does not judge.
 */
export function generateInsights(data: FinanceData, today: ISODate, opts: InsightOptions): Insight[] {
  const out: Insight[] = [];
  const { money } = opts;
  const thisMonth = today.slice(0, 7);
  const [m3, m2, m1] = lastMonths(today, 4).slice(0, 3); // the three months before this one
  const cats = mapById(data.categories);

  // ---- increasing recurring expenses: recorded price changes in the last 90 days
  const since = addDays(today, -90);
  for (const sub of active(data.subscriptions)) {
    const history = priceHistory(sub.id, data.subscriptionPrices);
    const ups = priceChanges(history).filter((c) => c.changeCents > 0 && c.date >= since && c.date <= today);
    const last = ups[ups.length - 1];
    if (!last) continue;
    const entries = history.filter((p) => p.effectiveDate === last.date || p.amountCents === last.fromCents).slice(-2);
    out.push({
      key: `recurring_increase:${sub.id}:${last.date}`, kind: 'recurring_increase', confidence: 'verified', tone: 'attention',
      title: `${sub.name} costs more`,
      detail: `The price went from ${money(last.fromCents)} to ${money(last.toCents)} on ${last.date}.`,
      basis: 'From the price changes recorded for this subscription.',
      evidence: entries.map((p) => ({ table: 'subscriptionPrices', id: p.id, label: `${sub.name} price`, date: p.effectiveDate, amountCents: p.amountCents })),
      href: '/subscriptions', rank: 30,
    });
  }

  // ---- unusual spending: a category this month well above its average of the three months before
  const rows = spendingRows(data.transactions, data.categories, `${m3}-01`, today);
  const monthTotal = (cid: string, m: string) => sumCents(rows.filter((r) => r.categoryId === cid && r.tx.date.startsWith(m)).map((r) => r.amount));
  const catIds = new Set(rows.map((r) => r.categoryId).filter((c): c is string => Boolean(c)));
  for (const cid of catIds) {
    const prior = [m3, m2, m1].map((m) => monthTotal(cid, m));
    if (prior.filter((p) => p > 0).length < 3) continue;
    const avg = Math.round(sumCents(prior) / 3);
    const now = monthTotal(cid, thisMonth);
    if (now <= avg * 1.5 || now - avg < 5_000) continue;
    const txs = rows.filter((r) => r.categoryId === cid && r.tx.date.startsWith(thisMonth)).sort((a, b) => b.amount - a.amount).slice(0, 5);
    const name = cats.get(cid)?.name ?? 'A category';
    out.push({
      key: `unusual_spending:${cid}:${thisMonth}`, kind: 'unusual_spending', confidence: 'possible', tone: 'attention',
      title: `${name} is higher than usual this month`,
      detail: `${money(now)} so far, compared with an average of ${money(avg)} in the three months before. It may be a one-off; worth a look.`,
      basis: 'This month so far compared with the average of the three full months before.',
      evidence: txs.map((r) => ({ table: 'transactions', id: r.tx.id, label: r.tx.description, date: r.tx.date, amountCents: r.amount })),
      href: '/spending', rank: 40,
    });
  }

  // ---- possible duplicate charges: same merchant, amount and account within three days
  const recent = active(data.transactions).filter((t) => t.kind === 'expense' && t.date >= addDays(today, -45) && t.date <= today && !t.splitGroupId);
  const seenPairs = new Set<string>();
  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i];
      const b = recent[j];
      if (a.amountCents !== b.amountCents || (a.accountId ?? '') !== (b.accountId ?? '')) continue;
      if (Math.abs(daysBetween(a.date, b.date)) > 3) continue;
      const na = normalizeMerchant(a.description);
      if (!na || na !== normalizeMerchant(b.description)) continue;
      const [x, y] = [a, b].sort((p, q) => p.date.localeCompare(q.date) || p.id.localeCompare(q.id));
      const key = `possible_duplicate:${x.id}:${y.id}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      out.push({
        key, kind: 'possible_duplicate', confidence: 'possible', tone: 'attention',
        title: `Two ${money(a.amountCents)} charges from ${x.description}`,
        detail: `On ${x.date} and ${y.date}, from the same account. They may both be correct; check them against your statement.`,
        basis: 'Same merchant, same amount and same account within three days.',
        evidence: [x, y].map((t) => ({ table: 'transactions', id: t.id, label: t.description, date: t.date, amountCents: t.amountCents })),
        href: `/spending?tx=${x.id}`, rank: 10,
      });
    }
  }

  // ---- budgets exceeded in at least three of the last six periods
  const budgets = budgetReport(data, resolvePeriod('month', today, today, { weekStartsOn: opts.weekStartsOn, incomeSources: data.incomeSources }), today, { weekStartsOn: opts.weekStartsOn, warnAtBps: opts.warnAtBps });
  for (const line of budgets.lines.filter((l) => l.pattern === 'often_over')) {
    const c = line.status.category;
    out.push({
      key: `budget_often_over:${c.id}:${thisMonth}`, kind: 'budget_often_over', confidence: 'verified', tone: 'attention',
      title: `${c.name} went over budget in ${line.overCount} of the last ${line.history.length} periods`,
      detail: `The budget is ${money(line.status.baseCents)}.${line.suggestionCents ? ` Spending was usually about ${money(line.suggestionCents)}; you can change the budget for next time from the Budgets section if that fits.` : ''}`,
      basis: 'Budgeted and actual amounts for each of the last six finished periods.',
      evidence: [{ table: 'categories', id: c.id, label: c.name }, ...line.history.filter((h) => h.actualCents > h.budgetedCents).map((h) => ({ table: 'categories' as const, id: c.id, label: `${h.label}: ${money(h.actualCents)} of ${money(h.budgetedCents)}`, date: h.start }))],
      href: '/reports#budgets', rank: 35,
    });
  }

  // ---- upcoming funding shortfalls: scheduled payments against everyday balances (next 30 days)
  const horizon = addDays(today, 30);
  const events = generateEvents(data, addDays(today, -21), horizon, today);
  const projection = projectCashFlow(data, events, today, horizon);
  if (projection.ready) {
    const first = shortfallSummary(projection)[0];
    if (first) {
      const accounts = mapById(data.accounts);
      const day = projection.days.find((d) => d.date === first.date);
      out.push({
        key: `funding_shortfall:${first.accountId ?? 'total'}:${first.date}`, kind: 'funding_shortfall', confidence: 'possible', tone: 'attention',
        title: `Scheduled payments may be more than the balance on ${first.date}`,
        detail: `${first.accountId ? accounts.get(first.accountId)?.name ?? 'An account' : 'Your everyday accounts'} would be at ${money(first.balanceCents)} after what is scheduled. This uses expected income and due dates, so it can change.`,
        basis: 'Everyday account balances now, plus scheduled income, less bills, subscriptions and debt payments due.',
        evidence: (day?.lines ?? []).filter((l) => l.amountCents < 0).slice(0, 5).map((l) => ({ table: 'calendar' as const, id: l.key, label: l.label, date: l.date, amountCents: -l.amountCents })),
        href: '/calendar', rank: 5,
      });
    }
  }

  // ---- savings consistency: contributions in each of the last three months, fewer before
  const real = active(data.goalContributions).filter((e) => isContributionEntry(e) && entryKind(e) !== 'reallocation_in');
  const months6 = lastMonths(today, 7).slice(0, 6); // six full months before this one
  const withSaving = months6.map((m) => real.some((e) => e.date.startsWith(m)));
  const recent3 = withSaving.slice(3).filter(Boolean).length;
  const earlier3 = withSaving.slice(0, 3).filter(Boolean).length;
  if (recent3 === 3 && earlier3 < 3) {
    const ev = real.filter((e) => months6.slice(3).some((m) => e.date.startsWith(m))).slice(-6);
    out.push({
      key: `savings_consistency:${m1}`, kind: 'savings_consistency', confidence: 'verified', tone: 'win',
      title: 'You added to savings every month for three months',
      detail: `Contributions in each of the last three months, compared with ${earlier3} of the three months before.`,
      basis: 'Savings contributions by month. Moves between goals are not counted.',
      evidence: ev.map((e) => ({ table: 'goalContributions', id: e.id, label: 'Savings contribution', date: e.date, amountCents: e.amountCents })),
      href: '/savings', rank: 60,
    });
  }

  // ---- reduced discretionary spending: last month below the average of the three before it
  const discRows = spendingRows(data.transactions, data.categories, `${lastMonths(today, 5)[0]}-01`, lastDay(m1)).filter((r) => r.necessity === 'discretionary');
  const disc = (m: string) => sumCents(discRows.filter((r) => r.tx.date.startsWith(m)).map((r) => r.amount));
  const before = lastMonths(today, 5).slice(0, 3).map(disc);
  if (before.every((b) => b > 0)) {
    const avg = Math.round(sumCents(before) / 3);
    const last = disc(m1);
    if (last < avg * 0.9 && avg - last >= 2_000) {
      out.push({
        key: `discretionary_down:${m1}`, kind: 'discretionary_down', confidence: 'verified', tone: 'win',
        title: 'Discretionary spending was lower last month',
        detail: `${money(last)}, compared with an average of ${money(avg)} in the three months before.`,
        basis: 'Purchases marked discretionary (or in categories that are not essential), less refunds.',
        evidence: discRows.filter((r) => r.tx.date.startsWith(m1)).sort((a, b) => b.amount - a.amount).slice(0, 5).map((r) => ({ table: 'transactions', id: r.tx.id, label: r.tx.description, date: r.tx.date, amountCents: r.amount })),
        href: '/spending', rank: 61,
      });
    }
  }

  // ---- debt milestones reached in the last 60 days
  const views = debtViews(data, today);
  for (const s of milestoneStates(data, views)) {
    const at = s.milestone.achievedAt;
    if (!s.reached || !at || at < addDays(today, -60)) continue;
    out.push({
      key: `debt_milestone:${s.milestone.id}`, kind: 'debt_milestone', confidence: 'verified', tone: 'win',
      title: `Milestone reached: ${s.milestone.label}`,
      detail: `Reached on ${at}.`,
      basis: 'From your debt milestones and the payments recorded.',
      evidence: [{ table: 'debtMilestones', id: s.milestone.id, label: s.milestone.label, date: at }],
      href: '/debt', rank: 55,
    });
  }
  for (const v of views) {
    const paid = data.debtPayments.filter((p) => !p.archived && p.debtId === v.debt.id).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (v.balanceCents > 0 || v.startCents <= 0 || !paid || paid.date < addDays(today, -60)) continue;
    out.push({
      key: `debt_milestone:paid:${v.debt.id}`, kind: 'debt_milestone', confidence: 'verified', tone: 'win',
      title: `${v.debt.name} is paid off`,
      detail: `The balance is ${money(0)} after the payment on ${paid.date}.`,
      basis: 'The debt balance worked out from its payments and charges.',
      evidence: [{ table: 'debts', id: v.debt.id, label: v.debt.name }, { table: 'debtPayments', id: paid.id, label: 'Last payment', date: paid.date, amountCents: paid.amountCents }],
      href: '/debt', rank: 50,
    });
  }

  // ---- changes in regular commitments: subscriptions and bills added or ended in the last 30 days
  const from30 = addDays(today, -30);
  const added = active(data.subscriptions).filter((s) => (s.startDate ?? s.createdAt.slice(0, 10)) >= from30 && s.status !== 'cancelled' && s.status !== 'expired');
  const ended = active(data.subscriptions).filter((s) => s.status === 'cancelled' && s.cancelledOn && s.cancelledOn >= from30);
  const newBills = active(data.bills).filter((b) => b.createdAt.slice(0, 10) >= from30 && !b.isDemo);
  if (added.length + ended.length + newBills.length > 0) {
    const addedMonthly = sumCents(added.map(monthlyCost));
    const endedMonthly = sumCents(ended.map(monthlyCost));
    const parts: string[] = [];
    if (added.length) parts.push(`${added.length} subscription${added.length === 1 ? '' : 's'} added (about ${money(addedMonthly)} a month)`);
    if (ended.length) parts.push(`${ended.length} cancelled (about ${money(endedMonthly)} a month)`);
    if (newBills.length) parts.push(`${newBills.length} new bill${newBills.length === 1 ? '' : 's'}`);
    out.push({
      key: `obligations_changed:${today.slice(0, 7)}:${[...added, ...ended, ...newBills].map((r) => r.id).sort().join(',')}`, kind: 'obligations_changed', confidence: 'verified', tone: ended.length && !added.length && !newBills.length ? 'win' : 'attention',
      title: 'Your regular commitments changed',
      detail: `In the last 30 days: ${parts.join(', ')}.`,
      basis: 'Start, cancellation and creation dates of your subscriptions and bills.',
      evidence: [
        ...added.map((s) => ({ table: 'subscriptions' as const, id: s.id, label: `${s.name} (added)`, date: s.startDate ?? s.createdAt.slice(0, 10), amountCents: monthlyCost(s) })),
        ...ended.map((s) => ({ table: 'subscriptions' as const, id: s.id, label: `${s.name} (cancelled)`, date: s.cancelledOn, amountCents: monthlyCost(s) })),
        ...newBills.map((b) => ({ table: 'bills' as const, id: b.id, label: `${b.name} (new bill)`, date: b.createdAt.slice(0, 10), amountCents: b.amountCents ?? null })),
      ],
      href: '/bills', rank: 45,
    });
  }

  return out.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));
}

/** Insights with what you did with each; dismissed ones are left out unless asked for. */
export function withStates(insights: Insight[], states: InsightState[], includeDismissed = false): Array<Insight & { status: InsightStatus }> {
  const byKey = new Map(active(states).map((s) => [s.insightKey, s]));
  return insights
    .map((i) => ({ ...i, status: byKey.get(i.key)?.status ?? 'new' }))
    .filter((i) => includeDismissed || i.status !== 'dismissed');
}
