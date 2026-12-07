import type { CalendarTypeKey } from '../../db/settings';
import type { AutomationKey, NotificationKind } from '../../db/types';

/**
 * Every automation Steady has. Each one only reads your records and makes reminders, messages or
 * due dates. None of them pays a bill, confirms income, cancels anything, moves money or contacts
 * a bank. The ones that can change a record (filling in a category) only do so with rules you
 * approved, and each change can be undone from the history.
 */

export interface AutomationSettingDef {
  key: string;
  label: string;
  help?: string;
  type: 'number' | 'boolean';
  min?: number;
  max?: number;
  /** Unit shown after a number ("days"). */
  unit?: string;
  defaultValue: number | boolean;
}

export interface AutomationDef {
  key: AutomationKey;
  label: string;
  /** What it does, in one sentence. */
  does: string;
  /** What it never does. */
  never: string;
  /** What it makes: records it adds (shown in the history as "made automatically"). */
  makes: 'due dates' | 'reminders' | 'messages' | 'category changes';
  defaultEnabled: boolean;
  /** How often it checks while Steady is open. */
  intervalMinutes: number;
  settings: AutomationSettingDef[];
  /** Calendar kinds whose reminders it plans. */
  reminderTypes: CalendarTypeKey[];
  href: string;
}

export const AUTOMATIONS: AutomationDef[] = [
  {
    key: 'bill_generation', label: 'Recurring bill due dates', makes: 'due dates', defaultEnabled: true, intervalMinutes: 360, href: '/bills',
    does: 'Adds each bill’s upcoming due dates from its schedule, once each (a due date that already exists is never added again).',
    never: 'Never marks a bill as paid or records a payment.',
    settings: [], reminderTypes: [],
  },
  {
    key: 'subscription_renewals', label: 'Subscription renewals and free trials', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/subscriptions',
    does: 'Plans reminders before renewals, free trials ending and last days to cancel, using the days you chose for each kind.',
    never: 'Never records a charge, renews or cancels a subscription.',
    settings: [], reminderTypes: ['subscription', 'trial', 'cancel_deadline'],
  },
  {
    key: 'paycheck_scheduling', label: 'Paydays', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/paycheck',
    does: 'Plans payday reminders from your income schedules and asks you to confirm a paycheck once its day has passed.',
    never: 'Never marks income as received. Only you confirm a paycheck arrived.',
    settings: [{ key: 'askAfterDays', label: 'Ask about a paycheck this many days after payday', type: 'number', min: 0, max: 7, unit: 'days', defaultValue: 1 }],
    reminderTypes: ['payday'],
  },
  {
    key: 'allocation_suggestions', label: 'Suggested paycheck plans', makes: 'messages', defaultEnabled: true, intervalMinutes: 360, href: '/paycheck',
    does: 'When a paycheck has arrived without a full plan, works out a suggested plan from your priorities and puts it in the inbox to review.',
    never: 'Never applies a plan or sets money aside. You approve every plan in the Paycheck Planner.',
    settings: [{ key: 'withinDays', label: 'Look at paychecks from the last', type: 'number', min: 1, max: 31, unit: 'days', defaultValue: 14 }],
    reminderTypes: [],
  },
  {
    key: 'savings_schedule', label: 'Savings contributions', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/savings',
    does: 'Plans reminders for savings contributions, planned-expense deadlines and goal dates.',
    never: 'Never moves money or records a contribution.',
    settings: [], reminderTypes: ['savings', 'sinking', 'goal'],
  },
  {
    key: 'debt_schedule', label: 'Debt payments', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/debt',
    does: 'Plans reminders for debt and installment payments and promotional rates ending.',
    never: 'Never records or sends a payment.',
    settings: [], reminderTypes: ['debt', 'installment', 'promo'],
  },
  {
    key: 'review_routines', label: 'Financial routines and reviews', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/routines',
    does: 'Plans reminders for your routines at their preferred time, and notes when last month’s review is ready to do.',
    never: 'Never ticks off a step or finishes a review for you.',
    settings: [{ key: 'monthlyReview', label: 'Note when the monthly review is ready', type: 'boolean', defaultValue: true }],
    reminderTypes: ['routine'],
  },
  {
    key: 'payment_reminders', label: 'Bill and personal reminders', makes: 'reminders', defaultEnabled: true, intervalMinutes: 60, href: '/bills',
    does: 'Plans reminders before bills are due, and for reminders and events you add yourself.',
    never: 'Never pays a bill or marks one as paid.',
    settings: [], reminderTypes: ['bill', 'task', 'custom'],
  },
  {
    key: 'budget_alerts', label: 'Budget alerts', makes: 'messages', defaultEnabled: false, intervalMinutes: 360, href: '/spending',
    does: 'Adds one message when a budget reaches its warning level, and one if it goes over, for each budget period.',
    never: 'Never changes a budget or moves money between budgets.',
    settings: [{ key: 'warnings', label: 'Also tell me when a budget reaches its warning level', type: 'boolean', defaultValue: true }],
    reminderTypes: [],
  },
  {
    key: 'shortfall_alerts', label: 'Possible shortfalls', makes: 'messages', defaultEnabled: true, intervalMinutes: 360, href: '/calendar?view=upcoming',
    does: 'Projects your everyday accounts forward and adds a message if a balance could go below zero (or below your cushion) soon.',
    never: 'Never moves money. A projection is an estimate, not a certainty.',
    settings: [
      { key: 'lookaheadDays', label: 'Look ahead', type: 'number', min: 3, max: 60, unit: 'days', defaultValue: 14 },
      { key: 'cushionDollars', label: 'Tell me when the total would go below', type: 'number', min: 0, max: 100000, unit: 'dollars', defaultValue: 0 },
    ],
    reminderTypes: [],
  },
  {
    key: 'reconciliation', label: 'Balance check-ins', makes: 'messages', defaultEnabled: true, intervalMinutes: 720, href: '/accounts',
    does: 'Adds a message when an everyday account’s balance has not been updated for a while.',
    never: 'Never changes a balance. Only you enter balances.',
    settings: [{ key: 'staleDays', label: 'Ask after', type: 'number', min: 3, max: 90, unit: 'days', defaultValue: 14 }],
    reminderTypes: [],
  },
  {
    key: 'categorization', label: 'Transaction categories', makes: 'category changes', defaultEnabled: true, intervalMinutes: 720, href: '/automation?view=transactions',
    does: 'Counts entries that need a category or look like duplicates and adds them to the transaction inbox. If you allow it, fills in categories using only rules you approved.',
    never: 'Never creates a rule, merges or deletes entries. Filling in categories is off unless you turn it on, and each run can be undone.',
    settings: [{ key: 'applyRules', label: 'Fill in categories with my approved rules', help: 'Off: rules are only suggested in the inbox.', type: 'boolean', defaultValue: false }],
    reminderTypes: [],
  },
];

export const AUTOMATION_BY_KEY = new Map(AUTOMATIONS.map((a) => [a.key, a]));
export const AUTOMATION_KEYS = AUTOMATIONS.map((a) => a.key);

export function defaultSettingsFor(key: AutomationKey): Record<string, number | boolean> {
  return Object.fromEntries((AUTOMATION_BY_KEY.get(key)?.settings ?? []).map((s) => [s.key, s.defaultValue]));
}

/** Settings with defaults filled in and values kept within their limits. */
export function settingsFor(key: AutomationKey, stored: Record<string, unknown> | null | undefined): Record<string, number | boolean> {
  const out = defaultSettingsFor(key);
  for (const def of AUTOMATION_BY_KEY.get(key)?.settings ?? []) {
    const v = stored?.[def.key];
    if (def.type === 'boolean' && typeof v === 'boolean') out[def.key] = v;
    if (def.type === 'number' && typeof v === 'number' && Number.isFinite(v)) out[def.key] = Math.min(def.max ?? v, Math.max(def.min ?? v, v));
  }
  return out;
}

/** Which notification kind a calendar event type becomes. */
export const KIND_FOR_TYPE: Record<CalendarTypeKey, NotificationKind> = {
  payday: 'payday', bill: 'bill', subscription: 'subscription', trial: 'trial', cancel_deadline: 'trial', debt: 'debt', installment: 'debt', promo: 'debt',
  savings: 'savings', sinking: 'savings', goal: 'savings', routine: 'routine', task: 'custom', custom: 'custom',
};

export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = {
  bill: 'Bill', payday: 'Payday', subscription: 'Subscription', trial: 'Free trial', debt: 'Debt', savings: 'Savings', routine: 'Routine', custom: 'Your reminder',
  allocation: 'Paycheck plan', budget: 'Budget', shortfall: 'Cash flow', reconcile: 'Balance', categorize: 'Transactions', system: 'Steady',
};

/** The automation that owns reminders of a calendar type. */
export function ownerOfType(type: CalendarTypeKey): AutomationKey | null {
  return AUTOMATIONS.find((a) => a.reminderTypes.includes(type))?.key ?? null;
}

/** Wait before trying again after failures in a row: 5 minutes, then 15, 1 hour, 4 hours, then once a day. */
export const RETRY_MINUTES = [5, 15, 60, 240, 1440];

export function retryDelayMinutes(failures: number): number {
  return RETRY_MINUTES[Math.min(Math.max(failures, 1), RETRY_MINUTES.length) - 1];
}

/** After this many failures in a row an inbox message explains what went wrong. */
export const FAILURE_NOTICE_AFTER = 3;
