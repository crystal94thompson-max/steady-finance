import type { CalendarGroup, CalendarPrefs, CalendarTypeKey } from '../db/settings';
import type { CalendarEventState, CalendarEventType, CustomCalendarEvent, RecordTableName, Reminder } from '../db/types';
import { addDays, type ISODate } from '../lib/dates';
import { type Cents } from '../lib/money';
import { occurrencesBetween } from '../lib/recurrence';
import { obligationFunding, obligationKey, type ObligationFunding } from './allocations';
import { billItems, coveredKeys, recurringItems, type RecurringItem } from './recurring';
import { active, type FinanceData } from './data';
import { debtEvents } from './debtReminders';
import { isPaymentEntry } from './debtMath';
import { paycheckViews } from './income';
import { routineEvents } from './calendarRoutines';
import { contributionDates, CONTRIBUTION_KINDS, entryKind, goalViews, paydaysBefore } from './savingsMath';
import { savingsEvents } from './savingsReminders';
import { subscriptionEvents } from './subscriptions';

/**
 * The unified financial calendar. Every event is worked out from the record it belongs to (an
 * income, a bill, a subscription, a debt, a goal, a routine or a custom event) each time it is
 * shown, so changing that record moves its events and nothing is ever copied or counted twice.
 * What you do with an event in the calendar (tick it off, move a task, snooze, a note) is kept
 * separately, by the event's stable key.
 */

export type EventType = CalendarEventType;

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  payday: 'Payday', bill: 'Bill', subscription: 'Subscription renewal', debt: 'Debt payment', installment: 'Installment payment',
  savings: 'Savings contribution', sinking: 'Planned expense deadline', trial: 'Free trial ends', cancel_deadline: 'Last day to cancel',
  promo: 'Promotional rate ends', goal: 'Goal deadline', routine: 'Financial routine', task: 'Task', custom: 'Custom event',
};

export const EVENT_TYPES = Object.keys(EVENT_TYPE_LABELS) as EventType[];

export const EVENT_GROUP: Record<EventType, CalendarGroup> = {
  payday: 'income', bill: 'bills', subscription: 'subscriptions', trial: 'subscriptions', cancel_deadline: 'subscriptions',
  debt: 'debt', installment: 'debt', promo: 'debt', savings: 'savings', sinking: 'savings', goal: 'savings',
  routine: 'routines', task: 'routines', custom: 'custom',
};

export const GROUP_LABELS: Record<CalendarGroup, string> = {
  income: 'Income', bills: 'Bills', subscriptions: 'Subscriptions', debt: 'Debt payments', savings: 'Savings', routines: 'Routines and tasks', custom: 'Custom events',
};

export type PaymentStatus =
  | 'expected' | 'received' | 'late' | 'scheduled' | 'upcoming' | 'due_today' | 'overdue' | 'partial' | 'paid' | 'skipped' | 'open' | 'done' | 'none';

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  expected: 'Expected (not received yet)', received: 'Received', late: 'Expected, not received yet', scheduled: 'Scheduled', upcoming: 'Upcoming',
  due_today: 'Due today', overdue: 'Overdue', partial: 'Partly paid', paid: 'Paid', skipped: 'Skipped', open: 'To do', done: 'Done', none: 'For information',
};

export type FundingStatus = 'funded' | 'planned' | 'partly_funded' | 'not_funded';

export const FUNDING_STATUS_LABELS: Record<FundingStatus, string> = {
  funded: 'Money set aside', planned: 'Planned from a coming paycheck', partly_funded: 'Partly set aside', not_funded: 'Nothing set aside yet',
};

export interface EventSource {
  table: RecordTableName;
  id: string;
  /** The page that owns the record. */
  href: string;
}

export interface FinancialEvent {
  /** Stable for the same occurrence however its record changes (used for notes, ticks and reminders). */
  key: string;
  type: EventType;
  title: string;
  /** The date shown (a moved task shows on its new date). */
  date: ISODate;
  /** The date the record gives, before any move. */
  originalDate: ISODate;
  expectedCents: Cents | null;
  actualCents: Cents | null;
  direction: 'in' | 'out' | 'none';
  accountId: string | null;
  categoryId: string | null;
  paymentStatus: PaymentStatus;
  fundingStatus: FundingStatus | null;
  /** Paid plus money set aside from paychecks that arrived. */
  reservedCents: Cents;
  /** Planned from paychecks still to come (a plan, not money). */
  plannedCents: Cents;
  source: EventSource | null;
  /** Notes on the record itself. */
  notes: string;
  /** Your note on this one event (kept in the calendar). */
  calendarNote: string;
  reminderOffsets: number[];
  remindersOff: boolean;
  snoozedUntil: string | null;
  dismissedAt: string | null;
  completed: boolean;
  overdue: boolean;
  /** A worked-out estimate (for example an estimated payoff date). */
  estimate: boolean;
  /** The amount is a plan, not money that has arrived or left. */
  projected: boolean;
  /** Something to do: it can be ticked off or moved to another day. */
  isTask: boolean;
  postponed: boolean;
  /** Short extra detail, such as "payment 2 of 4". */
  detail?: string;
  routine?: { routineId: string; scheduledDate: ISODate; steps: Array<{ id: string; label: string }>; done: string[]; skipped: boolean };
  /** Payday: the paycheck key used by the Paycheck Planner. */
  paycheckKey?: string;
  /** Bill: the stored due date record, when there is one. */
  occurrenceId?: string | null;
}

type Draft = Omit<FinancialEvent, 'reminderOffsets' | 'remindersOff' | 'snoozedUntil' | 'dismissedAt' | 'calendarNote' | 'postponed' | 'originalDate' | 'reservedCents' | 'plannedCents' | 'fundingStatus'>
  & Partial<Pick<FinancialEvent, 'reservedCents' | 'plannedCents' | 'fundingStatus' | 'originalDate'>> & { ownOffsets?: number[] | null };

const DAY_STATUS = (date: ISODate, today: ISODate): PaymentStatus => (date < today ? 'overdue' : date === today ? 'due_today' : 'upcoming');

function itemStatus(item: RecurringItem): PaymentStatus {
  switch (item.status) {
    case 'paid': return 'paid';
    case 'skipped': return 'skipped';
    case 'partial': return 'partial';
    case 'overdue': return 'overdue';
    case 'due-today': return 'due_today';
    case 'scheduled': return 'scheduled';
    default: return 'upcoming';
  }
}

function fundingOf(f: ObligationFunding | undefined, item: RecurringItem): Pick<FinancialEvent, 'fundingStatus' | 'reservedCents' | 'plannedCents'> {
  if (!f) return { fundingStatus: item.remainingCents > 0 ? 'not_funded' : null, reservedCents: item.paidCents, plannedCents: 0 };
  const covered = f.paidCents + f.reservedCents;
  const status: FundingStatus = covered >= f.totalCents ? 'funded' : covered + f.plannedCents >= f.totalCents ? 'planned' : covered + f.plannedCents > 0 ? 'partly_funded' : 'not_funded';
  return { fundingStatus: status, reservedCents: covered, plannedCents: f.plannedCents };
}

/** Dates a custom event happens on between two dates. */
export function customEventDates(ev: Pick<CustomCalendarEvent, 'date' | 'frequency' | 'customEvery' | 'customUnit' | 'endDate'>, from: ISODate, to: ISODate): ISODate[] {
  const end = ev.endDate && ev.endDate < to ? ev.endDate : to;
  if (end < from) return [];
  return occurrencesBetween(ev.date, { frequency: ev.frequency, customEvery: ev.customEvery ?? null, customUnit: ev.customUnit ?? null }, from, end);
}

/** Dates a task (reminder) is due: its current date, then its repeats. */
function reminderDates(r: Reminder, from: ISODate, to: ISODate): ISODate[] {
  if (r.frequency === 'once' || r.done) return r.dueDate >= from && r.dueDate <= to ? [r.dueDate] : [];
  return occurrencesBetween(r.dueDate, r.frequency, from, to, 400);
}

export interface GenerateOptions {
  /** Reminder days for each kind of event (from the calendar settings). */
  offsets?: Partial<Record<CalendarTypeKey, number[]>>;
}

/**
 * Every financial event between two dates, generated from the records. Overdue items from before
 * `from` are not included; ask for an earlier `from` to see them.
 */
export function generateEvents(data: FinanceData, from: ISODate, to: ISODate, today: ISODate, options: GenerateOptions = {}): FinancialEvent[] {
  const drafts: Draft[] = [];
  const base = { notes: '', completed: false, overdue: false, estimate: false, projected: false, isTask: false, categoryId: null as string | null, accountId: null as string | null, actualCents: null as Cents | null, expectedCents: null as Cents | null, direction: 'none' as const };

  // Paydays: expected pay is a plan; only pay that arrived is received.
  for (const p of paycheckViews(data, from, to)) {
    // Dates before an income's next payday were dealt with already (logging a paycheck moves it on).
    if (!p.received && !p.record && p.source && !p.source.irregular && p.expectedDate < p.source.nextPayDate) continue;
    const late = !p.received && p.expectedDate < today;
    drafts.push({
      ...base, key: p.source ? `pay-${p.source.id}-${p.expectedDate}` : `pay-${p.key}`, type: 'payday', title: p.received ? `${p.name} paycheck` : `${p.name} payday`,
      date: p.expectedDate, expectedCents: p.expectedCents, actualCents: p.received ? p.receivedCents : null, direction: 'in',
      accountId: p.accountId, paymentStatus: p.received ? 'received' : late ? 'late' : 'expected', completed: p.received, overdue: late, projected: !p.received,
      source: p.source ? { table: 'incomeSources', id: p.source.id, href: '/paycheck' } : null, notes: p.source?.notes ?? '', paycheckKey: p.key,
    });
  }

  // Bills, subscription renewals and debt payments: one shared list, so nothing appears twice.
  const funding = new Map(obligationFunding(data, today, from, to).map((f) => [f.key, f]));
  const debtsWithInstallments = new Set(data.debtInstallments.filter((i) => !i.archived).map((i) => i.debtId));
  for (const item of [...billItems(data, from, to, today), ...recurringItems(data, from, to, today, { sources: ['subscription', 'debt'] })]) {
    const status = itemStatus(item);
    const done = status === 'paid' || status === 'skipped';
    const type: EventType = item.source === 'bill' ? 'bill' : item.source === 'subscription' ? 'subscription' : debtsWithInstallments.has(item.sourceId) ? 'installment' : 'debt';
    const record = item.source === 'bill' ? item.bill : item.source === 'subscription' ? data.subscriptions.find((s) => s.id === item.sourceId) : data.debts.find((d) => d.id === item.sourceId);
    const ownDays = item.source === 'bill' ? (item.bill?.remindersEnabled === false ? [] : item.bill?.reminderDaysBefore != null ? [item.bill.reminderDaysBefore] : null)
      : item.source === 'subscription' ? ((record as { reminderDaysBefore?: number | null } | undefined)?.reminderDaysBefore != null ? [(record as { reminderDaysBefore: number }).reminderDaysBefore] : null) : null;
    drafts.push({
      ...base,
      key: item.source === 'bill' ? `bill-${item.sourceId}-${item.scheduledDate}` : item.key, type, title: item.title, date: item.date, originalDate: item.date,
      expectedCents: item.amountDueCents, actualCents: item.paidCents > 0 ? item.paidCents : null, direction: 'out',
      accountId: item.accountId, categoryId: item.categoryId, paymentStatus: status, completed: done, overdue: status === 'overdue' || (status === 'partial' && item.date < today),
      projected: !done, ...(done ? { fundingStatus: null, reservedCents: item.paidCents, plannedCents: 0 } : fundingOf(funding.get(obligationKey(item)), item)),
      source: { table: item.source === 'bill' ? 'bills' : item.source === 'subscription' ? 'subscriptions' : 'debts', id: item.sourceId, href: item.source === 'bill' ? '/bills' : item.source === 'subscription' ? '/subscriptions' : '/debt' },
      notes: record?.notes ?? '', occurrenceId: item.occurrence?.id ?? null, ownOffsets: ownDays,
      detail: item.autopay ? 'Pays automatically (a note only; Steady never pays it)' : undefined,
    });
  }

  // Subscription charges already recorded (renewals before today are not on the list above).
  for (const t of data.transactions.filter((x) => !x.archived && x.linkedTable === 'subscriptions' && x.linkedId)) {
    const date = t.linkedDate ?? t.date;
    if (date < from || date > to) continue;
    const sub = data.subscriptions.find((s) => s.id === t.linkedId);
    const key = `sub-${t.linkedId}-${date}`;
    const amount = Math.abs(t.amountCents);
    const existing = drafts.find((d) => d.key === key);
    if (existing) { Object.assign(existing, { actualCents: amount, paymentStatus: 'paid', completed: true, projected: false, fundingStatus: null }); continue; }
    drafts.push({
      ...base, key, type: 'subscription', title: sub?.name ?? t.description, date, expectedCents: sub ? null : amount, actualCents: amount, direction: 'out',
      accountId: t.accountId ?? null, categoryId: t.categoryId ?? sub?.categoryId ?? null, paymentStatus: 'paid', completed: true,
      source: { table: 'subscriptions', id: t.linkedId!, href: '/subscriptions' }, notes: sub?.notes ?? '',
    });
  }

  // Debt payments already made that are not part of an open payment above.
  const openDebtDates = new Set(drafts.filter((d) => d.type === 'debt' || d.type === 'installment').map((d) => `${d.source!.id}:${d.date}`));
  for (const p of data.debtPayments.filter((x) => !x.archived && isPaymentEntry(x) && x.date >= from && x.date <= to)) {
    if (p.dueDate && openDebtDates.has(`${p.debtId}:${p.dueDate}`)) continue;
    const debt = data.debts.find((d) => d.id === p.debtId);
    drafts.push({
      ...base, key: `debtpay-${p.id}`, type: debtsWithInstallments.has(p.debtId) ? 'installment' : 'debt', title: `${debt?.name ?? 'Debt'} payment`, date: p.date,
      actualCents: p.amountCents, direction: 'out', accountId: p.accountId ?? null, paymentStatus: 'paid', completed: true,
      source: { table: 'debts', id: p.debtId, href: '/debt' }, notes: p.notes ?? '',
    });
  }

  // Free trials ending, last days to cancel, and end dates.
  for (const e of subscriptionEvents(data.subscriptions, from, to, coveredKeys(data.bills))) {
    if (e.kind !== 'trial' && e.kind !== 'deadline' && e.kind !== 'ends') continue;
    drafts.push({
      ...base, key: e.key, type: e.kind === 'trial' ? 'trial' : 'cancel_deadline', title: e.label, date: e.date, paymentStatus: DAY_STATUS(e.date, today) === 'overdue' ? 'none' : DAY_STATUS(e.date, today),
      accountId: e.sub.accountId ?? null, categoryId: e.sub.categoryId ?? null, source: { table: 'subscriptions', id: e.sub.id, href: '/subscriptions' }, notes: e.sub.notes ?? '',
      detail: e.kind === 'ends' ? 'It does not renew after this.' : 'Steady cannot cancel it for you.',
    });
  }

  // Promotional rates ending and estimated payoff dates (the installments themselves are above).
  for (const e of debtEvents(data, from, to, today)) {
    if (e.key.startsWith('debt-final-')) continue;
    const id = e.key.replace(/^debt-(promo|payoff)-/, '');
    drafts.push({
      ...base, key: e.key, type: e.key.startsWith('debt-promo-') ? 'promo' : 'debt', title: e.label, date: e.date, paymentStatus: 'none', estimate: Boolean(e.estimate),
      source: { table: 'debts', id, href: '/debt' }, detail: e.estimate ? 'An estimate from the repayment plan you follow.' : undefined,
    });
  }

  // Savings: deadlines, estimated finish dates, planned contributions and recorded ones.
  const views = goalViews(data, today);
  for (const e of savingsEvents(data, from, to, today)) {
    const id = e.key.replace(/^goal-(date|estimate)-/, '');
    const view = views.find((v) => v.goal.id === id);
    drafts.push({
      ...base, key: e.key, type: view?.sinking && !e.estimate ? 'sinking' : 'goal', title: e.label, date: e.date, estimate: Boolean(e.estimate),
      expectedCents: view && !e.estimate ? view.targetCents : null, actualCents: view && !e.estimate ? view.progressCents : null,
      paymentStatus: 'none', accountId: view?.goal.accountId ?? null, source: { table: 'goals', id, href: '/savings' }, notes: view?.goal.notes ?? '',
      detail: e.estimate ? 'An estimate from the goal’s plan.' : undefined,
    });
  }
  const recorded = data.goalContributions.filter((c) => !c.archived && c.date >= from && c.date <= to && entryKind(c) !== 'reallocation_in' && entryKind(c) !== 'reallocation_out');
  for (const c of recorded) {
    const goal = data.goals.find((g) => g.id === c.goalId);
    const isIn = CONTRIBUTION_KINDS.has(entryKind(c));
    drafts.push({
      ...base, key: `saved-${c.id}`, type: 'savings', title: `${isIn ? 'Added to' : 'Taken from'} ${goal?.name ?? 'savings'}`, date: c.date, actualCents: c.amountCents,
      direction: 'none', accountId: c.accountId ?? goal?.accountId ?? null, paymentStatus: 'done', completed: true, source: { table: 'goals', id: c.goalId, href: '/savings' }, notes: c.notes ?? '',
    });
  }
  const planFrom = from > today ? from : today;
  for (const v of views.filter((x) => x.status === 'active' && x.remainingCents > 0 && x.monthlyPlanCents > 0)) {
    const g = v.goal;
    const amount = g.contributionCents ?? g.monthlyContributionCents ?? 0;
    if (amount <= 0 || planFrom > to) continue;
    const dates = g.contributionFrequency === 'per_paycheck'
      ? paydaysBefore(data, g.incomeSourceId, planFrom, addDays(to, 1))
      : contributionDates(g.contributionFrequency ?? 'monthly', g.createdAt.slice(0, 10), to).filter((d) => d >= planFrom);
    for (const date of dates) {
      if (recorded.some((c) => c.goalId === g.id && c.date === date)) continue;
      if (g.targetDate && date > g.targetDate) break;
      drafts.push({
        ...base, key: `save-${g.id}-${date}`, type: 'savings', title: `Planned: ${g.name}`, date, expectedCents: amount, direction: 'none',
        accountId: g.accountId ?? null, paymentStatus: 'scheduled', projected: true, source: { table: 'goals', id: g.id, href: '/savings' }, notes: g.notes ?? '',
        detail: 'A plan. Nothing moves until you record it.',
      });
    }
  }

  // Routines: generated from their schedules; your ticks are kept per run.
  for (const r of routineEvents(data, from, to, today)) drafts.push({ ...base, ...r, ownOffsets: r.ownOffsets });

  // Tasks (reminders you added): the current one, then its repeats.
  for (const r of active(data.reminders)) {
    for (const date of reminderDates(r, from, to)) {
      const current = date === r.dueDate;
      const done = current && r.done;
      drafts.push({
        ...base, key: `rem-${r.id}-${date}`, type: 'task', title: r.title, date, paymentStatus: done ? 'done' : current && date < today ? 'overdue' : 'open',
        completed: done, overdue: current && !done && date < today, isTask: current && !done, source: { table: 'reminders', id: r.id, href: '/calendar' }, notes: r.notes ?? '',
        detail: r.isRequired ? 'Required' : undefined,
      });
    }
  }

  // Custom events you added. Moved tasks may come from before the range, so look back a little.
  const states = new Map(data.calendarEventStates.filter((s) => !s.archived).map((s) => [s.eventKey, s]));
  for (const ev of active(data.calendarEvents)) {
    for (const date of customEventDates(ev, addDays(from, -120), to)) {
      const amount = ev.direction !== 'none' ? ev.amountCents ?? null : null;
      drafts.push({
        ...base, key: `cal-${ev.id}-${date}`, type: 'custom', title: ev.title, date, expectedCents: amount, direction: ev.direction,
        accountId: ev.accountId ?? null, categoryId: ev.categoryId ?? null, paymentStatus: ev.isTask ? 'open' : 'none', isTask: Boolean(ev.isTask),
        projected: amount != null, source: { table: 'calendarEvents', id: ev.id, href: '/calendar' }, notes: ev.notes ?? '', ownOffsets: ev.reminderOffsets ?? null,
      });
    }
  }

  const events = drafts.map((d) => finish(d, states.get(d.key), today, options));
  const seen = new Set<string>();
  return events
    .filter((e) => e.date >= from && e.date <= to && !seen.has(e.key) && (seen.add(e.key), true))
    .sort(compareEvents);
}

const TYPE_ORDER: Record<EventType, number> = {
  payday: 0, bill: 1, debt: 2, installment: 3, subscription: 4, trial: 5, cancel_deadline: 6, promo: 7, savings: 8, sinking: 9, goal: 10, routine: 11, task: 12, custom: 13,
};

export function compareEvents(a: FinancialEvent, b: FinancialEvent): number {
  return a.date.localeCompare(b.date) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title);
}

function finish(d: Draft, state: CalendarEventState | undefined, today: ISODate, options: GenerateOptions): FinancialEvent {
  const { ownOffsets, ...rest } = d;
  const ev: FinancialEvent = {
    ...rest, originalDate: d.originalDate ?? d.date, fundingStatus: d.fundingStatus ?? null, reservedCents: d.reservedCents ?? 0, plannedCents: d.plannedCents ?? 0,
    reminderOffsets: ownOffsets ?? options.offsets?.[d.type] ?? [], remindersOff: false, snoozedUntil: null, dismissedAt: null, calendarNote: '', postponed: false,
  };
  if (!state) return ev;
  ev.calendarNote = state.notes ?? '';
  ev.snoozedUntil = state.snoozedUntil ?? null;
  ev.dismissedAt = state.dismissedAt ?? null;
  ev.remindersOff = Boolean(state.remindersOff);
  if (state.reminderOffsets) ev.reminderOffsets = state.reminderOffsets;
  // Ticking off and moving only apply to tasks. A bill's due date is never moved from here.
  if (ev.type === 'custom' && ev.isTask) {
    if (state.completedAt) { ev.completed = true; ev.paymentStatus = 'done'; ev.isTask = false; }
    if (state.postponedTo && !ev.completed) { ev.date = state.postponedTo; ev.postponed = true; }
  }
  if (ev.type === 'custom' && ev.isTask && !ev.completed) {
    ev.overdue = ev.date < today;
    ev.paymentStatus = ev.overdue ? 'overdue' : 'open';
  }
  return ev;
}

// ---------------------------------------------------------------- filters

export function filterEvents(events: FinancialEvent[], prefs: Pick<CalendarPrefs, 'hiddenGroups' | 'showCompleted' | 'showOverdue' | 'hiddenAccounts' | 'hiddenCategories'>): FinancialEvent[] {
  return events.filter((e) => {
    if (prefs.hiddenGroups.includes(EVENT_GROUP[e.type])) return false;
    if (!prefs.showCompleted && e.completed) return false;
    if (!prefs.showOverdue && e.overdue) return false;
    if (e.accountId && prefs.hiddenAccounts.includes(e.accountId)) return false;
    if (e.categoryId && prefs.hiddenCategories.includes(e.categoryId)) return false;
    return true;
  });
}

/** What is left to pay on an outgoing event (0 when done). */
export const remainingOf = (e: Pick<FinancialEvent, 'expectedCents' | 'actualCents' | 'completed'>): Cents => (e.completed ? 0 : Math.max(0, (e.expectedCents ?? 0) - (e.actualCents ?? 0)));

/** The event to focus on: the first unfinished one today or later, or an overdue one first. */
export function nextFocusEvent(events: FinancialEvent[], today: ISODate, skip: string[] = []): FinancialEvent | null {
  const open = events.filter((e) => !e.completed && !e.estimate && e.paymentStatus !== 'none' && !skip.includes(e.key));
  return open.find((e) => e.overdue) ?? open.find((e) => e.date >= today) ?? null;
}

// ---------------------------------------------------------------- the daily agenda

export interface DayAgenda {
  date: ISODate;
  expectedIncome: FinancialEvent[];
  receivedIncome: FinancialEvent[];
  upcomingPayments: FinancialEvent[];
  completedPayments: FinancialEvent[];
  /** Still open from this day or earlier. */
  outstanding: FinancialEvent[];
  savings: FinancialEvent[];
  tasks: FinancialEvent[];
  other: FinancialEvent[];
  /** Expected in minus still to pay out on this day (a projection). */
  netCents: Cents;
  expectedInCents: Cents;
  receivedInCents: Cents;
  dueOutCents: Cents;
  paidOutCents: Cents;
}

const PAYMENT_TYPES: ReadonlySet<EventType> = new Set(['bill', 'subscription', 'debt', 'installment']);

/**
 * One day: income expected and received kept apart, payments still to make and payments made kept
 * apart, anything still open from earlier days, savings, tasks and routines.
 */
export function dayAgenda(events: FinancialEvent[], date: ISODate, today: ISODate): DayAgenda {
  const on = events.filter((e) => e.date === date);
  const pays = on.filter((e) => PAYMENT_TYPES.has(e.type));
  const income = on.filter((e) => e.type === 'payday' || (e.type === 'custom' && e.direction === 'in'));
  const expectedIncome = income.filter((e) => !e.completed);
  const receivedIncome = income.filter((e) => e.completed);
  const customOut = on.filter((e) => e.type === 'custom' && e.direction === 'out');
  const upcomingPayments = [...pays.filter((e) => !e.completed), ...customOut.filter((e) => !e.completed)];
  const completedPayments = [...pays.filter((e) => e.completed), ...customOut.filter((e) => e.completed)];
  const outstanding = date >= today ? events.filter((e) => e.date < date && e.overdue && !e.completed && (PAYMENT_TYPES.has(e.type) || e.isTask || e.type === 'routine')) : [];
  const savings = on.filter((e) => e.type === 'savings');
  const tasks = on.filter((e) => e.type === 'routine' || e.type === 'task' || (e.type === 'custom' && e.direction === 'none' && e.isTask));
  const used = new Set([...expectedIncome, ...receivedIncome, ...upcomingPayments, ...completedPayments, ...savings, ...tasks].map((e) => e.key));
  const other = on.filter((e) => !used.has(e.key));
  const expectedIn = expectedIncome.reduce((s, e) => s + (e.expectedCents ?? 0), 0);
  const dueOut = upcomingPayments.reduce((s, e) => s + remainingOf(e), 0);
  return {
    date, expectedIncome, receivedIncome, upcomingPayments, completedPayments, outstanding, savings, tasks, other,
    expectedInCents: expectedIn, receivedInCents: receivedIncome.reduce((s, e) => s + (e.actualCents ?? 0), 0), dueOutCents: dueOut,
    paidOutCents: completedPayments.reduce((s, e) => s + (e.actualCents ?? 0), 0), netCents: expectedIn - dueOut,
  };
}

/** Days from `from` to `to` inclusive. */
export function daysIn(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to && out.length < 800; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The first day of the week that holds `date`. */
export function weekOf(date: ISODate, weekStartsOn: 0 | 1): ISODate {
  const day = new Date(`${date}T12:00:00`).getDay();
  return addDays(date, -((day - weekStartsOn + 7) % 7));
}
