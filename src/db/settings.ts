import { DEFAULT_FINANCIAL_PRIORITIES, type FinancialPriority } from '../finance/financialPriorities';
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

export type CalendarView = 'month' | 'week' | 'day' | 'upcoming' | 'paydays' | 'range';
/** Filter groups: each covers one or more event types. */
export type CalendarGroup = 'income' | 'bills' | 'subscriptions' | 'debt' | 'savings' | 'routines' | 'custom';
export type CalendarTypeKey =
  | 'payday' | 'bill' | 'subscription' | 'debt' | 'installment' | 'savings' | 'sinking' | 'trial' | 'cancel_deadline'
  | 'promo' | 'goal' | 'routine' | 'task' | 'custom';

export interface CalendarReminderPrefs {
  /** Show calendar reminders in the app. */
  enabled: boolean;
  /** Days before each kind of event (0 = the same day). An empty list means no reminder. */
  offsets: Record<CalendarTypeKey, number[]>;
  /** One combined summary instead of separate reminders. */
  summary: 'off' | 'daily' | 'weekly';
  /** Weekly summary: 0 = Sunday … 6 = Saturday. */
  summaryWeekday: number;
  /** No device notifications between these times ("HH:MM"; empty = no quiet hours). */
  quietStart: string;
  quietEnd: string;
  /** At most this many reminders a day (the rest wait in the list). */
  maxPerDay: number;
  /** Also show a device notification while Steady is open (needs the general setting on). */
  notify: boolean;
  /** Last date a device notification was shown for calendar reminders. */
  lastNotified: string;
}

export type ReportPeriodKind = 'week' | 'paycheck' | 'month' | 'quarter' | 'year' | 'ytd' | 'custom';
export type ReportSectionId = 'insights' | 'income' | 'spending' | 'budgets' | 'bills' | 'subscriptions' | 'debt' | 'savings' | 'netWorth' | 'habits';
export type ReportCompare = 'previous' | 'year_ago' | 'custom' | 'none';
export type HabitKey = 'logging' | 'weekly_review' | 'payday_planning' | 'budget_prep' | 'savings' | 'debt_recording' | 'subscription_review';

/** Everything a saved report layout keeps. */
export interface ReportConfig {
  /** Simple: the three-part summary and one priority. Detailed: every section. */
  mode: 'simple' | 'detailed';
  period: ReportPeriodKind;
  /** The date the period is worked out around (empty = today). */
  anchor: string;
  customFrom: string;
  customTo: string;
  compare: ReportCompare;
  compareFrom: string;
  compareTo: string;
  sectionOrder: ReportSectionId[];
  hiddenSections: ReportSectionId[];
  /** Individual figures switched off ("section.metric"). */
  hiddenMetrics: string[];
  /** Sections showing tables only, without charts. */
  hiddenCharts: ReportSectionId[];
  /** Only these accounts (empty = all). */
  accountIds: string[];
  excludedAccounts: string[];
  /** Only these categories (empty = all). */
  categoryIds: string[];
}

export interface ReportsPrefs extends ReportConfig {
  habitsEnabled: boolean;
  habits: HabitKey[];
  collapsed: string[];
  /** The saved layout last applied (empty = none). */
  activeViewId: string;
}

export const REPORT_SECTIONS: ReportSectionId[] = ['insights', 'income', 'spending', 'budgets', 'bills', 'subscriptions', 'debt', 'savings', 'netWorth', 'habits'];

export interface CalendarPrefs {
  /** The view the calendar opens with. */
  defaultView: CalendarView;
  hiddenGroups: CalendarGroup[];
  showCompleted: boolean;
  showOverdue: boolean;
  hiddenAccounts: string[];
  hiddenCategories: string[];
  /** Colour per kind of event (names from the shared colour list). */
  colors: Record<CalendarTypeKey, string>;
  focusMode: boolean;
  rangeFrom: string;
  rangeTo: string;
  upcomingDays: number;
  /** Cash-flow projection: count planned savings contributions and custom events. */
  forecastSavings: boolean;
  forecastCustom: boolean;
  collapsed: string[];
  reminders: CalendarReminderPrefs;
}

export type InterfaceMode = 'simple' | 'standard' | 'detailed';
export type PriorityRuleKey = 'overdue' | 'due_soon' | 'reserve' | 'paycheck' | 'review' | 'balance' | 'renewal' | 'routine' | 'other';

export const PRIORITY_RULES: PriorityRuleKey[] = ['overdue', 'due_soon', 'reserve', 'paycheck', 'review', 'balance', 'renewal', 'routine', 'other'];

export interface NotificationPrefs {
  /** Which device notifications to show while Steady is open: everything, only things to do, or one summary. */
  level: 'all' | 'important' | 'summary';
  /** The time reminders show on their day ("HH:MM"). Routines use their own preferred time. */
  reminderTime: string;
  /** Keep reminding once a day while a payment or task is overdue (otherwise once). */
  repeatOverdue: boolean;
  /** Last date a summary device notification was shown. */
  lastSummaryDate: string;
}

export interface PriorityPrefs {
  /** Rules in the order they count. */
  order: PriorityRuleKey[];
  /** Rules turned off. */
  disabled: PriorityRuleKey[];
  /** Secondary priorities shown under the main one (0 to 3). */
  secondaryCount: number;
  /** Days ahead that count as "upcoming". */
  upcomingDays: number;
}

/** A focus session in progress. Kept so you can leave and come back. */
export interface FocusSession {
  source: 'priorities' | 'routine';
  routineId: string;
  scheduledDate: string;
  /** Task keys in the order they are shown. */
  keys: string[];
  done: string[];
  skipped: string[];
  later: string[];
  startedAt: string;
  updatedAt: string;
}

export interface FocusPrefs {
  showEstimates: boolean;
  showProgress: boolean;
  /** Bring "save for later" tasks back at the end of the session. */
  laterAtEnd: boolean;
  /** Show amounts and dates for the current task. */
  showDetails: boolean;
  session: FocusSession | null;
}

export interface ConsistencyPrefs {
  enabled: boolean;
  celebrations: boolean;
  /** Runs of weeks in a row: off unless chosen. Totals never reset either way. */
  streaks: boolean;
  /** A note in the inbox when a total passes a round number. */
  progressNotes: boolean;
}

/** Main button colour. Older saved values (charcoal, blue, green, purple) are read as their nearest new colour. */
export type AccentColour = 'burgundy' | 'rose' | 'mauve' | 'sage' | 'plum';
const ACCENTS: AccentColour[] = ['burgundy', 'rose', 'mauve', 'sage', 'plum'];
const LEGACY_ACCENTS: Record<string, AccentColour> = { charcoal: 'burgundy', blue: 'burgundy', green: 'sage', purple: 'mauve' };

/** Any saved accent value as one of today's choices. */
export function normalizeAccent(value: unknown): AccentColour {
  if (typeof value === 'string' && (ACCENTS as string[]).includes(value)) return value as AccentColour;
  return (typeof value === 'string' && LEGACY_ACCENTS[value]) || 'burgundy';
}

export interface AppSettings {
  displayName: string;
  /** Simple, standard or detailed: how much the app shows at once. */
  interfaceMode: InterfaceMode;
  /** How much the Dashboard shows. */
  dashboardComplexity: InterfaceMode;
  /** The page Steady opens on. */
  landingPage: string;
  contrast: 'standard' | 'high';
  /** Colour used for buttons and highlights. */
  accent: AccentColour;
  notifications: NotificationPrefs;
  priorities: PriorityPrefs;
  focus: FocusPrefs;
  consistency: ConsistencyPrefs;
  /** The time zone automations last ran in (used to notice a change). */
  automationTimeZone: string;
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
  calendar: CalendarPrefs;
  reports: ReportsPrefs;
  profile: ProfilePrefs;
  /** Your financial priorities, in order. They steer paycheck suggestions (see finance/financialPriorities.ts). */
  financialPriorities: FinancialPriority[];
  /** Personal setup: setup keys it has added (so a repeated setup never adds them twice, or adds back what you deleted). */
  setup: { appliedKeys: string[]; lastAppliedAt: string | null };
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
  /** Savings goal kinds in the order your financial priorities give them (first funded first). */
  goalTypeOrder?: string[];
}

/** About you and how you plan. Every value is editable in Settings → Profile; nothing here is required. */
export interface ProfilePrefs {
  fullName: string;
  /** IANA time zone, e.g. "America/New_York". Empty = this device's. */
  timeZone: string;
  budgetCycle: 'monthly' | 'paycheck';
  payFrequency: '' | 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'irregular';
  /** Usual take-home pay per paycheck, an estimate until confirmed. */
  paycheckEstimateCents: number | null;
  monthlyIncomeEstimateCents: number | null;
  /** Income figures confirmed against real paychecks. */
  incomeConfirmed: boolean;
  employment: string;
  planningMethod: '' | 'zero_based_paycheck' | 'zero_based_monthly' | 'percentages' | 'simple';
}

export const DEFAULT_SETTINGS: AppSettings = {
  displayName: '',
  interfaceMode: 'standard',
  dashboardComplexity: 'standard',
  landingPage: '/',
  contrast: 'standard',
  accent: 'burgundy',
  notifications: { level: 'important', reminderTime: '09:00', repeatOverdue: false, lastSummaryDate: '' },
  priorities: { order: [...PRIORITY_RULES], disabled: [], secondaryCount: 3, upcomingDays: 7 },
  focus: { showEstimates: true, showProgress: true, laterAtEnd: true, showDetails: true, session: null },
  consistency: { enabled: true, celebrations: true, streaks: false, progressNotes: false },
  automationTimeZone: '',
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
    splitLookaheadDays: 45, forecastRange: '30', forecastDays: 60, remindPayday: false, focusMode: true, goalTypeOrder: [],
  },
  profile: {
    fullName: '', timeZone: '', budgetCycle: 'monthly', payFrequency: '', paycheckEstimateCents: null, monthlyIncomeEstimateCents: null,
    incomeConfirmed: false, employment: '', planningMethod: '',
  },
  financialPriorities: DEFAULT_FINANCIAL_PRIORITIES,
  setup: { appliedKeys: [], lastAppliedAt: null },
  debt: {
    view: 'overview', focusMode: false, celebrations: true, collapsed: [], remindPayments: true, paymentDays: 3, remindPromo: true, promoDays: 30,
    remindRoutine: false, summary: false, routine: { month: '', step: 0, done: [], extraCents: null }, utilizationNoteBps: 3000,
  },
  savings: {
    view: 'overview', focusMode: false, hiddenStats: [], celebrations: true, collapsed: [], fundingMode: 'split',
    remindSinking: true, sinkingDays: 30, remindContributions: false, remindRoutine: false, summary: true, routine: { month: '', step: 0, done: [] },
  },
  calendar: {
    defaultView: 'month', hiddenGroups: [], showCompleted: true, showOverdue: true, hiddenAccounts: [], hiddenCategories: [],
    colors: {
      payday: 'green', bill: 'blue', subscription: 'purple', debt: 'ochre', installment: 'ochre', savings: 'sage', sinking: 'sage', trial: 'blush',
      cancel_deadline: 'blush', promo: 'ochre', goal: 'sage', routine: 'slate', task: 'slate', custom: 'charcoal',
    },
    focusMode: false, rangeFrom: '', rangeTo: '', upcomingDays: 30, forecastSavings: true, forecastCustom: true, collapsed: [],
    reminders: {
      enabled: true,
      offsets: {
        payday: [0], bill: [1], subscription: [], debt: [1], installment: [1], savings: [], sinking: [7], trial: [3], cancel_deadline: [3],
        promo: [7], goal: [], routine: [0], task: [0], custom: [0],
      },
      summary: 'off', summaryWeekday: 1, quietStart: '21:00', quietEnd: '08:00', maxPerDay: 5, notify: false, lastNotified: '',
    },
  },
  reports: {
    mode: 'simple', period: 'month', anchor: '', customFrom: '', customTo: '', compare: 'previous', compareFrom: '', compareTo: '',
    sectionOrder: [...REPORT_SECTIONS], hiddenSections: [], hiddenMetrics: [], hiddenCharts: [], accountIds: [], excludedAccounts: [], categoryIds: [],
    habitsEnabled: true, habits: ['logging', 'weekly_review', 'payday_planning', 'budget_prep', 'savings', 'debt_recording', 'subscription_review'],
    collapsed: [], activeViewId: '',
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
  const merged = mergeSettings(DEFAULT_SETTINGS, row?.value ?? {});
  return { ...merged, accent: normalizeAccent(merged.accent) };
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
