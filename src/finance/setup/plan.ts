import { DEFAULT_SETTINGS, type AppSettings } from '../../db/settings';
import type { DataStatusMap, RecordTableName } from '../../db/types';
import { addMonths, daysInMonth, type ISODate } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import type { FinanceData } from '../data';
import { DEFAULT_FINANCIAL_PRIORITIES, normalizePriorities } from '../financialPriorities';
import { toCents, type Certainty, type SetupFile } from './profile';

/**
 * The review screen's content: what personal setup would add, what is already in Steady, and
 * what still needs details. Building the plan reads nothing but what it is given and changes
 * nothing; only applying it (apply.ts) writes, and only the items you leave ticked.
 */

export type PlanSection = 'profile' | 'income' | 'accounts' | 'bills' | 'subscriptions' | 'debts' | 'categories' | 'goals' | 'challenges' | 'templates' | 'priorities' | 'routines' | 'dashboard';

export const PLAN_SECTION_TITLE: Record<PlanSection, string> = {
  profile: 'Profile', income: 'Income', accounts: 'Accounts', bills: 'Bills', subscriptions: 'Subscriptions', debts: 'Debts',
  categories: 'Spending categories', goals: 'Savings goals', challenges: 'Savings challenges', templates: 'Paycheck plan',
  priorities: 'Financial priorities', routines: 'Routines', dashboard: 'Dashboard',
};

/** add = will be added; exists = already in Steady (left alone); removed = you deleted it after an earlier setup (not added back). */
export type PlanAction = 'add' | 'exists' | 'removed';

export interface PlanFlag { label: string; status: 'estimate' | 'missing' }

/** A reference to another setup record, filled in with its id when applied. */
export interface PlanRef { field: string; table: RecordTableName; key: string }

export interface PlanItem {
  /** `${table}:${key}`: also the setup key stored on the record. */
  id: string;
  section: PlanSection;
  table: RecordTableName | 'settings';
  key: string;
  title: string;
  detail: string;
  action: PlanAction;
  /** Why it is not added. */
  reason?: string;
  flags: PlanFlag[];
  /** The record to add (amounts in cents). */
  record?: Record<string, unknown>;
  refs?: PlanRef[];
  /** Settings changes (only blanks are filled; see apply). */
  settings?: Partial<Record<keyof AppSettings, unknown>>;
  /** An existing record this one stands for (when it is already in Steady). */
  existingId?: string;
}

export interface SetupPlan {
  items: PlanItem[];
  counts: { add: number; exists: number; removed: number; flagged: number };
}

export type PlanData = Pick<FinanceData, 'accounts' | 'bills' | 'subscriptions' | 'debts' | 'categories' | 'goals' | 'incomeSources' | 'savingsChallenges' | 'allocationTemplates' | 'financialRoutines'>;

/** The next date that falls on this day of the month (today included); short months use their last day. */
export function nextDayOfMonth(today: ISODate, day: number): ISODate {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const thisMonth = `${today.slice(0, 7)}-${String(Math.min(day, daysInMonth(y, m))).padStart(2, '0')}`;
  if (thisMonth >= today) return thisMonth;
  return addMonths(`${today.slice(0, 7)}-01`, 1, day);
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const usd = (dollars: number | null | undefined) => (dollars == null ? null : formatMoney(Math.round(dollars * 100)));
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const statusOf = (is: Certainty | undefined): 'estimate' | 'confirmed' => (is === 'estimate' ? 'estimate' : 'confirmed');

function marks(entries: Array<[string, 'estimate' | 'missing' | 'confirmed' | null | false | undefined]>): DataStatusMap {
  const out: DataStatusMap = {};
  for (const [field, s] of entries) if (s) out[field] = s;
  return out;
}

function flagsFrom(status: DataStatusMap, labels: Record<string, string>): PlanFlag[] {
  return Object.entries(status)
    .filter((e): e is [string, 'estimate' | 'missing'] => e[1] === 'estimate' || e[1] === 'missing')
    .map(([f, s]) => ({ status: s, label: labels[f] ?? f }));
}

const DEBT_TYPES = new Set(['credit_card', 'line_of_credit', 'personal', 'auto', 'student_loan', 'mortgage', 'affirm', 'afterpay', 'klarna', 'installment', 'medical', 'other']);
const ACCOUNT_TYPES = new Set(['checking', 'savings', 'cash', 'credit_card', 'personal_loan', 'auto_loan', 'student_loan', 'line_of_credit', 'retirement', 'investment', 'bnpl', 'custom']);
const GOAL_TYPES = new Set(['emergency', 'vacation', 'vehicle', 'education', 'home', 'medical', 'holiday', 'gifts', 'annual_bills', 'retirement', 'purchase', 'custom']);

/** Build the review list. `appliedKeys` are setup keys added by an earlier setup (kept in settings). */
export function buildSetupPlan(file: SetupFile, data: PlanData, settings: AppSettings, today: ISODate): SetupPlan {
  const items: PlanItem[] = [];
  const applied = new Set(settings.setup?.appliedKeys ?? []);

  /** Already there (same setup key, or a record you made with the same name), or removed after an earlier setup. */
  const match = (table: RecordTableName, key: string, name: string, records: Array<{ id: string; name: string; setupKey?: string | null; archived: 0 | 1; isDemo: 0 | 1 }>, extra?: (r: never) => boolean): Pick<PlanItem, 'action' | 'reason' | 'existingId'> => {
    const id = `${table}:${key}`;
    const bySetup = records.find((r) => r.setupKey === id);
    if (bySetup) return { action: 'exists', reason: bySetup.archived ? 'Added by an earlier setup (archived now, left alone)' : 'Added by an earlier setup', existingId: bySetup.id };
    const byName = records.find((r) => !r.archived && !r.isDemo && norm(r.name) === norm(name) && (!extra || extra(r as never)));
    if (byName) return { action: 'exists', reason: `Already in Steady as “${byName.name}” (yours is kept as it is)`, existingId: byName.id };
    if (applied.has(id)) return { action: 'removed', reason: 'Added by an earlier setup and later deleted, so it is not added back' };
    return { action: 'add' };
  };

  // ---- profile (settings: only blanks are filled)
  if (file.profile) {
    const p = file.profile;
    const current = settings.profile;
    const fill: Record<string, unknown> = {};
    const set = (k: keyof AppSettings['profile'], v: unknown, blank: unknown) => { if (v != null && v !== '' && current[k] === blank && current[k] !== v) fill[k] = v; };
    set('fullName', p.fullName, '');
    set('timeZone', p.timeZone, '');
    set('budgetCycle', p.budgetCycle, 'monthly');
    set('payFrequency', p.payFrequency, '');
    set('paycheckEstimateCents', toCents(p.paycheckEstimate), null);
    set('monthlyIncomeEstimateCents', toCents(p.monthlyIncomeEstimate), null);
    set('employment', p.employment, '');
    set('planningMethod', p.planningMethod, '');
    const patch: Partial<Record<keyof AppSettings, unknown>> = {};
    if (Object.keys(fill).length) patch.profile = fill;
    if (p.fullName && !settings.displayName) patch.displayName = p.fullName.split(' ')[0];
    const details = [p.fullName, p.employment, p.payFrequency === 'semimonthly' ? 'paid twice a month' : p.payFrequency, p.paycheckEstimate != null ? `about ${usd(p.paycheckEstimate)} a paycheck` : null, p.timeZone].filter(Boolean).join(' · ');
    items.push({
      id: 'settings:profile', section: 'profile', table: 'settings', key: 'profile', title: 'Your profile', detail: details,
      action: Object.keys(patch).length ? 'add' : 'exists', reason: Object.keys(patch).length ? undefined : 'Already filled in (yours is kept)',
      flags: p.paycheckEstimate != null || p.monthlyIncomeEstimate != null ? [{ status: 'estimate', label: 'income' }] : [], settings: patch,
    });
  }

  // ---- income
  for (const inc of file.income ?? []) {
    const status = marks([['amountCents', statusOf(inc.amountIs)], ['nextPayDate', statusOf(inc.payDayIs)]]);
    items.push({
      id: `incomeSources:${inc.key}`, section: 'income', table: 'incomeSources', key: inc.key, title: inc.name,
      detail: `${usd(inc.amount)} on the ${ordinal(inc.payDay)} of each month`, flags: flagsFrom(status, { amountCents: 'amount', nextPayDate: 'payday' }),
      ...match('incomeSources', inc.key, inc.name, data.incomeSources),
      record: {
        name: inc.name, amountCents: toCents(inc.amount), isVariableAmount: false, frequency: 'monthly', nextPayDate: nextDayOfMonth(today, inc.payDay),
        incomeType: inc.incomeType ?? 'employment', accountId: null, templateId: null, dataStatus: status,
      },
    });
  }

  // ---- accounts (balances are never assumed: each starts as "finish setup")
  for (const a of file.accounts ?? []) {
    const type = ACCOUNT_TYPES.has(a.type) ? a.type : 'custom';
    items.push({
      id: `accounts:${a.key}`, section: 'accounts', table: 'accounts', key: a.key, title: a.name,
      detail: [a.institution, type.replace(/_/g, ' ')].filter(Boolean).join(' · '), flags: [{ status: 'missing', label: 'balance' }],
      ...match('accounts', a.key, a.name, data.accounts),
      record: {
        name: a.name, type, institution: a.institution ?? '', openingBalanceCents: null, openingDate: today, balanceAsOf: null, purpose: a.purpose ?? null,
        includeInNetWorth: true, draft: true, dataStatus: { openingBalanceCents: 'missing' },
      },
    });
  }

  // ---- debts
  for (const d of file.debts ?? []) {
    const deferred = d.repaymentStatus === 'deferred';
    const status = marks([
      ['balanceCents', d.balance == null ? 'missing' : 'confirmed'],
      ['aprBps', d.apr == null && !deferred ? 'missing' : d.apr == null ? null : 'confirmed'],
      ['minimumPaymentCents', d.minimumPayment == null ? (deferred ? null : 'missing') : statusOf(d.minimumPaymentIs)],
      ['nextDueDate', d.dueDay == null ? (deferred ? null : 'missing') : statusOf(d.dueDayIs)],
      ['repaymentStartDate', deferred && !d.repaymentStartDate ? 'missing' : null],
    ]);
    const facts = [
      d.balance != null ? `owes ${usd(d.balance)}` : null,
      d.minimumPayment != null ? `${usd(d.minimumPayment)} a month` : null,
      d.dueDay ? `due the ${ordinal(d.dueDay)}` : null,
      deferred ? `deferred${d.repaymentStartDate ? ` until ${d.repaymentStartDate}` : ''}` : null,
    ].filter(Boolean);
    items.push({
      id: `debts:${d.key}`, section: 'debts', table: 'debts', key: d.key, title: d.name,
      detail: [d.lender, ...facts].filter(Boolean).join(' · '),
      flags: flagsFrom(status, { balanceCents: 'balance', aprBps: 'interest rate', minimumPaymentCents: 'minimum payment', nextDueDate: 'due date', repaymentStartDate: 'repayment start' }),
      ...match('debts', d.key, d.name, data.debts),
      record: {
        name: d.name, debtType: DEBT_TYPES.has(d.debtType) ? d.debtType : 'other', lender: d.lender ?? '', merchant: d.merchant ?? '',
        balanceCents: toCents(d.balance) ?? 0, originalBalanceCents: null, aprBps: d.apr == null ? null : Math.round(d.apr * 100),
        minimumPaymentCents: toCents(d.minimumPayment) ?? 0, nextDueDate: d.dueDay ? nextDayOfMonth(today, d.dueDay) : null,
        status: 'active', autopay: false, balanceAsOf: d.balance != null ? today : null,
        repaymentStatus: d.repaymentStatus ?? null, repaymentStartDate: d.repaymentStartDate ?? null, dataStatus: status,
      },
      refs: d.account ? [{ field: 'accountId', table: 'accounts', key: d.account }] : undefined,
    });
  }

  // ---- categories (budgets stay unassigned unless the file gives one)
  for (const c of file.categories ?? []) {
    const key = norm(c.name).replace(/[^a-z0-9]+/g, '-');
    const status = marks([['budgetCents', c.budget == null ? 'missing' : 'confirmed']]);
    items.push({
      id: `categories:${key}`, section: 'categories', table: 'categories', key, title: c.name,
      detail: `${c.essential ? 'Essential' : 'Discretionary'} · ${c.budget != null ? `${usd(c.budget)} a month` : 'no budget yet'}`,
      flags: c.budget == null ? [{ status: 'missing', label: 'budget' }] : [],
      ...match('categories', key, c.name, data.categories, (r: { kind?: string }) => r.kind === 'expense'),
      record: { name: c.name, kind: 'expense', isEssential: c.essential, budgetCents: toCents(c.budget), budgetPeriod: c.budget != null ? 'monthly' : null, dataStatus: status },
    });
  }
  const categoryKey = (name: string | undefined) => (name ? norm(name).replace(/[^a-z0-9]+/g, '-') : null);

  // ---- bills (never marked paid; a due date not known yet creates no due dates)
  for (const b of file.bills ?? []) {
    const status = marks([['amountCents', b.variable ? 'estimate' : statusOf(b.amountIs)], ['dueDate', b.dueDay == null ? 'missing' : statusOf(b.dueDayIs)]]);
    const refs: PlanRef[] = [];
    const cat = categoryKey(b.category);
    if (cat) refs.push({ field: 'categoryId', table: 'categories', key: cat });
    if (b.income) refs.push({ field: 'incomeSourceId', table: 'incomeSources', key: b.income });
    if (b.coversDebt) refs.push({ field: 'coversId', table: 'debts', key: b.coversDebt });
    items.push({
      id: `bills:${b.key}`, section: 'bills', table: 'bills', key: b.key, title: b.name,
      detail: `${usd(b.amount)}${b.variable ? ' (varies)' : ''} · ${b.dueDay ? `due the ${ordinal(b.dueDay)}` : 'due date to confirm'}${(b.paycheckSplit ?? 1) > 1 ? ` · split across ${b.paycheckSplit} paychecks` : ''}`,
      flags: flagsFrom(status, { amountCents: 'amount', dueDate: 'due date' }),
      ...match('bills', b.key, b.name, data.bills),
      record: {
        name: b.name, amountCents: toCents(b.amount), isVariableAmount: Boolean(b.variable), frequency: 'monthly',
        dueDate: b.dueDay ? nextDayOfMonth(today, b.dueDay) : addMonths(`${today.slice(0, 7)}-01`, 1),
        autopay: false, isEssential: b.essential !== false, status: 'active', paycheckSplit: Math.max(1, Math.min(4, b.paycheckSplit ?? 1)),
        coversTable: b.coversDebt ? 'debts' : null, dataStatus: status,
      },
      refs,
    });
  }

  // ---- subscriptions (cancelled ones are history only)
  for (const s of file.subscriptions ?? []) {
    const cancelled = s.status === 'cancelled';
    const status = marks([['amountCents', statusOf(s.amountIs)], ['nextRenewalDate', !cancelled && !s.renewalDate ? 'missing' : null]]);
    const cat = categoryKey(s.category);
    items.push({
      id: `subscriptions:${s.key}`, section: 'subscriptions', table: 'subscriptions', key: s.key, title: s.name,
      detail: cancelled
        ? `Cancelled${s.cancelledOn ? ` ${s.cancelledOn}` : ''} · kept as history, never charged`
        : `${usd(s.amount)} a month${s.monthlyLimit ? ` · up to ${usd(s.monthlyLimit)} a month${s.reservePerPaycheck ? `, ${usd(s.reservePerPaycheck)} set aside each paycheck` : ''}` : ''}${s.category ? ` · ${s.category}` : ''}`,
      flags: flagsFrom(status, { amountCents: 'amount', nextRenewalDate: 'renewal date' }),
      ...match('subscriptions', s.key, s.name, data.subscriptions),
      record: {
        name: s.name, amountCents: toCents(s.amount), frequency: 'monthly', nextRenewalDate: s.renewalDate || '', status: cancelled ? 'cancelled' : 'active',
        autoRenew: !cancelled, cancelledOn: s.cancelledOn ?? null, budgetCapCents: toCents(s.monthlyLimit), reservePerPaycheckCents: toCents(s.reservePerPaycheck),
        dataStatus: status,
      },
      refs: cat ? [{ field: 'categoryId', table: 'categories', key: cat }] : undefined,
    });
  }

  // ---- goals (targets and balances only when given)
  for (const [i, g] of (file.goals ?? []).entries()) {
    const status = marks([['targetCents', g.target == null ? 'missing' : 'confirmed'], ['savedCents', g.saved == null ? 'missing' : 'confirmed']]);
    items.push({
      id: `goals:${g.key}`, section: 'goals', table: 'goals', key: g.key, title: g.name,
      detail: [g.target != null ? `target ${usd(g.target)}` : 'target to set', g.saved != null ? `${usd(g.saved)} saved` : null].filter(Boolean).join(' · '),
      flags: flagsFrom(status, { targetCents: 'target', savedCents: 'current balance' }),
      ...match('goals', g.key, g.name, data.goals),
      record: {
        name: g.name, goalType: GOAL_TYPES.has(g.goalType) ? g.goalType : 'custom', targetCents: toCents(g.target) ?? 0, savedCents: toCents(g.saved) ?? 0,
        startingCents: toCents(g.saved) ?? 0, status: 'active', priority: 'medium', sortOrder: i, dataStatus: status,
      },
    });
  }

  // ---- savings challenges (nothing is marked done)
  for (const c of file.challenges ?? []) {
    const total = c.slotCount * c.start + (c.increment * c.slotCount * (c.slotCount - 1)) / 2;
    items.push({
      id: `savingsChallenges:${c.key}`, section: 'challenges', table: 'savingsChallenges', key: c.key, title: c.name,
      detail: `${c.slotCount} envelopes, ${usd(c.start)} to ${usd(c.start + c.increment * (c.slotCount - 1))} · ${usd(total)} in all · started ${c.startDate} · none filled yet`,
      flags: [], ...match('savingsChallenges', c.key, c.name, data.savingsChallenges),
      record: { name: c.name, kind: 'envelopes', status: 'active', startDate: c.startDate, frequency: 'any', slotCount: c.slotCount, startCents: toCents(c.start), incrementCents: toCents(c.increment), goalId: null },
      refs: c.goal ? [{ field: 'goalId', table: 'goals', key: c.goal }] : undefined,
    });
  }

  // ---- paycheck plan templates
  for (const t of file.templates ?? []) {
    const refs: PlanRef[] = [];
    const lines = t.lines.map((l, i) => {
      const tableFor = { subscription: 'subscriptions', bill: 'bills', debt: 'debts', goal: 'goals' } as const;
      if (l.target) refs.push({ field: `lines.${i}.targetId`, table: tableFor[l.target.kind], key: l.target.key });
      return {
        id: `line-${i + 1}`, group: l.group, targetType: l.target?.kind ?? 'none', targetId: null, label: l.label, mode: l.mode,
        amountCents: toCents(l.amount), percentBps: l.percent == null ? null : Math.round(l.percent * 100),
      };
    });
    for (const k of t.incomes ?? []) refs.push({ field: 'link:templateId', table: 'incomeSources', key: k });
    items.push({
      id: `allocationTemplates:${t.key}`, section: 'templates', table: 'allocationTemplates', key: t.key, title: t.name,
      detail: t.lines.map((l) => l.label).join(' → ') + ' · whatever is left stays unassigned', flags: [],
      ...match('allocationTemplates', t.key, t.name, data.allocationTemplates),
      record: { name: t.name, incomeSourceId: null, lines }, refs,
    });
  }

  // ---- routines
  for (const [i, r] of (file.routines ?? []).entries()) {
    items.push({
      id: `financialRoutines:${r.key}`, section: 'routines', table: 'financialRoutines', key: r.key, title: r.name,
      detail: `${r.kind === 'payday' ? 'Each payday' : r.kind === 'daily' ? 'Every day' : r.kind === 'weekly' ? 'Every week' : 'Every month'}: ${r.steps.join(', ')}`, flags: [],
      ...match('financialRoutines', r.key, r.name, data.financialRoutines),
      record: {
        name: r.name, kind: r.kind, steps: r.steps.map((label, n) => ({ id: `s${n + 1}`, label })), weekday: r.kind === 'weekly' ? r.weekday ?? 0 : null,
        monthDay: r.kind === 'monthly' ? r.monthDay ?? 28 : null, incomeSourceId: null, startDate: today, status: 'active', pausedUntil: null, sortOrder: 100 + i, remindersOn: true,
      },
    });
  }

  // ---- financial priorities (only when you have not changed the starting list)
  if (file.priorities?.length) {
    const list = normalizePriorities(file.priorities);
    const untouched = JSON.stringify(settings.financialPriorities) === JSON.stringify(DEFAULT_FINANCIAL_PRIORITIES);
    items.push({
      id: 'settings:priorities', section: 'priorities', table: 'settings', key: 'priorities', title: 'Your financial priorities',
      detail: list.map((p, i) => `${i + 1}. ${p.label}`).join(' · '), flags: [],
      action: untouched ? 'add' : 'exists', reason: untouched ? undefined : 'You already set your own priorities (kept as they are)',
      settings: { financialPriorities: list },
    });
  }

  // ---- dashboard and daily checklist
  if (file.dashboard || file.checklist?.length) {
    const patch: Partial<Record<keyof AppSettings, unknown>> = {};
    const notes: string[] = [];
    if (file.dashboard?.open && settings.dashboard.collapsed.length === 0 && settings.dashboard.hidden.length === 0) {
      patch.dashboard = { open: file.dashboard.open };
      notes.push(`Open: ${file.dashboard.open.join(', ')}; everything else folded away`);
    }
    if (file.dashboard?.extraActions != null && settings.priorities.secondaryCount === 3) {
      patch.priorities = { secondaryCount: file.dashboard.extraActions };
      notes.push(file.dashboard.extraActions === 0 ? 'one main action at a time' : `${file.dashboard.extraActions} extra actions`);
    }
    const untouched = JSON.stringify(settings.checkin.items) === JSON.stringify(DEFAULT_SETTINGS.checkin.items);
    const have = new Set(untouched ? [] : settings.checkin.items.map((i) => norm(i.label)));
    const add = (file.checklist ?? []).filter((l) => !have.has(norm(l)));
    if (add.length || (file.checklist?.length && !settings.checkin.enabled)) {
      patch.checkin = { add };
      notes.push(`Daily checklist: ${(file.checklist ?? []).join(', ')}`);
    }
    items.push({
      id: 'settings:dashboard', section: 'dashboard', table: 'settings', key: 'dashboard', title: 'Dashboard layout and daily checklist',
      detail: notes.join(' · ') || 'Already arranged your way', flags: [],
      action: Object.keys(patch).length ? 'add' : 'exists', reason: Object.keys(patch).length ? undefined : 'You already arranged your dashboard (kept as it is)', settings: patch,
    });
  }

  const counts = {
    add: items.filter((i) => i.action === 'add').length,
    exists: items.filter((i) => i.action === 'exists').length,
    removed: items.filter((i) => i.action === 'removed').length,
    flagged: items.filter((i) => i.action === 'add' && i.flags.length > 0).length,
  };
  return { items, counts };
}
