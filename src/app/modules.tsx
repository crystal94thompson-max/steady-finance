import type { ReactNode } from 'react';
import type { IconName } from '../components/Icon';
import type { RecordTableName } from '../db/types';

/**
 * The module registry. Navigation, routes, page titles and the mobile tab bar
 * are all generated from this list. To add a module: add an entry here and a page.
 */
export interface ModuleDef {
  id: string;
  path: string;
  label: string;
  icon: IconName;
  description: string;
  /** Shown in the bottom bar on phones (max 4; everything is also in the Menu). */
  mobileTab?: boolean;
  /** Record tables this module owns (used by placeholders and future features). */
  tables?: RecordTableName[];
  /** Features planned for upcoming phases, shown on the placeholder page. */
  planned: string[];
  element?: () => ReactNode;
}

export const MODULES: ModuleDef[] = [
  {
    id: 'dashboard', path: '/', label: 'Dashboard', icon: 'home', mobileTab: true,
    description: 'What needs your attention, and what is coming up.',
    planned: ['Customisable dashboard cards', 'Safe-to-spend amount until next payday', 'Weekly money check-in summary'],
  },
  {
    id: 'accounts', path: '/accounts', label: 'Accounts', icon: 'wallet', tables: ['accounts'],
    description: 'Where your money is kept, and what you owe on cards and loans.',
    planned: ['Balance history over time', 'Reconcile a balance in a few steps', 'Transfers between accounts', 'Net worth trend'],
  },
  {
    id: 'bills', path: '/bills', label: 'Bills', icon: 'receipt', mobileTab: true, tables: ['bills', 'billPayments'],
    description: 'Regular bills, when they are due, and whether they are paid.',
    planned: ['Mark a bill paid in one tap (next due date moves forward automatically)', 'Payment history for each bill', 'Autopay double-check reminders', 'Monthly bill total by account'],
  },
  {
    id: 'subscriptions', path: '/subscriptions', label: 'Subscriptions', icon: 'repeat', tables: ['subscriptions'],
    description: 'Services that renew automatically, and whether they are still worth it.',
    planned: ['Renewal and free-trial reminders', 'Gentle monthly "still useful?" review', 'Yearly cost of each subscription', 'Cancellation checklist'],
  },
  {
    id: 'spending', path: '/spending', label: 'Spending', icon: 'cart', mobileTab: true, tables: ['transactions', 'categories'],
    description: 'Money in and out, and the categories you group it into.',
    planned: ['Two-tap quick entry', 'Category budgets with calm progress bars', 'Bank CSV import with saved column mapping', 'Weekly spending check-in'],
  },
  {
    id: 'paycheck', path: '/paycheck', label: 'Paycheck Planner', icon: 'paycheck', tables: ['incomeSources', 'paycheckPlans'],
    description: 'Give every paycheck a plan before it arrives.',
    planned: ['Step-by-step plan for each paycheck', 'Bills due before the next payday, calculated automatically', 'Amounts set aside for goals and debts', 'A checklist to follow on payday'],
  },
  {
    id: 'debt', path: '/debt', label: 'Debt Management', icon: 'scale', tables: ['debts'],
    description: 'What you owe, minimum payments, and a plan to pay it down.',
    planned: ['Snowball and avalanche plans side by side', 'Estimated payoff dates', 'Interest saved by paying extra', 'Progress milestones'],
  },
  {
    id: 'savings', path: '/savings', label: 'Savings & Goals', icon: 'sprout', tables: ['goals'],
    description: 'Money set aside for the future and for planned expenses.',
    planned: ['Record contributions to each goal', 'How much to save per paycheck to reach a goal on time', 'Planned-expense (sinking fund) calendar', 'Quiet milestone celebrations'],
  },
  {
    id: 'calendar', path: '/calendar', label: 'Financial Calendar', icon: 'calendar', mobileTab: true, tables: ['reminders'],
    description: 'Every due date, payday and renewal in one timeline.',
    planned: ['Month grid view', 'Export dates to your phone calendar (.ics)', 'Drag to reschedule reminders'],
  },
  {
    id: 'reports', path: '/reports', label: 'Reports', icon: 'chart',
    description: 'Simple summaries of how things are going.',
    planned: ['Monthly summary in plain language', 'Spending by category', 'Net worth over time', 'Bills paid on time', 'Print or save as PDF'],
  },
  {
    id: 'settings', path: '/settings', label: 'Settings', icon: 'settings',
    description: 'Display, reminders, privacy, and your data.',
    planned: [],
  },
];

export function moduleForPath(pathname: string): ModuleDef | undefined {
  return MODULES.find((m) => (m.path === '/' ? pathname === '/' : pathname === m.path || pathname.startsWith(`${m.path}/`)));
}
