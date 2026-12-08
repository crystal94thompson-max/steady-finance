import type { DashboardPrefs } from '../../db/settings';

export type SectionId = 'gettingStarted' | 'priorities' | 'safeToSpend' | 'quickActions' | 'obligations' | 'paycheckLeft' | 'routines' | 'overview' | 'allocation' | 'budget' | 'trend' | 'debt' | 'savings' | 'subscriptions' | 'netWorth';

export interface SectionDef {
  id: SectionId;
  title: string;
  /** What the section is for, shown in the Customize dialog. */
  description: string;
  /** Half-width sections sit side by side on wide screens. */
  width: 'full' | 'half';
  /** Optional sections are marked as such; the rest are about things that need doing. */
  optional: boolean;
  /** Uses the month selector. */
  monthly?: boolean;
}

export const SECTIONS: SectionDef[] = [
  { id: 'gettingStarted', title: 'Getting started', description: 'Setup steps for new users.', width: 'full', optional: true },
  { id: 'priorities', title: 'Today’s priorities', description: 'Up to three things to do today, most urgent first.', width: 'half', optional: false },
  { id: 'safeToSpend', title: 'Safe to spend', description: 'Money you can spend freely until payday.', width: 'half', optional: false },
  { id: 'quickActions', title: 'Quick actions', description: 'Record a purchase, payment, paycheck or balance without leaving the dashboard.', width: 'full', optional: false },
  { id: 'obligations', title: 'Coming up', description: 'Overdue and upcoming bills, subscriptions and paydays.', width: 'full', optional: false },
  { id: 'paycheckLeft', title: 'Left from your paychecks', description: 'Money not assigned yet, what is still held for each purpose, and monthly spending limits.', width: 'full', optional: true },
  { id: 'overview', title: 'Monthly overview', description: 'Balances, income, bills, debt, spending and savings for the month.', width: 'full', optional: true, monthly: true },
  { id: 'allocation', title: 'Where your income goes', description: 'How the month’s income is split.', width: 'full', optional: true, monthly: true },
  { id: 'budget', title: 'Budget vs. spending', description: 'Each category’s budget next to what was spent.', width: 'half', optional: true, monthly: true },
  { id: 'trend', title: 'Spending trend', description: 'Everyday spending over six months.', width: 'half', optional: true, monthly: true },
  { id: 'debt', title: 'Debt payoff', description: 'How much of each debt is paid off.', width: 'half', optional: true },
  { id: 'savings', title: 'Savings goals', description: 'Progress toward each goal.', width: 'half', optional: true },
  { id: 'subscriptions', title: 'Subscriptions', description: 'Monthly cost, upcoming renewals, free trials ending and the monthly review.', width: 'half', optional: true },
  { id: 'netWorth', title: 'Net worth', description: 'What you own minus what you owe, with a 12-month trend.', width: 'full', optional: true },
  { id: 'routines', title: 'Reset routines', description: 'Daily, weekly and monthly checklists.', width: 'full', optional: true },
];

export const DEFAULT_ORDER: SectionId[] = SECTIONS.map((s) => s.id);
export const SECTION_BY_ID = new Map(SECTIONS.map((s) => [s.id, s]));

/** Saved order with unknown ids dropped and any new sections added in their default place. */
export function normalizeOrder(saved: string[]): SectionId[] {
  const known = saved.filter((id): id is SectionId => SECTION_BY_ID.has(id as SectionId));
  const unique = [...new Set(known)];
  for (const id of DEFAULT_ORDER) {
    if (unique.includes(id)) continue;
    const before = DEFAULT_ORDER.slice(0, DEFAULT_ORDER.indexOf(id)).reverse().find((b) => unique.includes(b));
    unique.splice(before ? unique.indexOf(before) + 1 : 0, 0, id);
  }
  return unique;
}

export function moveSection(order: SectionId[], id: SectionId, delta: -1 | 1): SectionId[] {
  const index = order.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= order.length) return order;
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function visibleSections(prefs: DashboardPrefs): SectionId[] {
  return normalizeOrder(prefs.order).filter((id) => !prefs.hidden.includes(id));
}
