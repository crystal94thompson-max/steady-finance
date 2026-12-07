import type { AppSettings } from '../db/settings';
import { addDays, daysBetween, type ISODate } from '../lib/dates';
import type { FinanceData } from './data';
import { buildObligations, type Obligation } from './obligations';
import { paycheckViews } from './income';
import { debtReminders } from './debtReminders';
import { savingsReminders } from './savingsReminders';
import { calendarPriorityTasks } from './calendarPriorities';
import { balanceAgeDays, hasKnownBalance, isBalanceStale, isSpendable } from './ledger';
import { weekStart } from './period';
import { budgetStatuses, reviewInbox, WEEKLY_REVIEW_ITEMS } from './spending';

export type QuickActionType = 'transaction' | 'billPayment' | 'paycheck' | 'balance' | 'debtPayment' | 'savings' | 'subscriptionCharge';

export interface ActionRequest {
  type: QuickActionType;
  prefill?: Record<string, unknown>;
}

export interface PriorityTask {
  id: string;
  title: string;
  detail: string;
  /** Lower comes first. */
  tier: number;
  date?: ISODate;
  action?: ActionRequest;
  reminderId?: string;
  routineItemId?: string;
  /** A page to open instead of a quick action. */
  href?: string;
}

/** Days without a new entry before the optional "log your spending" note. */
export const LOG_REMINDER_DAYS = 3;

/**
 * At most one gentle, opt-in spending note a day (all are off by default).
 * Budget notes come first, then the weekly review, then logging.
 */
export function spendingReminder(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask | null {
  const prefs = settings.spending;
  if (prefs.notifyBudgets) {
    const attention = budgetStatuses(data, { today, weekStartsOn: settings.weekStartsOn, warnAtBps: prefs.warnAtBps }).filter((s) => s.level === 'warn' || s.level === 'over');
    if (attention.length) {
      const names = attention.slice(0, 2).map((s) => s.category.name).join(' and ') + (attention.length > 2 ? ` and ${attention.length - 2} more` : '');
      return { id: `spend-budgets-${today}`, title: `Have a look at ${names}`, detail: `${attention.length === 1 ? 'This budget is' : 'These budgets are'} close to or past the plan for this period. You can move money between budgets if it helps.`, tier: 7, href: '/spending' };
    }
  }
  if (prefs.remindWeeklyReview) {
    const week = weekStart(today, settings.weekStartsOn);
    const done = prefs.weeklyReview.week === week ? prefs.weeklyReview.done : [];
    const inboxEmpty = reviewInbox(data.transactions).length === 0;
    const left = WEEKLY_REVIEW_ITEMS.filter((i) => !done.includes(i.id) && !(i.id === 'inbox' && inboxEmpty)).length;
    if (left > 0 && daysBetween(week, today) >= 5) {
      return { id: `spend-review-${week}`, title: 'Weekly spending review', detail: `${left} short ${left === 1 ? 'step' : 'steps'} left on this week's checklist, whenever you have a few minutes.`, tier: 7, href: '/spending' };
    }
  }
  if (prefs.remindToLog) {
    const entries = data.transactions.filter((t) => !t.archived && (t.kind === 'expense' || t.kind === 'refund'));
    if (entries.length) {
      const last = entries.reduce((m, t) => (t.createdAt > m ? t.createdAt : m), '').slice(0, 10);
      const gap = daysBetween(last, today);
      if (gap >= LOG_REMINDER_DAYS) {
        return { id: `spend-log-${today}`, title: 'Add any recent spending', detail: `Nothing new has been entered for ${gap} days. If there is nothing to add, that is fine too.`, tier: 7, action: { type: 'transaction' } };
      }
    }
  }
  return null;
}

export const MAX_PRIORITIES = 3;

/**
 * The few things that matter most today, most urgent first.
 * Tasks disappear on their own once the underlying record is updated.
 */
function billPrefill(item: Obligation): Record<string, string> {
  const prefill: Record<string, string> = { billId: item.sourceId, dueDate: item.date };
  if (item.occurrenceId) prefill.occurrenceId = item.occurrenceId;
  if (item.amountCents != null) prefill.amount = (item.amountCents / 100).toFixed(2);
  return prefill;
}

/**
 * Opt-in payday notes: a paycheck that arrived in the last two weeks and still has money
 * without a job (or no plan yet), and a gentle heads-up the day before payday.
 */
export function paydayReminders(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask[] {
  if (!settings.paycheck.remindPayday) return [];
  const tasks: PriorityTask[] = [];
  // Paychecks can arrive early or late, so look by the date they arrived as well as the expected date.
  for (const p of paycheckViews(data, addDays(today, -31), addDays(today, 31))) {
    const arrived = p.receivedDate ?? p.expectedDate;
    if (p.received && !p.finalized && p.unallocatedCents > 0 && arrived >= addDays(today, -14) && arrived <= today) {
      tasks.push({
        id: `payday-plan-${p.key}`, title: `Give your ${p.name} paycheck a plan`,
        detail: p.allocations.length ? 'Part of it has no job yet. The payday routine takes it one step at a time.' : 'It arrived. The payday routine walks through it one step at a time.',
        tier: 3, date: p.receivedDate ?? p.expectedDate, href: '/paycheck',
      });
    } else if (!p.received && p.expectedDate === addDays(today, 1)) {
      tasks.push({ id: `payday-soon-${p.key}`, title: `${p.name} payday is tomorrow`, detail: 'You can plan it now. Nothing counts until it arrives.', tier: 6, date: p.expectedDate, href: '/paycheck' });
    }
  }
  return tasks;
}

export function buildPriorities(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask[] {
  const tasks: PriorityTask[] = [];
  const soon = settings.reminders.dueSoonDays;

  const obligations = buildObligations(data, today);
  for (const item of obligations) {
    const days = daysBetween(today, item.date);
    const when = days < 0 ? `was due ${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ago` : days === 0 ? 'is due today' : `is due in ${days} ${days === 1 ? 'day' : 'days'}`;
    if (item.kind === 'bill') {
      if (days > soon) continue;
      if (item.autopay) {
        if (days < 0) tasks.push({ id: item.key, title: `Check that ${item.title} was paid`, detail: `It is on autopay and ${when}. If it went through, record it as paid.`, tier: 3, date: item.date, action: { type: 'billPayment', prefill: billPrefill(item) } });
        continue;
      }
      tasks.push({ id: item.key, title: item.partial ? `Pay the rest of ${item.title}` : `Pay ${item.title}`, detail: `This bill ${when}.`, tier: days < 0 ? 1 : days === 0 ? 2 : 4, date: item.date, action: { type: 'billPayment', prefill: billPrefill(item) } });
    } else if (item.kind === 'debt') {
      // Debt payments, promotional rates and the monthly check-in follow the debt settings (below).
      continue;
    } else if (item.kind === 'payday' && days <= 0) {
      tasks.push({ id: item.key, title: `Log your ${item.title} paycheck`, detail: days === 0 ? 'Payday is today.' : `Payday was ${item.date}. Log it once the money arrives.`, tier: 3, date: item.date, action: { type: 'paycheck', prefill: { incomeSourceId: item.sourceId, scheduledDate: item.date } } });
    } else if (item.kind === 'reminder' && days <= 0) {
      tasks.push({ id: item.key, title: item.title, detail: days < 0 ? `This reminder ${when}.` : 'Due today.', tier: days < 0 ? 1 : 2, date: item.date, reminderId: item.sourceId });
    } else if (item.kind === 'subscription' && item.required && item.key.startsWith('sub-deadline-') && days <= soon) {
      tasks.push({ id: item.key, title: item.title, detail: `If you plan to cancel, the last day is ${days === 0 ? 'today' : `in ${days} days`}. Steady cannot cancel it for you.`, tier: 4, date: item.date });
    } else if (item.kind === 'subscription' && item.required && days <= soon) {
      tasks.push({ id: item.key, title: `Decide on ${item.title.replace(' (free trial ends)', '')}`, detail: `The free trial ends ${days === 0 ? 'today' : `in ${days} days`}. Keep it or cancel before it charges.`, tier: 4, date: item.date });
    }
  }

  for (const account of data.accounts.filter((a) => !a.archived)) {
    if (account.draft || !hasKnownBalance(account)) {
      if (isSpendable(account)) tasks.push({ id: `setup-${account.id}`, title: `Finish setting up ${account.name}`, detail: 'Its current balance is still needed for safe-to-spend.', tier: 5, action: { type: 'balance', prefill: { accountId: account.id } } });
      continue;
    }
    // Only everyday accounts become tasks; other stale balances are flagged on the Accounts page.
    if (isSpendable(account) && isBalanceStale(account, today)) {
      tasks.push({ id: `balance-${account.id}`, title: `Update the ${account.name} balance`, detail: `Last checked ${balanceAgeDays(account, today)} days ago. A fresh balance keeps safe-to-spend accurate.`, tier: 5, action: { type: 'balance', prefill: { accountId: account.id } } });
    }
  }

  if (settings.checkin.enabled) {
    const done = settings.checkin.progress.date === today ? settings.checkin.progress.done : [];
    for (const item of settings.checkin.items.filter((i) => i.required && !done.includes(i.id))) {
      tasks.push({ id: `routine-${item.id}`, title: item.label, detail: 'Part of your daily check-in.', tier: 6, routineItemId: item.id });
    }
  }

  const spending = spendingReminder(data, settings, today);
  if (spending) tasks.push(spending);
  tasks.push(...paydayReminders(data, settings, today));
  tasks.push(...debtReminders(data, settings, today, obligations));
  tasks.push(...savingsReminders(data, settings, today));
  tasks.push(...calendarPriorityTasks(data, settings, today));

  const skipped = settings.dashboard.skipped.date === today ? settings.dashboard.skipped.ids : [];
  return tasks
    .filter((t) => !skipped.includes(t.id))
    .sort((a, b) => a.tier - b.tier || (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.title.localeCompare(b.title));
}
