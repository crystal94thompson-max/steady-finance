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
  /** Kept in the menu in Simple view (the other pages are one tap away under "Show all pages"). */
  simple?: boolean;
  /** Record tables this module owns (used by placeholders and future features). */
  tables?: RecordTableName[];
  /** Features planned for upcoming phases, shown on the placeholder page. */
  planned: string[];
  element?: () => ReactNode;
}

export const MODULES: ModuleDef[] = [
  {
    id: 'dashboard', simple: true, path: '/', label: 'Dashboard', icon: 'home', mobileTab: true,
    description: 'What needs your attention, and what is coming up.',
    planned: [],
  },
  {
    id: 'accounts', path: '/accounts', label: 'Accounts', icon: 'wallet', tables: ['accounts'],
    description: 'Where your money is kept, and what you owe on cards and loans.',
    planned: [],
  },
  {
    id: 'bills', simple: true, path: '/bills', label: 'Bills', icon: 'receipt', mobileTab: true, tables: ['bills', 'billOccurrences', 'billPayments', 'billChecklists'],
    description: 'Regular bills, when each one is due, and what is paid. Steady only records payments; it never sends money.',
    planned: [],
  },
  {
    id: 'subscriptions', path: '/subscriptions', label: 'Subscriptions', icon: 'repeat', tables: ['subscriptions', 'subscriptionPrices', 'subscriptionReviews'],
    description: 'Services that renew on a schedule, what they cost over a year, and a gentle monthly review. Steady never cancels or pays anything for you.',
    planned: [],
  },
  {
    id: 'spending', simple: true, path: '/spending', label: 'Spending', icon: 'cart', mobileTab: true,
    tables: ['transactions', 'categories', 'budgetAdjustments', 'categoryRules', 'purchaseIdeas', 'spendingChallenges'],
    description: 'Everyday spending, category budgets and a gentle weekly review. One shared ledger: transfers and card repayments are never counted as purchases.',
    planned: [],
  },
  {
    id: 'paycheck', path: '/paycheck', label: 'Paycheck Planner', icon: 'paycheck', tables: ['incomeSources', 'paychecks', 'paycheckAllocations', 'envelopes', 'allocationAdjustments', 'allocationTemplates'],
    description: 'Give every dollar of each paycheck a job: bills first, then essentials, savings and the rest.',
    planned: [],
  },
  {
    id: 'debt', path: '/debt', label: 'Debt Management', icon: 'scale', tables: ['debts', 'debtPayments', 'debtInstallments', 'debtRateChanges', 'debtBalances', 'debtStrategies', 'debtSimulations', 'debtMilestones'],
    description: 'What you owe, what is required each month, and a plan to pay it down.',
    planned: [],
  },
  {
    id: 'savings', simple: true, path: '/savings', label: 'Savings & Goals', icon: 'sprout', tables: ['goals', 'goalContributions', 'goalMilestones', 'savingsChallenges', 'challengeEntries', 'savingsRules'],
    description: 'What you are saving for, planned expenses, your emergency fund and savings challenges.',
    planned: [],
  },
  {
    id: 'calendar', path: '/calendar', label: 'Financial Calendar', icon: 'calendar', mobileTab: true, tables: ['reminders', 'calendarEvents', 'calendarEventStates', 'financialRoutines', 'routineRuns'],
    description: 'Paydays, due dates, renewals, savings and routines in one place, with a cash-flow projection.',
    planned: [],
  },
  {
    id: 'reports', path: '/reports', label: 'Reports', icon: 'chart', tables: ['monthlyReviews', 'insightStates', 'reportSnapshots', 'reportViews', 'habitEntries'],
    description: 'How things went, in plain words: income, spending, budgets, bills, debt, savings and net worth, with a monthly review.',
    planned: [],
  },
  {
    id: 'inbox', path: '/inbox', label: 'Inbox', icon: 'bell', tables: ['notifications', 'scheduledReminders'],
    description: 'Reminders and messages in one place, grouped by what they need from you. Reminders only arrive while Steady is open.',
    planned: [],
  },
  {
    id: 'routines', path: '/routines', label: 'Routines', icon: 'list', tables: ['financialRoutines', 'routineRuns', 'routineTemplates', 'checklistLogs'],
    description: 'Short checklists on a schedule, reusable templates, and a pressure-free record of what you have done.',
    planned: [],
  },
  {
    id: 'guides', path: '/guides', label: 'Guides & Reset', icon: 'sparkle', tables: ['resetSessions'],
    description: 'Step-by-step help with money questions, and a calm way back after time away. Nothing here changes a record or moves money.',
    planned: [],
  },
  {
    id: 'automation', path: '/automation', label: 'Automation', icon: 'clock', tables: ['automations', 'automationRuns', 'categoryRules'],
    description: 'What Steady does for you on a schedule, what it never does, and a full history you can review and undo.',
    planned: [],
  },
  {
    id: 'settings', simple: true, path: '/settings', label: 'Settings', icon: 'settings',
    description: 'Display, reminders, privacy, and your data.',
    planned: [],
  },
];

/** Menu entries for the chosen interface: Simple view keeps only the everyday pages. */
export function navModules(simple: boolean): ModuleDef[] {
  return simple ? MODULES.filter((m) => m.simple) : MODULES;
}

/** Phone tab bar entries (at most four). */
export function tabModules(simple: boolean): ModuleDef[] {
  return simple ? MODULES.filter((m) => m.simple && m.id !== 'settings') : MODULES.filter((m) => m.mobileTab);
}

export function moduleForPath(pathname: string): ModuleDef | undefined {
  return MODULES.find((m) => (m.path === '/' ? pathname === '/' : pathname === m.path || pathname.startsWith(`${m.path}/`)));
}
