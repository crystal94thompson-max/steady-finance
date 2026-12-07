import { PRIORITY_RULES, type AppSettings, type PriorityRuleKey } from '../../db/settings';
import type { PriorityState } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import { formatMoney, type Cents } from '../../lib/money';
import { obligationFunding } from '../allocations';
import { active, type FinanceData } from '../data';
import { buildPriorities, type PriorityTask } from '../priorities';
import { computeSafeToSpend } from '../safeToSpend';
import { reviewInbox } from '../spending';
import { isCharging, nextChargeDate } from '../subscriptions';

/**
 * The priority engine: the few things that matter most, each with the rule that put it there and
 * why it matters. One main priority and up to three more. Built only from your records; you can
 * dismiss, snooze or reorder any of them, and those choices are kept.
 */

export const PRIORITY_RULE_LABELS: Record<PriorityRuleKey, string> = {
  overdue: 'Overdue payments and tasks',
  due_soon: 'Required payments coming up',
  reserve: 'Money not yet set aside for what is due',
  paycheck: 'Paychecks without a plan',
  review: 'Transactions to review',
  balance: 'Balances that are out of date',
  renewal: 'Subscription renewals coming up',
  routine: 'Routines not finished',
  other: 'Other notes and reminders',
};

export const PRIORITY_RULE_WHY: Record<PriorityRuleKey, string> = {
  overdue: 'It is past its date. Dealing with it first can avoid late fees and keeps your records right.',
  due_soon: 'It is a required payment and it is due soon.',
  reserve: 'It is due soon and the money for it is not set aside yet, so it could be spent on something else by accident.',
  paycheck: 'Money that has arrived without a plan is easy to spend without meaning to.',
  review: 'Entries without a category leave gaps in your budgets and reports.',
  balance: 'Safe to spend and the cash-flow projection use this balance; an old one can make them wrong.',
  renewal: 'It renews soon. If you still want it there is nothing to do; if not, now is the time to decide.',
  routine: 'It is part of a routine you set up.',
  other: 'A note or reminder you chose to get.',
};

export interface SmartPriority extends PriorityTask {
  rule: PriorityRuleKey;
  why: string;
  /** About how many minutes it takes. */
  minutes: number;
  /** Your own position, when you reordered. */
  rank: number | null;
}

/** Which rule a task from the existing reminder helpers belongs to. */
export function ruleOf(task: PriorityTask, today: ISODate): PriorityRuleKey {
  const late = task.date != null && task.date < today;
  if (task.id.startsWith('balance-') || task.id.startsWith('setup-')) return 'balance';
  if (task.id.startsWith('payday-plan-') || task.action?.type === 'paycheck') return 'paycheck';
  if (task.id.startsWith('routine-') || task.id.startsWith('cal-routine') || task.id.includes('-routine-')) return late ? 'overdue' : 'routine';
  if (task.id.startsWith('spend-review') || task.id.startsWith('spend-log') || task.id.startsWith('review-')) return 'review';
  if (task.id.startsWith('sub-') || task.title.startsWith('Decide on ')) return 'renewal';
  if (task.action?.type === 'billPayment' || task.action?.type === 'debtPayment' || task.action?.type === 'subscriptionCharge' || task.reminderId) return late ? 'overdue' : 'due_soon';
  if (late && task.tier <= 3) return 'overdue';
  return 'other';
}

const MINUTES: Record<PriorityRuleKey, number> = { overdue: 3, due_soon: 3, reserve: 5, paycheck: 10, review: 5, balance: 2, renewal: 3, routine: 10, other: 3 };

/** Extra tasks for rules the older helpers do not cover. */
function extraTasks(data: FinanceData, settings: AppSettings, today: ISODate): PriorityTask[] {
  const out: PriorityTask[] = [];
  const days = settings.priorities.upcomingDays;
  const money = (c: Cents) => formatMoney(c, { currency: settings.currency, locale: settings.locale });

  // Money not set aside. With paycheck plans in use: bills due soon with nothing set aside or planned.
  // Without them: only when what is due is more than the money in everyday accounts.
  if (data.paycheckAllocations.some((a) => !a.archived)) {
    for (const f of obligationFunding(data, today, today, addDays(today, days))) {
      if (f.stillNeededCents <= 0 || f.reservedCents + f.paidCents + f.plannedCents > 0) continue;
      out.push({
        id: `reserve-${f.key}`, title: `Set aside money for ${f.item.title}`, tier: 3, date: f.deadline, href: '/paycheck?view=funding',
        detail: `${money(f.stillNeededCents)} is due ${f.deadline === today ? 'today' : `on ${f.deadline}`} and no paycheck has money set aside for it yet.`,
      });
    }
  } else {
    const safe = computeSafeToSpend(data, today, { weekStartsOn: settings.weekStartsOn });
    if (safe.status !== 'empty' && safe.amount < 0) {
      out.push({ id: `reserve-total-${today}`, title: 'Upcoming bills are more than your everyday money', tier: 3, href: '/calendar?view=upcoming', detail: `Bills and payments due before ${safe.until} are ${money(-safe.amount)} more than what is in your everyday accounts now.` });
    }
  }

  const inbox = reviewInbox(data.transactions);
  if (inbox.length) {
    out.push({ id: `review-inbox-${today}`, title: `Review ${inbox.length} ${inbox.length === 1 ? 'transaction' : 'transactions'}`, tier: 6, href: '/automation?view=transactions', detail: `${inbox.length === 1 ? 'It needs' : 'They need'} a category, an account or a check. Suggestions are ready where Steady has one.` });
  }

  for (const sub of active(data.subscriptions)) {
    if (!isCharging(sub) || sub.status === 'trial') continue;
    const next = nextChargeDate(sub, today);
    if (!next || daysBetween(today, next) > days) continue;
    out.push({ id: `sub-renew-${sub.id}-${next}`, title: `${sub.name} renews ${next === today ? 'today' : `on ${next}`}`, tier: 7, date: next, href: '/subscriptions', detail: `${money(sub.amountCents)} will be charged if it renews. Steady cannot cancel it for you.` });
  }
  return out;
}

/**
 * Every priority, in order: your own order first (for the ones you moved), then by the rule order
 * you chose, how urgent each one is, and its date. Dismissed and snoozed ones are left out.
 */
export function smartPriorities(data: FinanceData, settings: AppSettings, today: ISODate): SmartPriority[] {
  const prefs = settings.priorities;
  const order = [...prefs.order.filter((r) => PRIORITY_RULES.includes(r)), ...PRIORITY_RULES.filter((r) => !prefs.order.includes(r))];
  const states = new Map<string, PriorityState>(data.priorityStates.filter((s) => !s.archived).map((s) => [s.priorityKey, s]));
  const seen = new Set<string>();
  const all: SmartPriority[] = [];
  for (const task of [...buildPriorities(data, settings, today), ...extraTasks(data, settings, today)]) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    const rule = ruleOf(task, today);
    if (prefs.disabled.includes(rule)) continue;
    const state = states.get(task.id);
    if (state?.status === 'dismissed') continue;
    if (state?.status === 'snoozed' && state.snoozedUntil && state.snoozedUntil > today) continue;
    all.push({ ...task, rule, why: PRIORITY_RULE_WHY[rule], minutes: MINUTES[rule], rank: state?.rank ?? null });
  }
  return all.sort((a, b) =>
    (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)
    || order.indexOf(a.rule) - order.indexOf(b.rule)
    || a.tier - b.tier
    || (a.date ?? '9999').localeCompare(b.date ?? '9999')
    || a.title.localeCompare(b.title));
}

/** One main priority and up to three more. */
export function priorityView(list: SmartPriority[], secondaryCount: number): { primary: SmartPriority | null; secondary: SmartPriority[]; more: number } {
  const n = Math.max(0, Math.min(3, secondaryCount));
  return { primary: list[0] ?? null, secondary: list.slice(1, 1 + n), more: Math.max(0, list.length - 1 - n) };
}

/** New ranks after moving one priority up or down among those shown. */
export function reorderRanks(shown: Array<Pick<SmartPriority, 'id'>>, id: string, dir: -1 | 1): Array<{ id: string; rank: number }> {
  const ids = shown.map((s) => s.id);
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids.map((x, k) => ({ id: x, rank: k }));
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return ids.map((x, k) => ({ id: x, rank: k }));
}
