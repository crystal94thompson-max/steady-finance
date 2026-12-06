import { db } from './database';

export type ThemePreference = 'system' | 'light' | 'dark';
export type TextSize = 'standard' | 'large' | 'larger';

export interface ChecklistItem {
  id: string;
  label: string;
  required: boolean;
}

export interface RoutineState {
  items: ChecklistItem[];
  /** Completed item ids for one period ("YYYY-MM-DD" week start, or "YYYY-MM"); resets automatically. */
  progress: { period: string; done: string[] };
}

export interface DashboardPrefs {
  /** Section ids in display order. Unknown/new sections are added automatically. */
  order: string[];
  hidden: string[];
  collapsed: string[];
  focusMode: boolean;
  /** "YYYY-MM" for the overview and charts, or null for the current month. */
  month: string | null;
  /** Priorities set aside with "Not now" (only for that day). */
  skipped: { date: string; ids: string[] };
}

export type BillView = 'list' | 'cards' | 'calendar' | 'checklist';
export type BillGroupBy = 'dueDate' | 'category' | 'account' | 'paycheck' | 'status' | 'autopay';
export type BillFilter = 'all' | 'unpaid' | 'upcoming' | 'overdue' | 'completed';

export interface BillsPrefs {
  view: BillView;
  groupBy: BillGroupBy;
  filter: BillFilter;
  /** Show only the next unpaid bill. */
  focusMode: boolean;
  /** Date ('YYYY-MM-DD') the combined reminder summary was last shown as a notification. */
  lastSummaryDate: string;
  /** Reminder summary hidden until this date. */
  summarySnoozedUntil: string;
}

export type SubscriptionView = 'list' | 'cards' | 'calendar';
export type SubscriptionGroupBy = 'category' | 'status' | 'importance' | 'none';

export interface SubscriptionFilters {
  categoryId: string;
  status: string;
  accountId: string;
  importance: string;
  /** Monthly-equivalent price range in cents; 0 = no limit. */
  minMonthlyCents: number;
  maxMonthlyCents: number;
  /** Renewing within this many days; 0 = any date. */
  renewsWithinDays: number;
  /** Show canceled and ended subscriptions. */
  showEnded: boolean;
}

export interface SubscriptionsPrefs {
  view: SubscriptionView;
  groupBy: SubscriptionGroupBy;
  filters: SubscriptionFilters;
  /** Group keys that are collapsed in the list. */
  collapsed: string[];
  /** Remind before renewals (each subscription can set its own number of days). */
  remindRenewals: boolean;
  renewalDays: number;
  trialDays: number;
  deadlineDays: number;
  /** 'summary' = one combined notification a day; 'individual' = one per subscription. */
  notifyStyle: 'summary' | 'individual';
  /** Hide the subscription reminder summary until this date. */
  summarySnoozedUntil: string;
}

export interface AccountsPrefs {
  /** Section keys ("group:<id>" or "family:<family>") that are collapsed on the Accounts page. */
  collapsed: string[];
  /** Show the net worth panel on the Accounts page. */
  showNetWorth: boolean;
}

export type SpendingView = 'transactions' | 'budgets' | 'review' | 'insights' | 'categories' | 'wait' | 'challenges';

export interface SpendingFilters {
  search: string;
  categoryId: string;
  accountId: string;
  /** '' | 'pending' | 'cleared' */
  status: string;
  /** '' | 'essential' | 'discretionary' */
  necessity: string;
  /** '' | 'planned' | 'unplanned' */
  planned: string;
  tag: string;
  /** '' | 'this-month' | 'last-30' | 'last-month' | 'this-year' | 'all' */
  range: string;
  /** Include transfers, income and other entries that are not spending. */
  showAll: boolean;
}

export interface SpendingPrefs {
  view: SpendingView;
  /** Account the quick entry starts with. '' = none chosen. */
  preferredAccountId: string;
  /** Show only quick entry and the budgets that need attention. */
  focusMode: boolean;
  filters: SpendingFilters;
  /** Group transactions by category (collapsible) or list by date. */
  groupBy: 'date' | 'category';
  /** Collapsed group keys in the transaction list and budgets. */
  collapsed: string[];
  /** Most recently used category ids, newest first. */
  recentCategoryIds: string[];
  /** Default warning level for budgets, in basis points (8000 = 80%). */
  warnAtBps: number;
  /** Waiting periods offered for purchases being considered, in hours. */
  waitOptions: number[];
  defaultWaitHours: number;
  /** Optional tools on the Spending page. */
  showWaitList: boolean;
  showChallenges: boolean;
  /** Optional reminders (off unless turned on). */
  remindToLog: boolean;
  remindWeeklyReview: boolean;
  /** Notify when a budget reaches its warning level. */
  notifyBudgets: boolean;
  /** Weekly review checklist progress for one week (week start date). */
  weeklyReview: { week: string; done: string[] };
  /** Rule suggestions the person said no to (by merchant text), so they are not suggested again. */
  dismissedRules: string[];
}

export interface AppSettings {
  displayName: string;
  theme: ThemePreference;
  textSize: TextSize;
  reduceMotion: 'system' | 'on' | 'off';
  density: 'comfortable' | 'compact';
  currency: string;
  locale: string;
  weekStartsOn: 0 | 1;
  hideAmounts: boolean;
  reminders: {
    enabled: boolean;
    dueSoonDays: number;
    browserNotifications: boolean;
  };
  checkin: {
    enabled: boolean;
    items: ChecklistItem[];
    /** Completed item ids for a given date; resets automatically each day. */
    progress: { date: string; done: string[] };
  };
  lock: {
    enabled: boolean;
    hash: string | null;
    salt: string | null;
    iterations: number;
    autoLockMinutes: number;
  };
  backup: {
    autoSnapshots: boolean;
    keepSnapshots: number;
    lastSnapshotAt: string | null;
    lastExportAt: string | null;
  };
  demoMode: boolean;
  onboardingDismissed: boolean;
  dashboard: DashboardPrefs;
  routines: { weekly: RoutineState; monthly: RoutineState };
  accounts: AccountsPrefs;
  bills: BillsPrefs;
  subscriptions: SubscriptionsPrefs;
  spending: SpendingPrefs;
  paycheck: PaycheckPrefs;
  debt: DebtPrefs;
  savings: SavingsPrefs;
}

export type SavingsView = 'overview' | 'goals' | 'sinking' | 'emergency' | 'challenges' | 'rules' | 'simulator' | 'history';
/** Statistics that can be hidden from goal cards. */
export type SavingsStat = 'remaining' | 'perPaycheck' | 'perMonth' | 'estimate' | 'pace' | 'average' | 'totals' | 'chart';

export interface SavingsPrefs {
  view: SavingsView;
  /** Show only the one goal to focus on. */
  focusMode: boolean;
  /** Statistics you chose to hide. */
  hiddenStats: SavingsStat[];
  /** A quiet note when a milestone is reached. */
  celebrations: boolean;
  /** Goal categories that are folded away. */
  collapsed: string[];
  /** Paycheck Planner: give savings to the first goal until it is reached, or share them across goals. */
  fundingMode: 'one' | 'split';
  /** Reminders (all optional, off unless chosen). */
  remindSinking: boolean;
  sinkingDays: number;
  remindContributions: boolean;
  remindRoutine: boolean;
  /** One summary line on the dashboard instead of one per goal. */
  summary: boolean;
  /** Savings check-in: which month, the step you are on and the steps done. */
  routine: { month: string; step: number; done: string[] };
}

export type DebtView = 'overview' | 'debts' | 'plan' | 'simulator' | 'bnpl' | 'credit' | 'milestones' | 'history';

export interface DebtPrefs {
  view: DebtView;
  /** Show only the one debt to focus on. */
  focusMode: boolean;
  /** A quiet note when a milestone is reached. */
  celebrations: boolean;
  collapsed: string[];
  /** Reminders (all optional). */
  remindPayments: boolean;
  paymentDays: number;
  remindPromo: boolean;
  promoDays: number;
  remindRoutine: boolean;
  /** One summary line on the dashboard instead of a note per debt. */
  summary: boolean;
  /** Monthly repayment routine: which month, the step you are on and the steps done. */
  routine: { month: string; step: number; done: string[]; extraCents: number | null };
  /** Utilization above this share is pointed out (information only). */
  utilizationNoteBps: number;
}

export type PaycheckView = 'paychecks' | 'envelopes' | 'funding' | 'forecast' | 'templates' | 'simulator' | 'income';
export type ForecastRange = 'next' | '30' | '90' | 'custom';

export interface PaycheckPrefs {
  view: PaycheckView;
  /** Order money is suggested in. Bills and debt payments that are due are always suggested in full. */
  priorityOrder: Array<'bills' | 'debts' | 'essentials' | 'savings' | 'discretionary' | 'extra_debt' | 'buffer'>;
  /** Paychecks to look ahead when splitting bills that are due later. */
  splitLookaheadDays: number;
  forecastRange: ForecastRange;
  forecastDays: number;
  /** A gentle payday note on the dashboard. Off by default. */
  remindPayday: boolean;
  /** Payday routine shows one step at a time. */
  focusMode: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  displayName: '',
  theme: 'system',
  textSize: 'standard',
  reduceMotion: 'system',
  density: 'comfortable',
  currency: 'USD',
  locale: 'en-US',
  weekStartsOn: 0,
  hideAmounts: false,
  reminders: { enabled: true, dueSoonDays: 3, browserNotifications: false },
  checkin: {
    enabled: false,
    items: [
      { id: 'look-bills', label: 'Look at bills due this week', required: true },
      { id: 'log-spending', label: 'Log any spending from yesterday', required: false },
      { id: 'check-balance', label: 'Check my main account balance', required: false },
    ],
    progress: { date: '', done: [] },
  },
  lock: { enabled: false, hash: null, salt: null, iterations: 210_000, autoLockMinutes: 10 },
  backup: { autoSnapshots: true, keepSnapshots: 10, lastSnapshotAt: null, lastExportAt: null },
  demoMode: false,
  onboardingDismissed: false,
  dashboard: { order: [], hidden: [], collapsed: [], focusMode: false, month: null, skipped: { date: '', ids: [] } },
  accounts: { collapsed: [], showNetWorth: true },
  bills: { view: 'list', groupBy: 'dueDate', filter: 'all', focusMode: false, lastSummaryDate: '', summarySnoozedUntil: '' },
  subscriptions: {
    view: 'list', groupBy: 'category', collapsed: [],
    filters: { categoryId: '', status: '', accountId: '', importance: '', minMonthlyCents: 0, maxMonthlyCents: 0, renewsWithinDays: 0, showEnded: false },
    remindRenewals: true, renewalDays: 3, trialDays: 3, deadlineDays: 5, notifyStyle: 'summary', summarySnoozedUntil: '',
  },
  spending: {
    view: 'transactions', preferredAccountId: '', focusMode: false, groupBy: 'date', collapsed: [], recentCategoryIds: [],
    filters: { search: '', categoryId: '', accountId: '', status: '', necessity: '', planned: '', tag: '', range: 'this-month', showAll: false },
    warnAtBps: 8000, waitOptions: [24, 48, 168, 720], defaultWaitHours: 48, showWaitList: true, showChallenges: true,
    remindToLog: false, remindWeeklyReview: false, notifyBudgets: false, weeklyReview: { week: '', done: [] }, dismissedRules: [],
  },
  paycheck: {
    view: 'paychecks', priorityOrder: ['bills', 'debts', 'essentials', 'savings', 'discretionary', 'extra_debt', 'buffer'],
    splitLookaheadDays: 45, forecastRange: '30', forecastDays: 60, remindPayday: false, focusMode: true,
  },
  debt: {
    view: 'overview', focusMode: false, celebrations: true, collapsed: [], remindPayments: true, paymentDays: 3, remindPromo: true, promoDays: 30,
    remindRoutine: false, summary: false, routine: { month: '', step: 0, done: [], extraCents: null }, utilizationNoteBps: 3000,
  },
  savings: {
    view: 'overview', focusMode: false, hiddenStats: [], celebrations: true, collapsed: [], fundingMode: 'split',
    remindSinking: true, sinkingDays: 30, remindContributions: false, remindRoutine: false, summary: true, routine: { month: '', step: 0, done: [] },
  },
  routines: {
    weekly: {
      items: [
        { id: 'w-log-spending', label: 'Log any spending you have not entered yet', required: true },
        { id: 'w-next-bills', label: 'Look at bills due next week', required: true },
        { id: 'w-balances', label: 'Update account balances from your bank', required: false },
        { id: 'w-subscriptions', label: 'Check subscriptions renewing soon', required: false },
      ],
      progress: { period: '', done: [] },
    },
    monthly: {
      items: [
        { id: 'm-budget', label: 'Compare spending with your budgets', required: true },
        { id: 'm-backup', label: 'Download a backup file', required: true },
        { id: 'm-goals', label: 'Review savings goals and debt progress', required: false },
        { id: 'm-unused', label: 'Do the monthly subscription review', required: false },
        { id: 'm-next-month', label: 'Look ahead at next month’s bills and paydays', required: false },
      ],
      progress: { period: '', done: [] },
    },
  },
};

const SETTINGS_KEY = 'app';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<unknown> ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep-merges objects; arrays and primitives are replaced. Unknown keys are kept for forward compatibility. */
export function mergeSettings<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return (patch === undefined ? base : patch) as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    result[key] = isPlainObject(value) && isPlainObject(result[key]) ? mergeSettings(result[key], value) : value;
  }
  return result as T;
}

export async function getSettings(): Promise<AppSettings> {
  const row = await db.settings.get(SETTINGS_KEY);
  return mergeSettings(DEFAULT_SETTINGS, row?.value ?? {});
}

export async function updateSettings(patch: DeepPartial<AppSettings>): Promise<AppSettings> {
  return db.transaction('rw', db.settings, async () => {
    const next = mergeSettings(await getSettings(), patch);
    await db.settings.put({ key: SETTINGS_KEY, value: next });
    return next;
  });
}

export async function resetSettings(keep: Array<keyof AppSettings> = ['lock']): Promise<AppSettings> {
  const current = await getSettings();
  const next: AppSettings = { ...DEFAULT_SETTINGS };
  for (const key of keep) (next as unknown as Record<string, unknown>)[key] = current[key];
  await db.settings.put({ key: SETTINGS_KEY, value: next });
  return next;
}
