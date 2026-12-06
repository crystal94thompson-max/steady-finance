import type { AppSettings } from '../db/settings';
import { daysBetween, type ISODate } from '../lib/dates';
import type { FinanceData } from './data';
import { buildObligations, type Obligation } from './obligations';
import { balanceAgeDays, hasKnownBalance, isBalanceStale, isSpendable } from './ledger';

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

export function buildPriorities(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask[] {
  const tasks: PriorityTask[] = [];
  const soon = settings.reminders.dueSoonDays;

  for (const item of buildObligations(data, today)) {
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
      if (days > soon) continue;
      tasks.push({ id: item.key, title: `Make the ${item.title}`, detail: `The minimum payment ${when}.`, tier: days < 0 ? 1 : days === 0 ? 2 : 4, date: item.date, action: { type: 'debtPayment', prefill: { debtId: item.sourceId } } });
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

  const skipped = settings.dashboard.skipped.date === today ? settings.dashboard.skipped.ids : [];
  return tasks
    .filter((t) => !skipped.includes(t.id))
    .sort((a, b) => a.tier - b.tier || (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.title.localeCompare(b.title));
}
