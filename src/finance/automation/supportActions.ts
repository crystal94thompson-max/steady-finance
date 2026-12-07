import { logActivity } from '../../db/activity';
import { db } from '../../db/database';
import { getSettings, updateSettings, type FocusSession } from '../../db/settings';
import type {
  AppNotification, FinancialRoutine, FinancialRoutineKind, InsightState, NotificationCategory, PriorityState, ResetMode, ResetSession, ResetStepId,
  RoutineTemplate, Subscription, Transaction,
} from '../../db/types';
import { isValidISODate, type ISODate } from '../../lib/dates';
import { actionTables, change, insert, type UndoInfo } from '../actions';
import { saveRoutine } from '../calendarActions';
import { ROUTINE_TEMPLATES } from '../calendarRoutines';
import { createSubscription } from '../subscriptionActions';
import type { RecurringCandidate } from './assistant';
import { RESET_STEPS, stepsFor } from './reset';

type Created = UndoInfo['created'];
type Previous = UndoInfo['previous'];

function tx<T>(fn: (created: Created, previous: Previous) => Promise<T>): Promise<T> {
  return db.transaction('rw', actionTables(), async () => fn([], []));
}

// ---------------------------------------------------------------- inbox

/** Done, dismissed or back to open. Dismissed messages are never shown again (the same key is never made twice). */
export async function setNotificationStatus(ids: string[], status: AppNotification['status']): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const nowIso = new Date().toISOString();
    for (const id of ids) {
      const n = await db.notifications.get(id);
      if (!n) continue;
      await change<AppNotification>('notifications', n, { status, resolvedAt: status === 'open' ? null : nowIso, snoozedUntil: status === 'open' ? n.snoozedUntil : null }, previous);
    }
    const word = status === 'dismissed' ? 'Dismissed' : status === 'completed' ? 'Marked done' : 'Back in the inbox';
    return { label: `${word}: ${ids.length} ${ids.length === 1 ? 'message' : 'messages'}`, created, previous };
  });
}

/** Dismiss every open message in a group at once (for example all informational ones). */
export async function dismissCategory(category: NotificationCategory): Promise<UndoInfo> {
  const ids = (await db.notifications.where('category').equals(category).toArray()).filter((n) => n.status === 'open' && !n.archived).map((n) => n.id);
  return setNotificationStatus(ids, 'dismissed');
}

/** Hide a message until a time. It comes back on its own. */
export async function snoozeNotification(id: string, untilIso: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const n = await db.notifications.get(id);
    if (!n) throw new Error('That message is no longer in the inbox.');
    await change<AppNotification>('notifications', n, { snoozedUntil: untilIso, deliveredAt: null }, previous);
    return { label: 'Snoozed', created, previous };
  });
}

/** A reminder you add yourself: it shows on its day like any other. */
export async function addCustomReminder(input: { title: string; dueDate: ISODate; frequency?: 'once' | 'weekly' | 'monthly' | 'yearly'; notes?: string }): Promise<UndoInfo> {
  if (!input.title.trim()) throw new Error('Write what the reminder is for.');
  if (!isValidISODate(input.dueDate)) throw new Error('Choose a date.');
  return tx(async (created, previous) => {
    const r = await insert('reminders', { title: input.title.trim(), dueDate: input.dueDate, frequency: input.frequency ?? 'once', isRequired: true, done: false, linkedTable: null, linkedId: null, notes: input.notes ?? '' }, created);
    await logActivity({ action: 'create', table: 'reminders', recordId: (r as { id: string }).id, label: `Added a reminder: ${input.title.trim()}` });
    return { label: `Removed the reminder “${input.title.trim()}”`, created, previous };
  });
}

// ---------------------------------------------------------------- priorities

async function priorityState(key: string, title: string, rule: string, today: ISODate, patch: Partial<PriorityState>, created: Created, previous: Previous) {
  const existing = await db.priorityStates.where('priorityKey').equals(key).first();
  if (existing) return change<PriorityState>('priorityStates', existing, { ...patch, lastSeen: today, archived: 0 }, previous);
  return insert<PriorityState>('priorityStates', { priorityKey: key, title, rule, status: 'active', snoozedUntil: null, rank: null, lastSeen: today, ...patch }, created);
}

export async function dismissPriority(p: { id: string; title: string; rule: string }, today: ISODate): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await priorityState(p.id, p.title, p.rule, today, { status: 'dismissed' }, created, previous);
    return { label: `Dismissed: ${p.title}`, created, previous };
  });
}

export async function snoozePriority(p: { id: string; title: string; rule: string }, until: ISODate, today: ISODate): Promise<UndoInfo> {
  if (!isValidISODate(until) || until <= today) throw new Error('Choose a date after today.');
  return tx(async (created, previous) => {
    await priorityState(p.id, p.title, p.rule, today, { status: 'snoozed', snoozedUntil: until }, created, previous);
    return { label: `Snoozed until ${until}: ${p.title}`, created, previous };
  });
}

/** Your own order for the priorities shown (lower first). */
export async function setPriorityRanks(items: Array<{ id: string; title: string; rule: string; rank: number }>, today: ISODate): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    for (const i of items) await priorityState(i.id, i.title, i.rule, today, { rank: i.rank }, created, previous);
    return { label: 'Order changed', created, previous };
  });
}

/** Back to the suggested order, and dismissed or snoozed priorities show again. */
export async function resetPriorities(): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    for (const s of await db.priorityStates.toArray()) {
      if (s.archived) continue;
      await change<PriorityState>('priorityStates', s, { status: 'active', snoozedUntil: null, rank: null }, previous);
    }
    return { label: 'Priorities back to the suggested order', created, previous };
  });
}

// ---------------------------------------------------------------- routine templates

export interface TemplateInput {
  name: string;
  kind: FinancialRoutineKind;
  steps: string[];
  preferredTime?: string;
  durationMinutes?: number | null;
  reminderOffsets?: number[] | null;
}

export async function saveRoutineTemplate(input: TemplateInput, existingId: string | null = null): Promise<RoutineTemplate> {
  const name = input.name.trim();
  if (!name) throw new Error('Give the template a name.');
  const steps = input.steps.map((s) => s.trim()).filter(Boolean);
  if (!steps.length) throw new Error('Add at least one step.');
  return tx(async (created, previous) => {
    const all = await db.routineTemplates.toArray();
    const same = all.find((t) => !t.archived && t.id !== existingId && t.name.toLowerCase() === name.toLowerCase());
    if (same) throw new Error(`A template is already called “${same.name}”.`);
    const values = { name, kind: input.kind, steps, preferredTime: input.preferredTime ?? '', durationMinutes: input.durationMinutes ?? null, reminderOffsets: input.reminderOffsets ?? null };
    const old = existingId ? all.find((t) => t.id === existingId) : undefined;
    return old ? change<RoutineTemplate>('routineTemplates', old, values, previous) : insert<RoutineTemplate>('routineTemplates', values, created);
  });
}

/** Saves an existing routine's steps and timing as a template. */
export async function templateFromRoutine(routine: FinancialRoutine, name?: string): Promise<RoutineTemplate> {
  return saveRoutineTemplate({ name: name ?? `${routine.name} (template)`, kind: routine.kind, steps: routine.steps.map((s) => s.label), preferredTime: routine.preferredTime ?? '', durationMinutes: routine.durationMinutes ?? null, reminderOffsets: routine.reminderOffsets ?? null });
}

export async function deleteRoutineTemplate(id: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const t = await db.routineTemplates.get(id);
    if (!t) throw new Error('That template no longer exists.');
    await change<RoutineTemplate>('routineTemplates', t, { archived: 1, archivedAt: new Date().toISOString() }, previous);
    return { label: `Removed the template ${t.name}`, created, previous };
  });
}

/** Makes a routine from a template (yours or a built-in one). The routine can be changed afterwards. */
export async function routineFromTemplate(source: { template?: RoutineTemplate; builtIn?: Exclude<FinancialRoutineKind, 'custom'> }, startDate: ISODate, options: { weekday?: number; monthDay?: number; incomeSourceId?: string | null } = {}) {
  const t = source.template;
  const kind = t?.kind ?? source.builtIn!;
  const built = source.builtIn ? ROUTINE_TEMPLATES[source.builtIn] : null;
  return saveRoutine({
    name: t?.name ?? built!.name, kind, steps: t?.steps ?? built!.steps, startDate, weekday: options.weekday ?? 1, monthDay: options.monthDay ?? (kind === 'monthly' ? 1 : undefined),
    incomeSourceId: options.incomeSourceId ?? null, frequency: kind === 'custom' ? 'monthly' : null, preferredTime: t?.preferredTime || null, durationMinutes: t?.durationMinutes ?? null,
    reminderOffsets: t?.reminderOffsets ?? null, templateId: t?.id ?? null,
  });
}

// ---------------------------------------------------------------- focus sessions

export async function startFocus(session: Omit<FocusSession, 'startedAt' | 'updatedAt' | 'done' | 'skipped' | 'later'>): Promise<FocusSession> {
  const now = new Date().toISOString();
  const next: FocusSession = { ...session, done: [], skipped: [], later: [], startedAt: now, updatedAt: now };
  await updateSettings({ focus: { session: next } });
  return next;
}

/** Records what you did with the current task. Progress is saved straight away, so leaving never loses it. */
export async function focusStep(key: string, outcome: 'done' | 'skipped' | 'later'): Promise<FocusSession | null> {
  const settings = await getSettings();
  const s = settings.focus.session;
  if (!s) return null;
  const strip = (list: string[]) => list.filter((k) => k !== key);
  const next: FocusSession = {
    ...s, done: outcome === 'done' ? [...strip(s.done), key] : strip(s.done), skipped: outcome === 'skipped' ? [...strip(s.skipped), key] : strip(s.skipped),
    later: outcome === 'later' ? [...strip(s.later), key] : strip(s.later), keys: s.keys.includes(key) ? s.keys : [...s.keys, key], updatedAt: new Date().toISOString(),
  };
  await updateSettings({ focus: { session: next } });
  return next;
}

export async function endFocus(): Promise<void> {
  await updateSettings({ focus: { session: null } });
}

// ---------------------------------------------------------------- financial reset

export async function startReset(mode: ResetMode, gapDays: number): Promise<ResetSession> {
  return tx(async (created) => {
    // Only one reset at a time: an unfinished one is kept and resumed instead.
    const open = (await db.resetSessions.toArray()).find((r) => !r.archived && !r.completedAt);
    if (open) return open;
    return insert<ResetSession>('resetSessions', { mode, step: 0, done: [], skipped: [], gapDays, startedAt: new Date().toISOString(), completedAt: null, stepNotes: {}, nextPriority: '' }, created);
  });
}

export async function saveReset(id: string, patch: Partial<Pick<ResetSession, 'step' | 'done' | 'skipped' | 'stepNotes' | 'nextPriority' | 'mode'>>): Promise<ResetSession> {
  return tx(async (_created, previous) => {
    const r = await db.resetSessions.get(id);
    if (!r) throw new Error('That reset is no longer saved.');
    if (r.completedAt) throw new Error('That reset is finished and kept as it was.');
    const mode = patch.mode ?? r.mode;
    const steps = stepsFor(mode);
    const step = Math.max(0, Math.min(steps.length - 1, patch.step ?? r.step));
    return change<ResetSession>('resetSessions', r, { ...patch, step }, previous);
  });
}

export async function markResetStep(id: string, stepId: ResetStepId, outcome: 'done' | 'skipped'): Promise<ResetSession> {
  const r = await db.resetSessions.get(id);
  if (!r) throw new Error('That reset is no longer saved.');
  const steps = stepsFor(r.mode);
  const done = outcome === 'done' ? [...new Set([...r.done, stepId])] : r.done.filter((d) => d !== stepId);
  const skipped = outcome === 'skipped' ? [...new Set([...r.skipped, stepId])] : r.skipped.filter((d) => d !== stepId);
  const index = steps.indexOf(stepId);
  return saveReset(id, { done, skipped, step: Math.min(steps.length - 1, index + 1) });
}

export async function completeReset(id: string, nextPriority: string): Promise<ResetSession> {
  return tx(async (_created, previous) => {
    const r = await db.resetSessions.get(id);
    if (!r) throw new Error('That reset is no longer saved.');
    const done = [...new Set([...r.done, 'next' as ResetStepId])];
    const saved = await change<ResetSession>('resetSessions', r, { completedAt: new Date().toISOString(), nextPriority: nextPriority.trim(), done }, previous);
    await logActivity({ action: 'update', table: 'resetSessions', recordId: r.id, label: `Finished a ${r.mode === 'quick' ? 'quick' : 'full'} financial reset` });
    return saved;
  });
}

export { RESET_STEPS };

// ---------------------------------------------------------------- transactions

/**
 * Keep one of two entries that are the same charge: the other is archived (not deleted), with a
 * note saying why, so it can be brought back. Only after you confirm.
 */
export async function mergeDuplicate(keepId: string, removeId: string, pairKey: string, today: ISODate): Promise<UndoInfo> {
  if (keepId === removeId) throw new Error('Choose two different entries.');
  return tx(async (created, previous) => {
    const keep = await db.transactions.get(keepId);
    const remove = await db.transactions.get(removeId);
    if (!keep || !remove || keep.archived || remove.archived) throw new Error('One of these entries has changed. Look again before merging.');
    if (remove.linkedTable) throw new Error('That entry is linked to a payment record. Undo the payment on its own page first.');
    await change<Transaction>('transactions', remove, { archived: 1, archivedAt: new Date().toISOString(), notes: `${remove.notes ? `${remove.notes}\n` : ''}Archived as a duplicate of the ${keep.date} entry (${keep.description}).` }, previous);
    await setStateTx(pairKey, 'possible_duplicate', `Duplicate: ${keep.description}`, 'confirmed', today, created, previous);
    await logActivity({ action: 'archive', table: 'transactions', recordId: remove.id, label: `Archived a duplicate of “${keep.description}”` });
    return { label: `Brought back the second “${remove.description}” entry`, created, previous };
  });
}

/** Both entries are right: stop suggesting them as a duplicate. */
export async function keepBoth(pairKey: string, title: string, today: ISODate): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await setStateTx(pairKey, 'possible_duplicate', title, 'dismissed', today, created, previous);
    return { label: 'Shown as a possible duplicate again', created, previous };
  });
}

async function setStateTx(key: string, kind: string, title: string, status: InsightState['status'], today: ISODate, created: Created, previous: Previous) {
  const existing = await db.insightStates.where('insightKey').equals(key).first();
  if (existing) return change<InsightState>('insightStates', existing, { status, lastSeen: today, archived: 0 }, previous);
  return insert<InsightState>('insightStates', { insightKey: key, kind, title, confidence: 'possible', status, firstSeen: today, lastSeen: today }, created);
}

/** Not a regular charge: stop suggesting it. */
export async function dismissRecurring(key: string, merchant: string, today: ISODate): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    await setStateTx(key, 'recurring_charge', merchant, 'dismissed', today, created, previous);
    return { label: `Suggesting ${merchant} again`, created, previous };
  });
}

/** Track a regular charge as a subscription (after you check the details). Past charges are linked to it. */
export async function trackAsSubscription(c: RecurringCandidate, input: { name: string; amountCents: number; nextRenewalDate: ISODate }, today: ISODate): Promise<Subscription> {
  const sub = await createSubscription({
    name: input.name.trim() || c.merchant, amountCents: input.amountCents, frequency: c.every === 'weekly' ? 'weekly' : c.every === 'yearly' ? 'yearly' : 'monthly',
    nextRenewalDate: input.nextRenewalDate, startDate: c.lastDate, accountId: c.accountId, categoryId: c.categoryId, status: 'active', autoRenew: true,
  }, today);
  await db.transaction('rw', db.transactions, db.insightStates, async () => {
    for (const id of c.transactionIds) {
      const t = await db.transactions.get(id);
      if (t && !t.linkedTable) await db.transactions.put({ ...t, linkedTable: 'subscriptions', linkedId: sub.id, updatedAt: new Date().toISOString() });
    }
  });
  await logActivity({ action: 'create', table: 'subscriptions', recordId: sub.id, label: `Started tracking ${sub.name} as a subscription` });
  return sub;
}
