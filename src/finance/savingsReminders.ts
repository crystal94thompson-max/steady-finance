import type { AppSettings } from '../db/settings';
import { addMonths, daysBetween, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import type { FinanceData } from './data';
import { entryKind, essentialCosts, goalViews, isContributionEntry, monthsCovered, savingsFunding, savingsOverview, type GoalView } from './savingsMath';

/** What a reminder needs (kept here so priorities.ts can import it without a cycle). */
export interface SavingsTask { id: string; title: string; detail: string; tier: number; date?: ISODate; href?: string }

const defaultMoney = (c: Cents) => `$${(c / 100).toFixed(2)}`;
const inDays = (days: number) => (days === 0 ? 'today' : `in ${days} ${days === 1 ? 'day' : 'days'}`);

/**
 * Optional, low-key savings reminders, following the person's settings: planned expenses coming up,
 * monthly plans with nothing added after the 20th, the monthly check-in, and goals that hold more than
 * their account. Reminders only suggest recording what you did; Steady never moves money.
 */
export function savingsReminders(data: FinanceData, settings: AppSettings, today: ISODate, money: (c: Cents) => string = defaultMoney): SavingsTask[] {
  const prefs = settings.savings;
  const views = goalViews(data, today);
  const active = views.filter((v) => v.status === 'active');
  const tasks: SavingsTask[] = [];

  if (prefs.remindSinking) {
    const due = active.filter((v) => v.sinking && v.goal.targetDate && daysBetween(today, v.goal.targetDate) >= 0 && daysBetween(today, v.goal.targetDate) <= prefs.sinkingDays);
    if (prefs.summary && due.length > 1) {
      tasks.push({ id: `savings-sinking-${today}`, title: `${due.length} planned expenses coming up`, detail: `${due.map((v) => v.goal.name).join(', ')}. ${money(sumCents(due.map((v) => v.progressCents)))} of ${money(sumCents(due.map((v) => v.targetCents)))} set aside.`, tier: 5, date: due[0].goal.targetDate!, href: '/savings' });
    } else {
      for (const v of due) {
        const days = daysBetween(today, v.goal.targetDate!);
        tasks.push({
          id: `savings-sinking-${v.goal.id}-${v.goal.targetDate}`, title: `${v.goal.name} is due ${inDays(days)}`,
          detail: v.remainingCents > 0 ? `${money(v.progressCents)} of ${money(v.targetCents)} set aside. When you pay it, mark the expense as paid.` : 'The full amount is set aside. When you pay it, mark the expense as paid.',
          tier: 5, date: v.goal.targetDate!, href: '/savings',
        });
      }
    }
  }

  if (prefs.remindContributions && Number(today.slice(8, 10)) > 20) {
    const month = today.slice(0, 7);
    const quiet = active.filter((v) => v.monthlyPlanCents > 0 && v.remainingCents > 0 && !v.entries.some((e) => e.date.startsWith(month) && isContributionEntry(e)));
    if (prefs.summary && quiet.length > 1) {
      tasks.push({ id: `savings-plan-${month}`, title: `${quiet.length} goals have nothing added this month`, detail: `${quiet.map((v) => v.goal.name).join(', ')}. Record anything you set aside, or skip this month. Both are fine.`, tier: 6, href: '/savings' });
    } else {
      for (const v of quiet) tasks.push({ id: `savings-plan-${v.goal.id}-${month}`, title: `Anything for ${v.goal.name} this month?`, detail: `The plan is about ${money(v.monthlyPlanCents)} a month. Record it if you set some aside, or skip this month.`, tier: 6, href: '/savings' });
    }
  }

  if (prefs.remindRoutine && views.some((v) => v.status !== 'completed')) {
    const month = today.slice(0, 7);
    const finished = prefs.routine.month === month && prefs.routine.done.includes('adjust');
    if (!finished) tasks.push({ id: `savings-routine-${month}`, title: 'Monthly savings check-in', detail: prefs.routine.month === month ? 'You started it this month. Pick up where you left off.' : 'Five short steps: balances, contributions, planned expenses, progress and plans.', tier: 6, href: '/savings' });
  }

  // Always shown: goals that hold more than their account (a fact to fix, not a judgement).
  const funding = savingsFunding(data);
  if (funding.overCents > 0) {
    const names = funding.accounts.filter((a) => a.overCents > 0).map((a) => a.account.name);
    tasks.push({ id: `savings-over-${today}`, title: 'Goals hold more than their account', detail: `${names.join(', ')}: goals add up to ${money(funding.overCents)} more than the balance. Update the balance or move some out of a goal.`, tier: 5, href: '/savings' });
  }
  return tasks;
}

export interface SavingsEvent { key: string; date: ISODate; label: string; estimate?: boolean }

/** Calendar events: planned expenses and target dates, plus estimated finish dates (labelled as estimates). */
export function savingsEvents(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): SavingsEvent[] {
  const events: SavingsEvent[] = [];
  for (const v of goalViews(data, today)) {
    if (v.status === 'completed') continue;
    const target = v.goal.targetDate;
    if (target && target >= from && target <= to) {
      events.push({ key: `goal-date-${v.goal.id}`, date: target, label: v.sinking ? `Planned expense: ${v.goal.name}` : `Target date: ${v.goal.name}` });
    }
    if (v.status === 'active' && v.remainingCents > 0 && v.estimateDate && v.estimateDate !== target && v.estimateDate >= from && v.estimateDate <= to) {
      events.push({ key: `goal-estimate-${v.goal.id}`, date: v.estimateDate, label: `Estimated reached: ${v.goal.name}`, estimate: true });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

/** The savings report: saved now, added and taken out over the last three months, by goal, and emergency cover. */
export function savingsReport(data: FinanceData, today: ISODate) {
  const views = goalViews(data, today);
  const o = savingsOverview(views);
  const from = addMonths(`${today.slice(0, 7)}-01`, -2);
  const recent = data.goalContributions.filter((e) => !e.archived && e.date >= from && e.date <= today);
  // Moves between goals are not new money, so they are left out of both totals.
  const real = recent.filter((e) => entryKind(e) !== 'reallocation_in' && entryKind(e) !== 'reallocation_out');
  const emergency = views.find((v) => v.type === 'emergency' && v.status !== 'completed') ?? views.find((v) => v.type === 'emergency') ?? null;
  const essentials = emergency ? essentialCosts(data, emergency.goal.essentials, today).totalCents : 0;
  const funding = savingsFunding(data);
  return {
    count: views.length, savedCents: o.savedCents, targetCents: o.targetCents, reached: o.reached,
    addedCents: sumCents(real.filter(isContributionEntry).map((e) => e.amountCents)),
    takenCents: sumCents(real.filter((e) => !isContributionEntry(e)).map((e) => e.amountCents)),
    goals: views.map((v: GoalView) => ({ id: v.goal.id, name: v.goal.name, savedCents: v.savedCents, targetCents: v.targetCents, share: v.share, status: v.status })),
    emergencyMonths: emergency && essentials > 0 ? monthsCovered(emergency.savedCents, essentials) : null,
    overCents: funding.overCents,
  };
}
