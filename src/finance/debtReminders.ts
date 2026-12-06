import type { AppSettings } from '../db/settings';
import { daysBetween, type ISODate } from '../lib/dates';
import { formatBps, sumCents, type Cents } from '../lib/money';
import type { FinanceData } from './data';
import { debtViews, optionsFromStrategy, simDebtsFrom, simulatePayoff } from './debtMath';
import type { Obligation } from './obligations';

/** What a reminder needs (kept here so priorities.ts can import it without a cycle). */
export interface DebtTask {
  id: string;
  title: string;
  detail: string;
  tier: number;
  date?: ISODate;
  action?: { type: 'debtPayment'; prefill: Record<string, unknown> };
  href?: string;
}

const inDays = (days: number) => (days < 0 ? `was due ${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ago` : days === 0 ? 'is due today' : `is due in ${days} ${days === 1 ? 'day' : 'days'}`);

/**
 * Debt reminders, following the person's settings: payments coming up (overdue ones always show),
 * promotional rates ending, and the monthly check-in. With "summary" on, upcoming payments
 * become one line. Reminders only ever suggest recording a payment you made; nothing is paid.
 */
export function debtReminders(data: FinanceData, settings: AppSettings, today: ISODate, obligations: Obligation[], money: (c: Cents) => string = (c) => `$${(c / 100).toFixed(2)}`): DebtTask[] {
  const prefs = settings.debt;
  const tasks: DebtTask[] = [];
  const upcoming: Obligation[] = [];
  for (const item of obligations.filter((o) => o.kind === 'debt')) {
    const days = daysBetween(today, item.date);
    if (days < 0) {
      tasks.push(item.autopay
        ? { id: item.key, title: `Check that the ${item.title} went through`, detail: `It is set to pay automatically and ${inDays(days)}. If it did, record it.`, tier: 3, date: item.date, action: { type: 'debtPayment', prefill: { debtId: item.sourceId } } }
        : { id: item.key, title: `Make the ${item.title}`, detail: `The required payment ${inDays(days)}.`, tier: 1, date: item.date, action: { type: 'debtPayment', prefill: { debtId: item.sourceId } } });
      continue;
    }
    if (!prefs.remindPayments || days > prefs.paymentDays || item.autopay) continue;
    upcoming.push(item);
  }
  if (prefs.summary && upcoming.length > 1) {
    const total = sumCents(upcoming.map((u) => u.amountCents ?? 0));
    tasks.push({ id: `debt-summary-${today}`, title: `${upcoming.length} debt payments coming up`, detail: `${money(total)} in the next ${prefs.paymentDays} days: ${upcoming.map((u) => u.title.replace(/ payment.*$/, '')).join(', ')}.`, tier: 4, date: upcoming[0].date, href: '/debt' });
  } else {
    for (const item of upcoming) {
      const days = daysBetween(today, item.date);
      tasks.push({ id: item.key, title: `Make the ${item.title}`, detail: `The required payment ${inDays(days)}.`, tier: days === 0 ? 2 : 4, date: item.date, action: { type: 'debtPayment', prefill: { debtId: item.sourceId } } });
    }
  }

  if (prefs.remindPromo) {
    for (const d of data.debts.filter((x) => !x.archived && (x.status ?? 'active') === 'active' && x.promoEndDate && x.promoAprBps != null)) {
      const days = daysBetween(today, d.promoEndDate!);
      if (days < 0 || days > prefs.promoDays) continue;
      tasks.push({
        id: `debt-promo-${d.id}-${d.promoEndDate}`, title: `The promotional rate on ${d.name} ends ${days === 0 ? 'today' : `in ${days} days`}`,
        detail: `After that the rate is ${formatBps(d.aprBps ?? 0)}. The plan and estimates already include the change.`, tier: 5, date: d.promoEndDate!, href: '/debt',
      });
    }
  }

  if (prefs.remindRoutine && data.debts.some((d) => !d.archived && (d.status ?? 'active') === 'active')) {
    const month = today.slice(0, 7);
    const finished = prefs.routine.month === month && prefs.routine.done.includes('projection');
    if (!finished) tasks.push({ id: `debt-routine-${month}`, title: 'Monthly debt check-in', detail: prefs.routine.month === month ? 'You started it this month. Pick up where you left off.' : 'Six short steps: balances, payments, extra money and the updated estimate.', tier: 6, href: '/debt' });
  }
  return tasks;
}

export interface DebtEvent { key: string; date: ISODate; label: string; estimate?: boolean }

/** Calendar events beyond the payments themselves: promotional rates ending, last installments and estimated payoff dates. */
export function debtEvents(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): DebtEvent[] {
  const events: DebtEvent[] = [];
  const views = debtViews(data, today);
  for (const v of views) {
    const d = v.debt;
    if (d.promoEndDate && d.promoAprBps != null && d.promoEndDate >= from && d.promoEndDate <= to) {
      events.push({ key: `debt-promo-${d.id}`, date: d.promoEndDate, label: `Promotional rate ends: ${d.name}` });
    }
    if (v.finalInstallmentDate && v.finalInstallmentDate >= from && v.finalInstallmentDate <= to && v.installments.some((i) => !i.paid)) {
      events.push({ key: `debt-final-${d.id}`, date: v.finalInstallmentDate, label: `Last payment: ${d.name}` });
    }
  }
  // Estimated payoff dates from the plan you follow (on the first of the month; an estimate).
  const strategy = data.debtStrategies.find((s) => s.active && !s.archived) ?? null;
  const result = simulatePayoff(simDebtsFrom(views, today), optionsFromStrategy(strategy, today));
  for (const p of result.perDebt) {
    if (!p.payoffMonth) continue;
    const view = views.find((v) => v.debt.id === p.id);
    if (!view || view.finalInstallmentDate) continue;
    const date = `${p.payoffMonth}-01` < today ? today : `${p.payoffMonth}-01`;
    if (date >= from && date <= to) events.push({ key: `debt-payoff-${p.id}`, date, label: `Estimated paid off: ${view.debt.name}`, estimate: true });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

