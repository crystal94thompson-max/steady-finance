import { addDays, daysBetween, daysInMonth, fromISODate, type ISODate } from '../lib/dates';
import { isContributionEntry, isLiveGoal, monthlyPlanCents } from './savingsMath';
import { sumCents, type Cents } from '../lib/money';
import { nextScheduledPayday } from './income';
import { billFunding } from './billFunding';
import { coveredKeys, openBillsThrough } from './recurring';
import { chargeAmount, chargeDates, isCharging } from './subscriptions';
import { active, type FinanceData } from './data';
import { balanceAgeDays, currentBalance, hasKnownBalance, isBalanceStale, isLiability, isSpendable, pendingOutflow } from './ledger';
import { inMonth, monthKeyOf } from './period';
import { budgetStatus, hasBudget } from './spending';
import { allocationStates, envelopeStatuses } from './allocations';

export type SafeToSpendStatus = 'complete' | 'estimate' | 'incomplete' | 'empty';

export interface SafeLine {
  key: 'cash' | 'pending' | 'bills' | 'reserved' | 'debts' | 'savings' | 'subscriptions' | 'essentials' | 'envelopes';
  label: string;
  /** Positive amounts add, negative amounts are set aside. */
  amount: Cents;
  items: Array<{ label: string; amount: Cents; date?: ISODate }>;
}

export interface SafeToSpendResult {
  status: SafeToSpendStatus;
  amount: Cents;
  perDay: Cents;
  until: ISODate;
  untilReason: 'payday' | 'month-end';
  days: number;
  lines: SafeLine[];
  /** Information that must be added before the number can be trusted. */
  missing: Array<{ key: string; message: string; to: string }>;
  /** Assumptions that make this an estimate. */
  warnings: string[];
  /** Projected income — shown separately, never included in the amount. */
  projected: { date: ISODate; amount: Cents; name: string } | null;
}

/** Default days before an everyday balance is flagged; each account type has its own window (accountTypes.ts). */
export const STALE_BALANCE_DAYS = 14;

/**
 * Money that can be spent freely from now until the next payday, using only money you
 * already have. Projected income is reported separately and is never added in.
 */
export function computeSafeToSpend(data: FinanceData, today: ISODate, options: { weekStartsOn?: 0 | 1 } = {}): SafeToSpendResult {
  const transactions = data.transactions.filter((t) => !t.archived);
  const accounts = active(data.accounts);
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const spendable = accounts.filter(isSpendable);
  const paidFromCash = (accountId: string | null | undefined) => !accountId || !isLiability(accountById.get(accountId));

  const missing: SafeToSpendResult['missing'] = [];
  const warnings: string[] = [];

  // Horizon: until the day before the next payday (or the end of the month if no payday is set).
  const tomorrow = addDays(today, 1);
  // Future income is never counted as money you have; it only sets how far ahead to look.
  const paydays = active(data.incomeSources)
    .map((s) => {
      const scheduled = nextScheduledPayday(s, tomorrow);
      const expected = (data.paychecks ?? []).filter((p) => !p.archived && !p.skipped && p.incomeSourceId === s.id && p.expectedDate >= tomorrow).map((p) => p.expectedDate).sort()[0] ?? null;
      const date = [scheduled, expected].filter((d): d is string => Boolean(d)).sort()[0] ?? null;
      const stored = date ? (data.paychecks ?? []).find((p) => !p.archived && p.incomeSourceId === s.id && p.expectedDate === date) : undefined;
      if (stored?.skipped) return { s, date: null, amount: 0 };
      return { s, date, amount: stored?.expectedCents ?? s.amountCents };
    })
    .filter((p): p is { s: (typeof p)['s']; date: string; amount: number } => Boolean(p.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  const next = paydays[0];
  const monthEnd = `${monthKeyOf(today)}-${String(daysInMonth(fromISODate(today).getFullYear(), fromISODate(today).getMonth())).padStart(2, '0')}`;
  const until = next ? addDays(next.date, -1) : monthEnd;
  const untilReason = next ? 'payday' : 'month-end';
  if (!next) warnings.push('No upcoming payday is set, so this covers the rest of the month.');
  const days = Math.max(1, daysBetween(today, until) + 1);

  // 1. Money you have now.
  if (spendable.length === 0) missing.push({ key: 'accounts', message: 'Add a checking or cash account with its current balance.', to: '/accounts' });
  for (const a of spendable.filter((acc) => !hasKnownBalance(acc))) {
    missing.push({ key: `balance-${a.id}`, message: `Add the current balance for ${a.name}.`, to: '/accounts' });
  }
  const cashItems = spendable.map((a) => ({ label: a.name, amount: currentBalance(a, transactions) }));
  for (const a of spendable) {
    if (isBalanceStale(a, today)) warnings.push(`The balance for ${a.name} was last checked ${balanceAgeDays(a, today)} days ago.`);
  }

  // 2. Pending money out.
  const pendingItems = spendable.map((a) => ({ label: a.name, amount: -pendingOutflow(a, transactions) })).filter((i) => i.amount !== 0);

  // 3. Bills due by the horizon (including overdue), paid from cash: what is still owed on each.
  const billItems: SafeLine['items'] = [];
  for (const item of openBillsThrough(data, until, today)) {
    if (!paidFromCash(item.accountId)) continue;
    billItems.push({ label: item.status === 'partial' ? `${item.title} (rest of it)` : item.title, amount: -item.remainingCents, date: item.date });
    if (item.variable && !item.occurrence?.amountIsActual) warnings.push(`${item.title} changes each time; its usual amount is used.`);
  }

  // 3b. Money already set aside from paychecks for bills due after then. It is not free to spend.
  const reservedItems: SafeLine['items'] = billFunding(data, today)
    .filter((f) => f.item.date > until && f.reservedCents > 0 && paidFromCash(f.item.accountId))
    .map((f) => ({ label: f.item.title, amount: -f.reservedCents, date: f.item.date }));
  // Paycheck allocations for later debt payments and subscriptions (bills are counted just above),
  // and other set-aside money. Plans on paychecks that have not arrived are not money yet, so they are left out.
  const states = allocationStates(data, today);
  for (const st of states.values()) {
    const a = st.allocation;
    if (st.reservedCents <= 0) continue;
    if ((a.targetType === 'debt' || a.targetType === 'subscription') && a.dueDate && a.dueDate > until) reservedItems.push({ label: a.label, amount: -st.reservedCents, date: a.dueDate });
    if (a.targetType === 'none') reservedItems.push({ label: a.label, amount: -st.reservedCents });
  }

  // 4. Scheduled debt payments by the horizon (a debt that a bill stands for is counted with the bills).
  const covered = coveredKeys(data.bills);
  const debtItems: SafeLine['items'] = [];
  for (const debt of active(data.debts).filter((d) => d.balanceCents > 0 && !covered.has(`debts:${d.id}`))) {
    if (!debt.nextDueDate) {
      missing.push({ key: `debt-${debt.id}`, message: `Add the next payment date for ${debt.name}.`, to: '/debt' });
      continue;
    }
    if (debt.nextDueDate <= until) debtItems.push({ label: debt.name, amount: -Math.min(debt.minimumPaymentCents, debt.balanceCents), date: debt.nextDueDate });
  }

  // 5. Savings still to set aside this month.
  const monthKey = monthKeyOf(today);
  const savingsItems: SafeLine['items'] = [];
  // Paused and reached goals ask for nothing.
  for (const goal of data.goals.filter(isLiveGoal)) {
    const plan = monthlyPlanCents(goal, data.incomeSources);
    if (!plan || goal.savedCents + (goal.spentCents ?? 0) >= goal.targetCents) continue;
    const contributed = sumCents(data.goalContributions.filter((c) => !c.archived && c.goalId === goal.id && inMonth(c.date, monthKey) && isContributionEntry(c)).map((c) => c.amountCents));
    const remaining = Math.max(0, plan - contributed);
    if (remaining > 0) savingsItems.push({ label: goal.name, amount: -remaining });
  }
  // Money set aside from paychecks for a goal and not moved yet. The larger of that and the
  // monthly plan is kept back, never both.
  for (const goal of data.goals.filter((g) => !g.archived)) {
    const held = sumCents([...states.values()].filter((st) => st.allocation.targetType === 'goal' && st.allocation.targetId === goal.id).map((st) => st.reservedCents));
    if (held <= 0) continue;
    const item = savingsItems.find((i) => i.label === goal.name);
    if (!item) savingsItems.push({ label: goal.name, amount: -held });
    else if (held > -item.amount) item.amount = -held;
  }

  // 6. Subscriptions renewing by the horizon, charged to cash.
  const subItems: SafeLine['items'] = [];
  for (const sub of data.subscriptions.filter((s) => isCharging(s) && !covered.has(`subscriptions:${s.id}`))) {
    if (!paidFromCash(sub.accountId)) continue;
    for (const date of chargeDates(sub, today, until)) {
      subItems.push({ label: sub.name, amount: -chargeAmount(sub), date });
    }
  }

  // 7. Essential spending still needed (rest of each essential budget, for the part of the month covered).
  const essentialItems: SafeLine['items'] = [];
  // Each essential budget is looked at in its own period (week, paycheck, month…). Spending that is
  // already counted above (bill and subscription payments) is in `spent`, so nothing is reserved twice.
  // Envelopes: money given to them from paychecks that arrived, less what was spent from them.
  const envelopes = envelopeStatuses(data, today, states);
  const envelopeItems: SafeLine['items'] = envelopes.filter((e) => e.remainingCents > 0).map((e) => ({ label: e.envelope.name, amount: -e.remainingCents }));
  // A budget category with an envelope is covered by the envelope.
  const inEnvelope = new Set(envelopes.flatMap((e) => e.envelope.categoryIds ?? []));
  for (const category of active(data.categories).filter((c) => c.isEssential && !c.parentId && hasBudget(c) && !inEnvelope.has(c.id))) {
    const status = budgetStatus(category, data, { today, weekStartsOn: options.weekStartsOn ?? 0, warnAtBps: 8000 });
    const remaining = Math.max(0, status.remainingCents);
    const periodLeft = daysBetween(today, status.period.end) + 1;
    const reserve = Math.round(remaining * Math.min(1, days / Math.max(1, periodLeft)));
    if (reserve > 0) essentialItems.push({ label: category.name, amount: -reserve });
  }

  const line = (key: SafeLine['key'], label: string, items: SafeLine['items']): SafeLine => ({ key, label, items, amount: sumCents(items.map((i) => i.amount)) });
  const lines = [
    line('cash', 'Money in your accounts now', cashItems),
    line('pending', 'Pending, not yet taken out', pendingItems),
    line('bills', 'Bills due before then', billItems),
    line('reserved', 'Set aside from paychecks for later bills', reservedItems),
    line('debts', 'Debt payments due before then', debtItems),
    line('savings', 'Savings still to set aside this month', savingsItems),
    line('subscriptions', 'Subscriptions renewing before then', subItems),
    line('essentials', 'Essential spending still needed', essentialItems),
    line('envelopes', 'Set aside in envelopes', envelopeItems),
  ];
  const amount = sumCents(lines.map((l) => l.amount));

  const hasAnyData = accounts.length + data.bills.length + data.incomeSources.length + data.debts.length > 0;
  const status: SafeToSpendStatus = !hasAnyData ? 'empty' : missing.length > 0 ? 'incomplete' : warnings.length > 0 ? 'estimate' : 'complete';

  return {
    status,
    amount,
    perDay: amount > 0 ? Math.floor(amount / days) : 0,
    until,
    untilReason,
    days,
    lines,
    missing,
    warnings: [...new Set(warnings)],
    projected: next ? { date: next.date, amount: next.amount, name: next.s.name } : null,
  };
}
