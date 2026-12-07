/**
 * Personal setup file: a private JSON file you keep yourself and load in Settings → Personal setup.
 * It describes what to set up (income, bills, subscriptions, accounts, debts, categories, goals and
 * more). The app never ships with anyone's data: this file is read once, shown on a review screen,
 * and only what you approve is added. Amounts in the file are in dollars (e.g. 31.67).
 *
 * Every value is a starting point. Anything marked as an estimate, or left out, is shown as such
 * until you confirm it.
 */

export const SETUP_FORMAT = 'steady-setup';
export const SETUP_VERSION = 1;

export type Certainty = 'confirmed' | 'estimate';

export interface SetupProfileInfo {
  fullName?: string;
  timeZone?: string;
  currency?: string;
  budgetCycle?: 'monthly' | 'paycheck';
  payFrequency?: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'irregular';
  paycheckEstimate?: number;
  monthlyIncomeEstimate?: number;
  employment?: string;
  planningMethod?: 'zero_based_paycheck' | 'zero_based_monthly' | 'percentages' | 'simple';
}

export interface SetupIncome {
  key: string;
  name: string;
  amount: number;
  amountIs?: Certainty;
  /** Paid on this day each month (1–31). */
  payDay: number;
  payDayIs?: Certainty;
  incomeType?: 'employment' | 'military' | 'other';
}

export interface SetupAccount {
  key: string;
  name: string;
  type: string;
  institution?: string;
  purpose?: string;
}

export interface SetupBill {
  key: string;
  name: string;
  amount: number;
  amountIs?: Certainty;
  /** Due on this day each month; null = not known yet (no due dates are created until you add it). */
  dueDay: number | null;
  dueDayIs?: Certainty;
  variable?: boolean;
  essential?: boolean;
  category?: string;
  /** How many paychecks share it (2 = about half from each of the two before it is due). */
  paycheckSplit?: number;
  /** Paid from this income (its key). */
  income?: string;
  /** The same payment as this debt (its key), so it is never counted twice. */
  coversDebt?: string;
}

export interface SetupSubscription {
  key: string;
  name: string;
  amount: number;
  amountIs?: Certainty;
  category?: string;
  /** Next renewal; leave out when not known (nothing is scheduled until it is filled in). */
  renewalDate?: string | null;
  /** A usage-based service: the most it may cost in a month. */
  monthlyLimit?: number | null;
  reservePerPaycheck?: number | null;
  /** "cancelled" keeps it as history only: it never creates a charge or a budget. */
  status?: 'active' | 'cancelled';
  cancelledOn?: string | null;
}

export interface SetupDebt {
  key: string;
  name: string;
  debtType: string;
  lender?: string;
  merchant?: string;
  balance?: number | null;
  apr?: number | null;
  minimumPayment?: number | null;
  minimumPaymentIs?: Certainty;
  dueDay?: number | null;
  dueDayIs?: Certainty;
  repaymentStatus?: 'repaying' | 'deferred' | null;
  repaymentStartDate?: string | null;
  /** The account (its key) this debt is: its balance then comes from that account. */
  account?: string;
}

export interface SetupCategory {
  name: string;
  essential: boolean;
  /** Monthly budget; leave out to keep it unassigned until you set one. */
  budget?: number | null;
}

export interface SetupGoal {
  key: string;
  name: string;
  goalType: string;
  target?: number | null;
  saved?: number | null;
}

export interface SetupChallenge {
  key: string;
  name: string;
  slotCount: number;
  start: number;
  increment: number;
  startDate: string;
  goal?: string;
}

export interface SetupTemplateLine {
  label: string;
  group: 'bills' | 'debts' | 'essentials' | 'savings' | 'discretionary' | 'extra_debt' | 'buffer' | 'other';
  mode: 'need' | 'fixed' | 'percent';
  /** For a line about one record: its kind and key. */
  target?: { kind: 'subscription' | 'bill' | 'debt' | 'goal'; key: string };
  amount?: number | null;
  percent?: number | null;
}

export interface SetupTemplate {
  key: string;
  name: string;
  /** Use it for these incomes (their keys). */
  incomes?: string[];
  lines: SetupTemplateLine[];
}

export interface SetupRoutine {
  key: string;
  name: string;
  kind: 'daily' | 'weekly' | 'payday' | 'monthly';
  steps: string[];
  weekday?: number;
  monthDay?: number;
}

export interface SetupPriority {
  id?: string;
  label: string;
  focus: string;
  goalTypes?: string[];
}

export interface SetupDashboard {
  /** Section ids to show open; every other section starts folded away. */
  open?: string[];
  /** How many extra actions to show under the main one (0 = one primary action). */
  extraActions?: number;
}

export interface SetupFile {
  format: typeof SETUP_FORMAT;
  version: number;
  profile?: SetupProfileInfo;
  income?: SetupIncome[];
  accounts?: SetupAccount[];
  bills?: SetupBill[];
  subscriptions?: SetupSubscription[];
  debts?: SetupDebt[];
  categories?: SetupCategory[];
  goals?: SetupGoal[];
  challenges?: SetupChallenge[];
  templates?: SetupTemplate[];
  priorities?: SetupPriority[];
  routines?: SetupRoutine[];
  dashboard?: SetupDashboard;
  /** The short daily checklist on the dashboard. */
  checklist?: string[];
}

export interface ParseResult {
  file: SetupFile | null;
  errors: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const okAmount = (v: unknown) => v == null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100_000_000);
const okDay = (v: unknown) => v == null || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 31);

/** Dollars to cents (31.67 → 3167). Null stays null. */
export function toCents(amount: number | null | undefined): number | null {
  return amount == null ? null : Math.round(amount * 100);
}

/**
 * Read and check a setup file. Problems are listed in plain language; a file with problems is not
 * used at all (nothing is half-imported).
 */
export function parseSetupFile(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { file: null, errors: ['This is not a setup file Steady can read (it is not valid JSON).'] };
  }
  if (!isObj(raw) || raw.format !== SETUP_FORMAT) return { file: null, errors: ['This is not a Steady setup file.'] };
  if (raw.version !== SETUP_VERSION) return { file: null, errors: [`This setup file is version ${String(raw.version)}; this version of Steady reads version ${SETUP_VERSION}.`] };
  const errors: string[] = [];
  const list = (name: string): Record<string, unknown>[] => {
    const v = raw[name as keyof typeof raw];
    if (v == null) return [];
    if (!Array.isArray(v) || !v.every(isObj)) { errors.push(`"${name}" should be a list.`); return []; }
    return v as Record<string, unknown>[];
  };
  const keys = new Set<string>();
  const needKey = (section: string, r: Record<string, unknown>) => {
    const k = r.key;
    if (typeof k !== 'string' || !k.trim()) { errors.push(`${section}: every entry needs a "key".`); return; }
    if (keys.has(k)) errors.push(`${section}: the key "${k}" is used twice.`);
    keys.add(k);
  };
  const needName = (section: string, r: Record<string, unknown>, field = 'name') => {
    if (typeof r[field] !== 'string' || !(r[field] as string).trim()) errors.push(`${section}: an entry has no ${field}.`);
  };
  const label = (r: Record<string, unknown>) => (typeof r.name === 'string' ? r.name : typeof r.key === 'string' ? r.key : 'an entry');

  for (const r of list('income')) {
    needKey('Income', r); needName('Income', r);
    if (!okAmount(r.amount) || r.amount == null) errors.push(`Income ${label(r)}: the amount should be a number.`);
    if (!okDay(r.payDay) || r.payDay == null) errors.push(`Income ${label(r)}: payDay should be a day of the month (1–31).`);
  }
  for (const r of list('accounts')) { needKey('Accounts', r); needName('Accounts', r); if (typeof r.type !== 'string') errors.push(`Account ${label(r)}: it needs a type.`); }
  for (const r of list('bills')) {
    needKey('Bills', r); needName('Bills', r);
    if (!okAmount(r.amount) || r.amount == null) errors.push(`Bill ${label(r)}: the amount should be a number.`);
    if (!okDay(r.dueDay)) errors.push(`Bill ${label(r)}: dueDay should be a day of the month (1–31), or null when not known.`);
  }
  for (const r of list('subscriptions')) {
    needKey('Subscriptions', r); needName('Subscriptions', r);
    if (!okAmount(r.amount) || r.amount == null) errors.push(`Subscription ${label(r)}: the amount should be a number.`);
    if (!okAmount(r.monthlyLimit) || !okAmount(r.reservePerPaycheck)) errors.push(`Subscription ${label(r)}: limits should be numbers.`);
    if (r.renewalDate != null && r.renewalDate !== '' && !isDate(r.renewalDate)) errors.push(`Subscription ${label(r)}: renewalDate should look like 2026-01-31.`);
  }
  for (const r of list('debts')) {
    needKey('Debts', r); needName('Debts', r);
    if (!okAmount(r.balance) || !okAmount(r.apr) || !okAmount(r.minimumPayment)) errors.push(`Debt ${label(r)}: balance, apr and minimumPayment should be numbers (or null).`);
    if (!okDay(r.dueDay)) errors.push(`Debt ${label(r)}: dueDay should be a day of the month, or null.`);
    if (r.repaymentStartDate != null && !isDate(r.repaymentStartDate)) errors.push(`Debt ${label(r)}: repaymentStartDate should look like 2026-01-31.`);
  }
  for (const r of list('categories')) { needName('Categories', r); if (!okAmount(r.budget)) errors.push(`Category ${label(r)}: the budget should be a number, or left out.`); }
  for (const r of list('goals')) { needKey('Goals', r); needName('Goals', r); if (!okAmount(r.target) || !okAmount(r.saved)) errors.push(`Goal ${label(r)}: target and saved should be numbers (or null).`); }
  for (const r of list('challenges')) {
    needKey('Challenges', r); needName('Challenges', r);
    if (!Number.isInteger(r.slotCount) || (r.slotCount as number) < 1 || (r.slotCount as number) > 1000) errors.push(`Challenge ${label(r)}: slotCount should be a whole number.`);
    if (!okAmount(r.start) || !okAmount(r.increment)) errors.push(`Challenge ${label(r)}: start and increment should be numbers.`);
    if (!isDate(r.startDate)) errors.push(`Challenge ${label(r)}: startDate should look like 2026-01-31.`);
  }
  for (const r of list('templates')) {
    needKey('Templates', r); needName('Templates', r);
    if (!Array.isArray(r.lines)) errors.push(`Template ${label(r)}: it needs a list of lines.`);
  }
  for (const r of list('routines')) {
    needKey('Routines', r); needName('Routines', r);
    if (!['daily', 'weekly', 'payday', 'monthly'].includes(r.kind as string)) errors.push(`Routine ${label(r)}: kind should be daily, weekly, payday or monthly.`);
    if (!Array.isArray(r.steps) || !r.steps.every((s) => typeof s === 'string')) errors.push(`Routine ${label(r)}: steps should be a list of text.`);
  }
  for (const r of list('priorities')) needName('Priorities', r, 'label');
  if (raw.checklist != null && (!Array.isArray(raw.checklist) || !raw.checklist.every((s) => typeof s === 'string'))) errors.push('"checklist" should be a list of text.');
  if (raw.profile != null && !isObj(raw.profile)) errors.push('"profile" should be a set of values.');
  if (raw.dashboard != null && !isObj(raw.dashboard)) errors.push('"dashboard" should be a set of values.');

  return errors.length ? { file: null, errors } : { file: raw as unknown as SetupFile, errors: [] };
}
