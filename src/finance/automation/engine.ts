import { db } from '../../db/database';
import { buildRecord } from '../../db/repository';
import { getSettings, updateSettings, type AppSettings } from '../../db/settings';
import type {
  AppNotification, AutomationKey, AutomationRule, AutomationRun, AutomationRunStatus, AutomationTrigger, NotificationCategory, NotificationKind,
  RecordRef, RecordTableName, ScheduledReminder, Transaction,
} from '../../db/types';
import { addDays, today as todayISO, type ISODate } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { ensureBillOccurrences } from '../bills';
import { generateEvents, type FinancialEvent } from '../calendar';
import { projectCashFlow } from '../calendarForecast';
import { loadFinanceData, type FinanceData } from '../data';
import { paycheckViews } from '../income';
import { balanceAgeDays, hasKnownBalance, isSpendable } from '../ledger';
import { addMonthsToKey, monthKeyOf, weekStart } from '../period';
import { budgetStatuses } from '../spending';
import { suggestAllocations } from '../allocations';
import { duplicatePairs, ruleMatchesNow, uncertainEntries } from './assistant';
import { consistencyView } from './consistency';
import {
  AUTOMATION_BY_KEY, AUTOMATIONS, FAILURE_NOTICE_AFTER, KIND_FOR_TYPE, retryDelayMinutes, settingsFor, type AutomationDef,
} from './definitions';
import { categoryFor, devicePlan, dueToDeliver, eventKeyOf, messageFor, planReminders, type DeviceNotice } from './reminderPlan';

/**
 * The automation engine. It runs while Steady is open: when the app opens, then every few minutes.
 * There is no background process, so nothing runs while Steady is closed; when it opens again,
 * each automation catches up once (reminders that came due while it was closed arrive as one per
 * item, not a pile).
 *
 * Safety:
 * - Automations only read records and make due dates, reminders and inbox messages. None of them pays,
 *   confirms income, cancels, transfers or contacts a bank.
 * - The one that can change records (filling in categories) only uses rules you approved, is off
 *   unless you turn it on, and each run can be undone from the history.
 * - Every message has a key; the same key is never created twice, so nothing is ever sent twice.
 * - Each run is written to the history with what it made or changed, and any error.
 * - A run that fails is tried again later (5 minutes, then 15, 1 hour, 4 hours, then daily); after
 *   three failures in a row a message explains what happened.
 * - A short lease stops two tabs running the same automation at the same moment.
 */

export interface NotificationDraft {
  dedupeKey: string;
  kind: NotificationKind;
  category: NotificationCategory;
  title: string;
  body: string;
  href: string | null;
  eventDate: ISODate | null;
  source: RecordRef | null;
}

export interface RunOutcome {
  summary: string;
  created: RecordRef[];
  changed: AutomationRun['changed'];
  notifications: NotificationDraft[];
  /**
   * Keys of this automation's open messages that still apply. Any other open message of this
   * automation is marked done (the record shows it was dealt with). Leave out to resolve nothing.
   */
  stillOpen?: Set<string>;
  /** Messages delivered by the runner itself (planned reminders). */
  delivered?: number;
}

interface RunContext {
  def: AutomationDef;
  config: Record<string, number | boolean>;
  settings: AppSettings;
  data: FinanceData;
  now: Date;
  today: ISODate;
}

const LEASE_MS = 2 * 60_000;
const HISTORY_DAYS = 90;
const QUIET_HISTORY_DAYS = 7;

export const deviceTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

const localDate = (d: Date): ISODate => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function isDemoRef(data: FinanceData, ref: RecordRef | null): 0 | 1 {
  if (!ref) return 0;
  const rows = (data as unknown as Record<string, Array<{ id: string; isDemo: 0 | 1 }>>)[ref.table];
  return rows?.find((r) => r.id === ref.id)?.isDemo ?? 0;
}

/** Adds a message unless one with the same key already exists (open, done or dismissed). Returns its id, or null when it already existed. */
export async function addNotification(draft: NotificationDraft, automationKey: AutomationKey | null, isDemo: 0 | 1): Promise<string | null> {
  return db.transaction('rw', db.notifications, async () => {
    if (await db.notifications.where('dedupeKey').equals(draft.dedupeKey).count()) return null;
    const record = buildRecord<AppNotification>({ ...draft, automationKey, status: 'open', snoozedUntil: null, resolvedAt: null, deliveredAt: null, notes: '' }, isDemo);
    try {
      await db.notifications.add(record);
    } catch (error) {
      // Another tab added the same message first: the unique key keeps only one.
      if ((error as { name?: string }).name === 'ConstraintError') return null;
      throw error;
    }
    return record.id;
  });
}

/** Every automation's record, created with its defaults the first time. */
export async function ensureAutomations(): Promise<AutomationRule[]> {
  const existing = await db.automations.toArray();
  const have = new Set(existing.map((a) => a.key));
  for (const def of AUTOMATIONS) {
    if (have.has(def.key)) continue;
    const rec = buildRecord<AutomationRule>({ key: def.key, enabled: def.defaultEnabled, settings: settingsFor(def.key, null), lastRunAt: null, lastStatus: null, nextRunAt: null, failureCount: 0, lastError: null, leaseUntil: null, notes: '' });
    try {
      await db.automations.add(rec);
    } catch (error) {
      if ((error as { name?: string }).name !== 'ConstraintError') throw error;
    }
  }
  return db.automations.toArray();
}

// ---------------------------------------------------------------- reminders (shared by six automations)

const REMINDER_WINDOW_DAYS = 60;

function reminderEvents(data: FinanceData, settings: AppSettings, today: ISODate): FinancialEvent[] {
  return generateEvents(data, addDays(today, -REMINDER_WINDOW_DAYS), addDays(today, REMINDER_WINDOW_DAYS), today, { offsets: settings.calendar.reminders.offsets });
}

/**
 * Plans the reminders for this automation's kinds of events, cancels planned ones that no longer
 * apply, and turns the ones whose time has come into inbox messages (one per item).
 */
async function runReminders(ctx: RunContext): Promise<RunOutcome> {
  const { def, data, settings, today, now } = ctx;
  if (!settings.reminders.enabled) return { summary: 'Reminders are turned off in Settings, so none were planned.', created: [], changed: [], notifications: [], stillOpen: undefined };
  const events = reminderEvents(data, settings, today);
  const types = new Set(def.reminderTypes);
  const kinds = new Set(def.reminderTypes.map((t) => KIND_FOR_TYPE[t]));
  const mine = events.filter((e) => types.has(e.type as never));
  const routineTimes = new Map(data.financialRoutines.filter((r) => r.preferredTime).map((r) => [r.id, r.preferredTime!]));
  const routinesOff = new Set(data.financialRoutines.filter((r) => r.remindersOn === false).map((r) => r.id));
  const plans = planReminders({ events: mine, types: def.reminderTypes, prefs: settings.notifications, routineTimes, routinesOff, today });
  const planned = new Map(plans.map((p) => [p.dedupeKey, p]));
  const eventByKey = new Map(events.map((e) => [e.key, e]));
  const money = (c: number | null) => (c == null ? undefined : formatMoney(c, { currency: settings.currency, locale: settings.locale }));
  const created: RecordRef[] = [];
  let cancelled = 0;
  let delivered = 0;
  let replaced = 0;
  const nowIso = now.toISOString();

  await db.transaction('rw', db.scheduledReminders, async () => {
    const existing = (await db.scheduledReminders.toArray()).filter((r) => kinds.has(r.kind));
    const byKey = new Map(existing.map((r) => [r.dedupeKey, r]));
    for (const p of plans) {
      const old = byKey.get(p.dedupeKey);
      if (old) {
        // A snooze or a new preferred time moves a planned reminder; one already shown stays as it was.
        if (old.status === 'pending' && old.fireAt !== p.fireAt) await db.scheduledReminders.update(old.id, { fireAt: p.fireAt, updatedAt: nowIso });
        continue;
      }
      const rec = buildRecord<ScheduledReminder>({
        dedupeKey: p.dedupeKey, kind: p.kind, title: p.title, body: '', href: p.href, eventKey: p.eventKey, eventDate: p.eventDate, offsetDays: p.offsetDays,
        fireAt: p.fireAt, status: 'pending', source: p.source, notificationId: null, reason: null, notes: '',
      }, isDemoRef(data, p.source));
      await db.scheduledReminders.add(rec);
      created.push({ table: 'scheduledReminders', id: rec.id });
    }
    for (const r of existing) {
      if (r.status !== 'pending' || planned.has(r.dedupeKey)) continue;
      const ev = eventByKey.get(r.eventKey);
      await db.scheduledReminders.update(r.id, { status: 'cancelled', reason: ev?.completed ? 'Already done, so the reminder was not needed.' : 'No longer needed: the date, the record or the reminder settings changed.', updatedAt: nowIso });
      cancelled += 1;
    }
  });

  // Deliver the ones whose time has come: one message per item.
  const pending = (await db.scheduledReminders.toArray()).filter((r) => kinds.has(r.kind) && r.status === 'pending');
  const { deliver, replaced: older } = dueToDeliver(pending, nowIso);
  for (const r of older) await db.scheduledReminders.update(r.id, { status: 'replaced', reason: 'A later reminder for the same item was shown instead.', updatedAt: nowIso });
  replaced = older.length;
  for (const r of deliver) {
    const plan = planned.get(r.dedupeKey);
    const ev = eventByKey.get(r.eventKey);
    const eventType = (plan?.eventType ?? ev?.type ?? 'custom') as never;
    const msg = messageFor({ ...r, eventType, amountText: money(plan?.amountCents ?? ev?.expectedCents ?? null) }, today);
    const id = await addNotification({ dedupeKey: r.dedupeKey, kind: r.kind, category: msg.category, title: msg.title, body: msg.body, href: msg.href, eventDate: r.eventDate, source: r.source }, def.key, r.isDemo);
    await db.scheduledReminders.update(r.id, { status: 'delivered', notificationId: id, updatedAt: nowIso });
    if (id) delivered += 1;
  }

  // Messages for items that are now done are marked done too; the rest get their group updated as dates pass.
  const openEvents = new Set(events.filter((e) => !e.completed && (e.date >= today || e.overdue)).map((e) => e.key));
  const stillOpen = new Set<string>();
  for (const n of await db.notifications.where('automationKey').equals(def.key).toArray()) {
    if (n.status !== 'open') continue;
    const key = eventKeyOf(n.dedupeKey);
    // Other messages from the same automation (such as "did your paycheck arrive?") are kept open by its own runner.
    if (!key || !openEvents.has(key)) continue;
    stillOpen.add(n.dedupeKey);
    const ev = eventByKey.get(key);
    if (ev && n.eventDate) {
      const category = categoryFor(ev.type as never, n.eventDate, today);
      if (category !== n.category) await db.notifications.update(n.id, { category, updatedAt: nowIso });
    }
  }

  const parts = [
    created.length ? `planned ${created.length} ${created.length === 1 ? 'reminder' : 'reminders'}` : '',
    delivered ? `${delivered} came due and ${delivered === 1 ? 'is' : 'are'} in the inbox` : '',
    replaced ? `${replaced} older ${replaced === 1 ? 'one was' : 'ones were'} combined` : '',
    cancelled ? `${cancelled} no longer needed` : '',
  ].filter(Boolean);
  return { summary: parts.length ? `${parts.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'Checked: no new reminders.', created, changed: [], notifications: [], stillOpen, delivered };
}

// ---------------------------------------------------------------- the runners

type Runner = (ctx: RunContext) => Promise<RunOutcome>;

const nothing = (summary: string, stillOpen?: Set<string>): RunOutcome => ({ summary, created: [], changed: [], notifications: [], stillOpen });

const RUNNERS: Record<AutomationKey, Runner> = {
  async bill_generation({ today }) {
    const before = new Set((await db.billOccurrences.toArray()).map((o) => o.id));
    const result = await ensureBillOccurrences(today);
    const created = (await db.billOccurrences.toArray()).filter((o) => !before.has(o.id)).map((o) => ({ table: 'billOccurrences' as const, id: o.id }));
    const words = [
      result.added ? `added ${result.added} upcoming due ${result.added === 1 ? 'date' : 'dates'}` : '',
      result.updated ? `updated ${result.updated} to match a changed schedule` : '',
      result.removed ? `removed ${result.removed} that no longer fit the schedule (none had payments)` : '',
    ].filter(Boolean);
    return { summary: words.length ? `${words.join('; ')}. No payments were recorded.`.replace(/^./, (c) => c.toUpperCase()) : 'Due dates were already up to date.', created, changed: [], notifications: [] };
  },

  subscription_renewals: runReminders,
  savings_schedule: runReminders,
  debt_schedule: runReminders,
  payment_reminders: runReminders,

  async paycheck_scheduling(ctx) {
    const base = await runReminders(ctx);
    const { data, today, config, settings } = ctx;
    const askAfter = Number(config.askAfterDays ?? 1);
    const drafts: NotificationDraft[] = [];
    const still = new Set(base.stillOpen ?? []);
    for (const p of paycheckViews(data, addDays(today, -31), today)) {
      if (p.received || p.expectedDate > addDays(today, -askAfter)) continue;
      const key = `payday-confirm|${p.key}`;
      still.add(key);
      drafts.push({
        dedupeKey: key, kind: 'payday', category: 'review', title: `Did your ${p.name} paycheck arrive?`, href: '/paycheck', eventDate: p.expectedDate, source: p.source ? { table: 'incomeSources', id: p.source.id } : null,
        body: `It was expected on ${p.expectedDate} (${formatMoney(p.expectedCents, { currency: settings.currency, locale: settings.locale })}). Log it once it is in your account. Until then it is not counted as money you have.`,
      });
    }
    return { ...base, notifications: drafts, stillOpen: still, summary: drafts.length ? `${base.summary} ${drafts.length} past ${drafts.length === 1 ? 'payday is' : 'paydays are'} waiting for you to confirm.` : base.summary };
  },

  async allocation_suggestions({ data, today, config, settings }) {
    const within = Number(config.withinDays ?? 14);
    const drafts: NotificationDraft[] = [];
    const still = new Set<string>();
    const money = (c: number) => formatMoney(c, { currency: settings.currency, locale: settings.locale });
    for (const p of paycheckViews(data, addDays(today, -within - 31), today)) {
      const arrived = p.receivedDate ?? p.expectedDate;
      if (!p.received || p.finalized || p.unallocatedCents <= 0 || arrived < addDays(today, -within)) continue;
      const s = suggestAllocations(data, p, today, { priorityOrder: settings.paycheck.priorityOrder, splitLookaheadDays: settings.paycheck.splitLookaheadDays, goalTypeOrder: settings.paycheck.goalTypeOrder, savingsMode: settings.savings.fundingMode });
      const key = `alloc|${p.key}|${p.receivedCents ?? p.amountCents}`;
      still.add(key);
      const top = s.lines.filter((l) => l.amountCents > 0).slice(0, 3).map((l) => `${l.label} ${money(l.amountCents)}`).join('; ');
      drafts.push({
        dedupeKey: key, kind: 'allocation', category: 'review', title: `A suggested plan for your ${p.name} paycheck`, href: '/paycheck', eventDate: arrived, source: p.source ? { table: 'incomeSources', id: p.source.id } : null,
        body: `${money(p.unallocatedCents)} has no job yet.${top ? ` Suggested: ${top}${s.lines.length > 3 ? ', and more' : ''}.` : ''} Nothing is set aside until you review and apply it in the Paycheck Planner.`,
      });
    }
    return { summary: drafts.length ? `${drafts.length} ${drafts.length === 1 ? 'paycheck has' : 'paychecks have'} a suggested plan to review. Nothing was applied.` : 'No paychecks waiting for a plan.', created: [], changed: [], notifications: drafts, stillOpen: still };
  },

  async review_routines(ctx) {
    const base = await runReminders(ctx);
    const { data, today, config } = ctx;
    const still = new Set(base.stillOpen ?? []);
    const drafts: NotificationDraft[] = [];
    if (config.monthlyReview) {
      const last = addMonthsToKey(monthKeyOf(today), -1);
      const review = data.monthlyReviews.find((r) => !r.archived && r.month === last);
      if (!review?.completedAt) {
        const key = `review|${last}`;
        still.add(key);
        drafts.push({ dedupeKey: key, kind: 'routine', category: 'review', title: `The review of ${last} is ready`, body: review ? 'You started it; it is saved where you left off.' : 'Nine short steps, one at a time. You can stop and come back at any point.', href: '/reports?view=review', eventDate: null, source: null });
      }
    }
    return { ...base, notifications: drafts, stillOpen: still };
  },

  async budget_alerts({ data, today, config, settings }) {
    const drafts: NotificationDraft[] = [];
    const still = new Set<string>();
    const money = (c: number) => formatMoney(c, { currency: settings.currency, locale: settings.locale });
    for (const s of budgetStatuses(data, { today, weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps })) {
      if (s.level !== 'over' && !(s.level === 'warn' && config.warnings)) continue;
      const key = `budget|${s.category.id}|${s.period.start}|${s.level}`;
      still.add(key);
      drafts.push({
        dedupeKey: key, kind: 'budget', category: 'review', href: '/spending?view=budgets', eventDate: s.period.end, source: { table: 'categories', id: s.category.id },
        title: s.level === 'over' ? `${s.category.name} is over its budget` : `${s.category.name} has reached ${Math.round(s.usedFraction * 100)}% of its budget`,
        body: `${money(s.actualCents + s.pendingCents)} of ${money(s.budgetedCents)} used, ${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} left in this period. You can move money between budgets if it helps; nothing changes on its own.`,
      });
    }
    return { summary: drafts.length ? `${drafts.length} ${drafts.length === 1 ? 'budget needs' : 'budgets need'} a look.` : 'Every budget is within its plan.', created: [], changed: [], notifications: drafts, stillOpen: still };
  },

  async shortfall_alerts({ data, today, config, settings }) {
    const days = Number(config.lookaheadDays ?? 14);
    const cushion = Math.round(Number(config.cushionDollars ?? 0) * 100);
    const to = addDays(today, days);
    const events = generateEvents(data, addDays(today, -60), to, today);
    const p = projectCashFlow(data, events, today, to, { includeSavings: settings.calendar.forecastSavings, includeCustom: settings.calendar.forecastCustom });
    if (!p.ready) return nothing('No everyday account has a balance yet, so nothing could be projected.', new Set());
    const money = (c: number) => formatMoney(c, { currency: settings.currency, locale: settings.locale });
    const low = p.days.find((d) => d.balanceCents < cushion);
    const first = p.firstShortfall && (!low || p.firstShortfall.date <= low.date) ? { date: p.firstShortfall.date, balanceCents: p.firstShortfall.balanceCents, accountId: p.firstShortfall.accountId } : low ? { date: low.date, balanceCents: low.balanceCents, accountId: null } : null;
    if (!first) return nothing(`Projected ${days} days ahead: no shortfall.`, new Set());
    const account = first.accountId ? data.accounts.find((a) => a.id === first.accountId)?.name : null;
    const key = `shortfall|${first.date}|${first.accountId ?? 'total'}|${cushion}`;
    return {
      summary: `Possible shortfall on ${first.date}${account ? ` in ${account}` : ''}.`, created: [], changed: [], stillOpen: new Set([key]),
      notifications: [{
        dedupeKey: key, kind: 'shortfall', category: 'review', href: '/calendar?view=upcoming', eventDate: first.date, source: first.accountId ? { table: 'accounts', id: first.accountId } : null,
        title: `Money could run short around ${first.date}`,
        body: `Projected ${account ? `${account} balance` : 'total in everyday accounts'}: ${money(first.balanceCents)}${cushion ? ` (your cushion is ${money(cushion)})` : ''}. This is a projection from scheduled bills and expected paychecks, not a certainty.${p.incomplete ? ' Some balances are missing, so it may be off.' : ''}`,
      }],
    };
  },

  async reconciliation({ data, today, config }) {
    const staleDays = Number(config.staleDays ?? 14);
    const drafts: NotificationDraft[] = [];
    const still = new Set<string>();
    for (const a of data.accounts) {
      if (a.archived || a.draft || !hasKnownBalance(a) || !isSpendable(a)) continue;
      const age = balanceAgeDays(a, today);
      if (age < staleDays) continue;
      const key = `reconcile|${a.id}|${a.balanceAsOf ?? a.openingDate}`;
      still.add(key);
      drafts.push({ dedupeKey: key, kind: 'reconcile', category: 'action', href: '/accounts', eventDate: null, source: { table: 'accounts', id: a.id }, title: `Check the ${a.name} balance`, body: `It was last confirmed ${age} days ago. Compare it with your bank and update it; Steady never changes a balance on its own.` });
    }
    return { summary: drafts.length ? `${drafts.length} ${drafts.length === 1 ? 'balance is' : 'balances are'} ready for a check.` : 'Every everyday balance is recent.', created: [], changed: [], notifications: drafts, stillOpen: still };
  },

  async categorization({ data, today, config }) {
    const changed: AutomationRun['changed'] = [];
    let filled = 0;
    if (config.applyRules) {
      const matches = ruleMatchesNow(data);
      if (matches.length) {
        await db.transaction('rw', db.transactions, db.categoryRules, async () => {
          const counts = new Map<string, number>();
          for (const m of matches) {
            const current = await db.transactions.get(m.transaction.id);
            if (!current || current.archived || current.categoryId) continue;
            changed.push({ table: 'transactions', before: { ...current } });
            const stillNeedsReview = current.needsReview && !current.importBatchId ? current.needsReview : false;
            await db.transactions.put({ ...current, categoryId: m.categoryId, subcategoryId: m.subcategoryId, needsReview: stillNeedsReview, updatedAt: new Date().toISOString() } as Transaction);
            counts.set(m.ruleId, (counts.get(m.ruleId) ?? 0) + 1);
            filled += 1;
          }
          for (const [ruleId, n] of counts) {
            const rule = await db.categoryRules.get(ruleId);
            if (rule) await db.categoryRules.update(ruleId, { appliedCount: (rule.appliedCount ?? 0) + n });
          }
        });
      }
    }
    const fresh = filled ? await loadFinanceData() : data;
    const inbox = uncertainEntries(fresh);
    const dupes = duplicatePairs(fresh.transactions, today, 45, fresh.insightStates);
    const drafts: NotificationDraft[] = [];
    const still = new Set<string>();
    if (inbox.length) {
      const key = `categorize|${weekStart(today, 0)}`;
      still.add(key);
      drafts.push({ dedupeKey: key, kind: 'categorize', category: 'review', href: '/automation?view=transactions', eventDate: null, source: null, title: `${inbox.length} ${inbox.length === 1 ? 'transaction needs' : 'transactions need'} a decision`, body: 'They are waiting in the transaction inbox, with a suggestion where Steady has one. Nothing is changed until you choose.' });
    }
    for (const d of dupes) {
      const key = `dup|${d.key}`;
      still.add(key);
      drafts.push({ dedupeKey: key, kind: 'categorize', category: 'review', href: '/automation?view=transactions', eventDate: d.second.date, source: { table: 'transactions', id: d.second.id }, title: `Possible duplicate: ${d.first.description}`, body: `${d.reason} They may both be right. Nothing is merged unless you choose to.` });
    }
    const parts = [filled ? `filled in ${filled} ${filled === 1 ? 'category' : 'categories'} with your approved rules (can be undone)` : '', inbox.length ? `${inbox.length} in the transaction inbox` : '', dupes.length ? `${dupes.length} possible ${dupes.length === 1 ? 'duplicate' : 'duplicates'}` : ''].filter(Boolean);
    return { summary: parts.length ? `${parts.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'No transactions need a decision.', created: [], changed, notifications: drafts, stillOpen: still };
  },
};

// ---------------------------------------------------------------- running

export interface CycleOptions {
  now?: Date;
  trigger?: AutomationTrigger;
  /** Run just this one. */
  only?: AutomationKey;
  /** Run even if it is not due yet (used by "Run now"). */
  force?: boolean;
}

async function acquire(key: AutomationKey, now: Date, force: boolean): Promise<AutomationRule | null> {
  return db.transaction('rw', db.automations, async () => {
    const rec = await db.automations.where('key').equals(key).first();
    if (!rec || rec.archived) return null;
    const nowIso = now.toISOString();
    if (!force && rec.leaseUntil && rec.leaseUntil > nowIso) return null;
    const leaseUntil = new Date(now.getTime() + LEASE_MS).toISOString();
    await db.automations.update(rec.id, { leaseUntil });
    return { ...rec, leaseUntil };
  });
}

async function resolveStale(key: AutomationKey, stillOpen: Set<string>, nowIso: string): Promise<number> {
  let n = 0;
  for (const msg of await db.notifications.where('automationKey').equals(key).toArray()) {
    if (msg.status !== 'open' || stillOpen.has(msg.dedupeKey)) continue;
    await db.notifications.update(msg.id, { status: 'completed', resolvedAt: nowIso, updatedAt: nowIso });
    n += 1;
  }
  return n;
}

/** Runs one automation now (if allowed) and records what happened. */
async function runOne(def: AutomationDef, now: Date, trigger: AutomationTrigger, force: boolean): Promise<AutomationRun | null> {
  const rec = await acquire(def.key, now, force);
  if (!rec) return null;
  const startedAt = now.toISOString();
  const today = localDate(now);
  let outcome: RunOutcome | null = null;
  let error: string | null = null;
  let added = 0;
  let resolved = 0;
  let data: FinanceData | null = null;
  try {
    const settings = await getSettings();
    data = await loadFinanceData();
    outcome = await RUNNERS[def.key]({ def, config: settingsFor(def.key, rec.settings), settings, data, now, today });
    for (const draft of outcome.notifications) if (await addNotification(draft, def.key, isDemoRef(data, draft.source))) added += 1;
    if (outcome.stillOpen) resolved = await resolveStale(def.key, outcome.stillOpen, startedAt);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    console.warn(`Automation ${def.key} failed:`, e);
  }
  const finishedAt = new Date().toISOString();
  const failures = error ? (rec.failureCount ?? 0) + 1 : 0;
  const madeSomething = Boolean(outcome && (outcome.created.length || outcome.changed.length || added || outcome.delivered || resolved));
  const status: AutomationRunStatus = error ? 'failed' : madeSomething ? 'success' : 'nothing';
  const summary = error
    ? `Could not finish: ${error}. It will try again ${failures >= RETRY_LABELS.length ? 'tomorrow' : `in ${RETRY_LABELS[failures - 1]}`}. Nothing was half-changed.`
    : `${outcome!.summary}${added ? ` ${added} new ${added === 1 ? 'message' : 'messages'} in the inbox.` : ''}${resolved ? ` ${resolved} ${resolved === 1 ? 'message was' : 'messages were'} marked done because the record shows it was dealt with.` : ''}`;
  const run = buildRecord<AutomationRun>({
    automationKey: def.key, trigger, startedAt, finishedAt, status, summary, created: outcome?.created ?? [], changed: outcome?.changed ?? [],
    notifications: added + (outcome?.delivered ?? 0), error, attempt: failures || 1, timeZone: deviceTimeZone(), notes: '',
  });
  const next = new Date(now.getTime() + (error ? retryDelayMinutes(failures) : def.intervalMinutes) * 60_000).toISOString();
  await db.transaction('rw', db.automations, db.automationRuns, async () => {
    await db.automationRuns.add(run);
    await db.automations.update(rec.id, { lastRunAt: startedAt, lastStatus: status, nextRunAt: next, failureCount: failures, lastError: error, leaseUntil: null, updatedAt: finishedAt });
  });
  if (error && failures >= FAILURE_NOTICE_AFTER) {
    await addNotification({
      dedupeKey: `system|failed|${def.key}|${today}`, kind: 'system', category: 'review', href: `/automation?view=history`, eventDate: null, source: null,
      title: `${def.label} has not worked ${failures} times in a row`,
      body: `The last error was: ${error}. It keeps trying (now once a day). Your records are unchanged. You can turn it off or run it again from the Automation page.`,
    }, null, 0);
  }
  return run;
}

const RETRY_LABELS = ['5 minutes', '15 minutes', '1 hour', '4 hours'];

/**
 * One cycle: every turned-on automation that is due runs once, in a fixed order (due dates first,
 * so reminders see them). Called when Steady opens and every few minutes while it is open.
 */
export async function runAutomations(options: CycleOptions = {}): Promise<AutomationRun[]> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const records = await ensureAutomations();
  const byKey = new Map(records.map((r) => [r.key, r]));
  const settings = await getSettings();
  const runs: AutomationRun[] = [];

  // A change of time zone is noted once; reminder times follow the device's current zone.
  const zone = deviceTimeZone();
  if (settings.automationTimeZone && settings.automationTimeZone !== zone) {
    await addNotification({ dedupeKey: `system|zone|${settings.automationTimeZone}>${zone}|${localDate(now)}`, kind: 'system', category: 'info', href: null, eventDate: null, source: null, title: 'Your time zone changed', body: `Reminder times now follow ${zone} (before: ${settings.automationTimeZone}). Due dates do not move.` }, null, 0);
  }
  if (settings.automationTimeZone !== zone) await updateSettings({ automationTimeZone: zone });

  let caughtUp = 0;
  let longestGap = 0;
  for (const def of AUTOMATIONS) {
    if (options.only && def.key !== options.only) continue;
    const rec = byKey.get(def.key);
    if (!rec || !rec.enabled) continue;
    const due = options.force || !rec.nextRunAt || rec.nextRunAt <= nowIso;
    if (!due) continue;
    let trigger: AutomationTrigger = options.trigger ?? 'schedule';
    if (rec.lastRunAt && trigger !== 'manual') {
      const gap = (now.getTime() - new Date(rec.lastRunAt).getTime()) / 86_400_000;
      if (gap >= 1 + def.intervalMinutes / 1440) {
        trigger = 'catch_up';
        caughtUp += 1;
        longestGap = Math.max(longestGap, Math.floor(gap));
      }
    }
    const run = await runOne(def, now, trigger, Boolean(options.force));
    if (run) runs.push(run);
  }
  if (caughtUp && longestGap >= 2) {
    await addNotification({
      dedupeKey: `system|catchup|${localDate(now)}`, kind: 'system', category: 'info', href: '/automation?view=history', eventDate: null, source: null,
      title: 'Caught up after a break',
      body: `Steady was closed for about ${longestGap} days. Automations ran once to catch up, and reminders that came due meanwhile were combined into one per item. Nothing was paid or changed on your behalf.`,
    }, null, 0);
  }
  if (!options.only && settings.consistency.enabled && settings.consistency.progressNotes) await progressNotes(now, settings);
  await pruneHistory(now);
  return runs;
}

const ROUND_NUMBERS = [10, 25, 50, 100, 250, 500, 1000];

/** Optional: one quiet note when a total passes a round number. Each number is noted once, ever. */
async function progressNotes(now: Date, settings: AppSettings): Promise<void> {
  try {
    const view = consistencyView(await loadFinanceData(), localDate(now), settings.weekStartsOn);
    for (const line of view.lines) {
      const reached = ROUND_NUMBERS.filter((n) => line.total >= n).pop();
      if (!reached) continue;
      await addNotification({
        dedupeKey: `progress|${line.key}|${reached}`, kind: 'system', category: 'info', href: '/routines', eventDate: null, source: null,
        title: `${line.label}: ${reached}`, body: `You have reached ${reached}. This count only ever goes up.`,
      }, null, 0);
    }
  } catch (error) {
    console.warn('Progress notes skipped:', error);
  }
}

/** Keeps 90 days of history, and only a week of runs that found nothing to do. */
export async function pruneHistory(now: Date = new Date()): Promise<number> {
  const old = new Date(now.getTime() - HISTORY_DAYS * 86_400_000).toISOString();
  const quiet = new Date(now.getTime() - QUIET_HISTORY_DAYS * 86_400_000).toISOString();
  const ids = (await db.automationRuns.toArray()).filter((r) => r.startedAt < old || (r.status === 'nothing' && r.startedAt < quiet)).map((r) => r.id);
  if (ids.length) await db.automationRuns.bulkDelete(ids);
  const doneOld = (await db.scheduledReminders.toArray()).filter((r) => r.status !== 'pending' && r.updatedAt < old).map((r) => r.id);
  if (doneOld.length) await db.scheduledReminders.bulkDelete(doneOld);
  return ids.length + doneOld.length;
}

/** "Run now" for one automation (it must be turned on). */
export async function runAutomationNow(key: AutomationKey, now: Date = new Date()): Promise<AutomationRun> {
  await ensureAutomations();
  const rec = await db.automations.where('key').equals(key).first();
  if (!rec?.enabled) throw new Error('Turn it on first.');
  const [run] = await runAutomations({ now, only: key, force: true, trigger: 'manual' });
  if (!run) throw new Error('It is already running in another window. Try again in a moment.');
  return run;
}

// ---------------------------------------------------------------- editing

export async function setAutomationEnabled(key: AutomationKey, enabled: boolean): Promise<void> {
  await ensureAutomations();
  const rec = await db.automations.where('key').equals(key).first();
  if (!rec) return;
  await db.automations.update(rec.id, { enabled, nextRunAt: enabled ? null : rec.nextRunAt, updatedAt: new Date().toISOString() });
  if (!enabled) {
    // Planned reminders it owned are cancelled (shown ones stay in the inbox).
    const def = AUTOMATION_BY_KEY.get(key)!;
    const kinds = new Set(def.reminderTypes.map((t) => KIND_FOR_TYPE[t]));
    if (kinds.size) {
      const nowIso = new Date().toISOString();
      for (const r of await db.scheduledReminders.where('status').equals('pending').toArray()) {
        if (kinds.has(r.kind)) await db.scheduledReminders.update(r.id, { status: 'cancelled', reason: 'The automation was turned off.', updatedAt: nowIso });
      }
    }
  }
}

export async function updateAutomationSettings(key: AutomationKey, patch: Record<string, number | boolean>): Promise<Record<string, number | boolean>> {
  await ensureAutomations();
  const rec = await db.automations.where('key').equals(key).first();
  if (!rec) throw new Error('That automation was not found.');
  const next = settingsFor(key, { ...rec.settings, ...patch });
  // Runs again at the next check, with the new settings.
  await db.automations.update(rec.id, { settings: next, nextRunAt: null, updatedAt: new Date().toISOString() });
  return next;
}

/**
 * Undo a run that changed records (filled-in categories). A record changed again since the run is
 * left alone, so later edits are never lost. Returns how many were put back.
 */
export async function undoAutomationRun(runId: string): Promise<{ restored: number; skipped: number }> {
  return db.transaction('rw', [db.automationRuns, db.transactions, db.categoryRules], async () => {
    const run = await db.automationRuns.get(runId);
    if (!run) throw new Error('That run is no longer in the history.');
    if (run.status === 'undone') throw new Error('That run was already undone.');
    if (!run.changed.length) throw new Error('That run did not change any records, so there is nothing to undo.');
    let restored = 0;
    let skipped = 0;
    for (const c of run.changed) {
      const table = db.table(c.table as RecordTableName);
      const current = (await table.get(c.before.id as string)) as { updatedAt: string } | undefined;
      if (!current || current.updatedAt > run.finishedAt) {
        skipped += 1;
        continue;
      }
      await table.put({ ...c.before, updatedAt: new Date().toISOString() });
      restored += 1;
    }
    await db.automationRuns.update(runId, { status: 'undone', summary: `${run.summary} Undone: ${restored} put back${skipped ? `, ${skipped} left as they were because you changed them since` : ''}.` });
    return { restored, skipped };
  });
}

// ---------------------------------------------------------------- device notifications

/**
 * Shows device notifications for new inbox messages, following your choices (what to show, quiet
 * hours, daily limit, summaries). Only works while Steady is open in a browser tab, and only if you
 * allowed notifications. Each message is shown on a device at most once.
 */
export async function deliverDeviceNotifications(now: Date = new Date(), show: (n: DeviceNotice) => void = defaultShow): Promise<DeviceNotice[]> {
  const settings = await getSettings();
  if (!settings.reminders.enabled || !settings.reminders.browserNotifications) return [];
  if (show === defaultShow && (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted')) return [];
  const today = localDate(now);
  const all = await db.notifications.toArray();
  const shownToday = all.filter((n) => n.deliveredAt && localDate(new Date(n.deliveredAt)) === today).length;
  const cal = settings.calendar.reminders;
  const notices = devicePlan({
    notifications: all, level: settings.notifications.level, maxPerDay: cal.maxPerDay, quietStart: cal.quietStart, quietEnd: cal.quietEnd,
    summary: cal.summary, summaryWeekday: cal.summaryWeekday, shownToday, lastSummaryDate: settings.notifications.lastSummaryDate, now, today,
  });
  if (!notices.length) return [];
  // Claim them first, so another tab cannot show the same ones.
  const nowIso = now.toISOString();
  const claimed = await db.transaction('rw', db.notifications, async () => {
    const out: DeviceNotice[] = [];
    for (const notice of notices) {
      const rows = await db.notifications.bulkGet(notice.ids);
      const free = rows.filter((r): r is AppNotification => Boolean(r && !r.deliveredAt));
      if (!free.length) continue;
      for (const r of free) await db.notifications.update(r.id, { deliveredAt: nowIso });
      out.push({ ...notice, ids: free.map((r) => r.id) });
    }
    return out;
  });
  if (claimed.some((n) => n.tag.startsWith('steady-summary-'))) await updateSettings({ notifications: { lastSummaryDate: today } });
  for (const n of claimed) show(n);
  return claimed;
}

function defaultShow(n: DeviceNotice) {
  try {
    new Notification(n.title, { body: n.body, tag: n.tag });
  } catch (error) {
    console.warn('Device notification skipped:', error);
  }
}

/** When the next check is due for an automation, as plain words ("in 40 minutes", "when Steady next opens"). */
export function nextRunText(rec: Pick<AutomationRule, 'enabled' | 'nextRunAt'>, now: Date = new Date()): string {
  if (!rec.enabled) return 'Turned off';
  if (!rec.nextRunAt) return 'At the next check';
  const mins = Math.round((new Date(rec.nextRunAt).getTime() - now.getTime()) / 60_000);
  if (mins <= 0) return 'At the next check';
  if (mins < 60) return `In about ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `In about ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return `On ${localDate(new Date(rec.nextRunAt))}`;
}

export const todayLocal = () => todayISO();
