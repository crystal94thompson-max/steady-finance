import { logActivity } from '../db/activity';
import { applyGoalEntry } from './savingsActions';
import { db } from '../db/database';
import type { AllocationAdjustment, AllocationGroup, AllocationTargetType, AllocationTemplate, Envelope, EnvelopePurpose, IncomeSource, Paycheck, PaycheckAllocation, TemplateLine, Transaction } from '../db/types';
import { createId } from '../lib/ids';
import { addDays, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { nextOccurrence } from '../lib/recurrence';
import { actionTables, change, DuplicateError, ensureAmount, insert, linkedTransaction, type UndoInfo } from './actions';
import { envelopeStatuses, type SuggestionLine } from './allocations';
import { loadFinanceData } from './data';
import { findPaycheck, incomeSchedule, paycheckTransaction } from './income';

/**
 * Paycheck Planner actions. Allocations and envelopes are reservations only: nothing here
 * moves money between accounts. The only money entries created are the ones you confirm
 * (logging the paycheck that arrived, or recording a savings contribution).
 */

async function tx<T>(fn: (created: UndoInfo['created'], previous: UndoInfo['previous']) => Promise<T>): Promise<T> {
  return db.transaction('rw', actionTables(), async () => fn([], []));
}

/** The stored record for a paycheck key, created from the schedule if needed. */
async function ensurePaycheck(key: string, created: UndoInfo['created']): Promise<Paycheck> {
  const existing = await db.paychecks.get(key);
  if (existing && !existing.archived) return existing;
  const i = key.lastIndexOf(':');
  if (i < 0) throw new Error('That paycheck could not be found.');
  const sourceId = key.slice(0, i);
  const date = key.slice(i + 1);
  const source = await db.incomeSources.get(sourceId);
  if (!source) throw new Error('That income could not be found.');
  const stored = (await db.paychecks.where('incomeSourceId').equals(sourceId).toArray()).find((p) => !p.archived && p.expectedDate === date);
  if (stored) return stored;
  return insert<Paycheck>('paychecks', {
    incomeSourceId: source.id, expectedDate: date, expectedCents: null, accountId: source.accountId ?? null, transactionId: null,
    finalizedAt: null, reconciledAt: null, routine: null, skipped: false, isDemo: source.isDemo, notes: '',
  }, created);
}

/** Make sure a paycheck is stored (so it can hold notes, a routine or allocations). Returns its id. */
export async function storePaycheck(key: string): Promise<string> {
  return tx(async (created) => (await ensurePaycheck(key, created)).id);
}

/** An expected paycheck you add yourself: irregular income, a bonus, or a one-off. */
export async function addExpectedPaycheck(input: { incomeSourceId: string | null; name?: string; expectedDate: ISODate; expectedCents: Cents | null; accountId?: string | null; notes?: string }): Promise<{ paycheck: Paycheck; undo: UndoInfo }> {
  if (!input.expectedDate) throw new Error('Choose the date you expect it.');
  if (!input.incomeSourceId && !input.name?.trim()) throw new Error('Choose the income, or give it a name.');
  if (input.expectedCents != null && (!Number.isInteger(input.expectedCents) || input.expectedCents < 0)) throw new Error('Enter the expected amount, or leave it blank.');
  return tx(async (created) => {
    if (input.incomeSourceId) {
      const same = (await db.paychecks.where('incomeSourceId').equals(input.incomeSourceId).toArray()).find((p) => !p.archived && p.expectedDate === input.expectedDate);
      if (same) throw new DuplicateError('A paycheck from this income on that date is already in your plan.');
    }
    const source = input.incomeSourceId ? await db.incomeSources.get(input.incomeSourceId) : undefined;
    const paycheck = await insert<Paycheck>('paychecks', {
      incomeSourceId: input.incomeSourceId, name: input.name?.trim() ?? '', expectedDate: input.expectedDate, expectedCents: input.expectedCents,
      accountId: input.accountId ?? source?.accountId ?? null, transactionId: null, finalizedAt: null, reconciledAt: null, routine: null, skipped: false, notes: input.notes ?? '',
    }, created);
    await logActivity({ action: 'create', table: 'paychecks', recordId: paycheck.id, label: `Expected paycheck added: ${source?.name ?? input.name}` });
    return { paycheck, undo: { label: 'Removed the expected paycheck', created, previous: [] } };
  });
}

/**
 * The paycheck arrived: log it as income (or link the entry already logged). This is the only
 * point where it becomes money you have.
 */
export async function receivePaycheck(input: { key: string; date: ISODate; amountCents: Cents; accountId?: string | null }): Promise<{ paycheckId: string; undo: UndoInfo; linkedExisting: boolean }> {
  ensureAmount(input.amountCents);
  return tx(async (created, previous) => {
    const paycheck = await ensurePaycheck(input.key, created);
    const source = paycheck.incomeSourceId ? await db.incomeSources.get(paycheck.incomeSourceId) : undefined;
    const transactions = await db.transactions.toArray();
    const existing = paycheckTransaction({ transactions }, paycheck, paycheck.incomeSourceId, paycheck.expectedDate);
    if (existing) {
      // Already logged (for example from the dashboard): link it instead of adding it again.
      await change<Paycheck>('paychecks', paycheck, { transactionId: existing.id, actualDate: existing.date, actualCents: existing.amountCents, accountId: existing.accountId ?? paycheck.accountId ?? null }, previous);
      return { paycheckId: paycheck.id, linkedExisting: true, undo: { label: 'Unlinked the paycheck', created, previous } };
    }
    const description = source?.name ?? paycheck.name ?? 'Income';
    const accountId = input.accountId ?? paycheck.accountId ?? source?.accountId ?? null;
    const entry = source
      ? await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description, amountCents: input.amountCents, kind: 'income', accountId, linkedTable: 'incomeSources', linkedId: source.id, linkedDate: paycheck.expectedDate,
      }), created)
      : await insert<Transaction>('transactions', { status: 'cleared', date: input.date, description, amountCents: input.amountCents, kind: 'income', accountId, transferAccountId: null, categoryId: null }, created);
    await change<Paycheck>('paychecks', paycheck, { transactionId: entry.id, actualDate: input.date, actualCents: input.amountCents, accountId }, previous);
    if (source && paycheck.expectedDate === source.nextPayDate) {
      const schedule = incomeSchedule(source);
      if (schedule) await change<IncomeSource>('incomeSources', source, { nextPayDate: nextOccurrence(source.nextPayDate, schedule, addDays(source.nextPayDate, 1)) ?? source.nextPayDate }, previous);
    }
    await logActivity({ action: 'create', table: 'transactions', recordId: entry.id, label: `Paycheck received: ${description}`, isDemo: source?.isDemo ?? 0 });
    return { paycheckId: paycheck.id, linkedExisting: false, undo: { label: `Removed paycheck: ${description}`, created, previous } };
  });
}

export async function updatePaycheck(key: string, changes: Partial<Pick<Paycheck, 'expectedCents' | 'expectedDate' | 'accountId' | 'notes' | 'skipped' | 'name'>>): Promise<UndoInfo> {
  if (changes.expectedCents != null && (!Number.isInteger(changes.expectedCents) || changes.expectedCents < 0)) throw new Error('Enter the expected amount, or leave it blank.');
  return tx(async (created, previous) => {
    const paycheck = await ensurePaycheck(key, created);
    await change<Paycheck>('paychecks', paycheck, changes, previous);
    return { label: 'Undid the paycheck change', created, previous };
  });
}

export async function saveRoutineProgress(key: string, routine: { step: number; done: string[] }): Promise<string> {
  return tx(async (created) => {
    const paycheck = await ensurePaycheck(key, created);
    await db.paychecks.update(paycheck.id, { routine, updatedAt: new Date().toISOString() });
    return paycheck.id;
  });
}

export async function finalizePaycheck(key: string, finalized = true): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const paycheck = await ensurePaycheck(key, created);
    await change<Paycheck>('paychecks', paycheck, { finalizedAt: finalized ? new Date().toISOString() : null }, previous);
    return { label: finalized ? 'Paycheck reopened' : 'Paycheck marked as finished again', created, previous };
  });
}

/** You checked every reservation against what really happened. */
export async function reconcilePaycheck(key: string, reconciled = true): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const paycheck = await ensurePaycheck(key, created);
    await change<Paycheck>('paychecks', paycheck, { reconciledAt: reconciled ? new Date().toISOString() : null }, previous);
    return { label: 'Undid reconciling the paycheck', created, previous };
  });
}

// ---------------------------------------------------------------- allocations

export interface AllocationInput {
  group: AllocationGroup;
  targetType: AllocationTargetType;
  targetId: string | null;
  dueKey?: string | null;
  dueDate?: ISODate | null;
  label: string;
  amountCents: Cents;
  createEnvelope?: SuggestionLine['createEnvelope'];
}

async function nextEnvelopeOrder(): Promise<number> {
  const all = await db.envelopes.toArray();
  return all.reduce((m, e) => Math.max(m, e.sortOrder ?? 0), -1) + 1;
}

/**
 * Save approved allocations to a paycheck. A purpose already on the paycheck gets the amount
 * added rather than a second line. Envelopes suggested for budget categories are created here.
 */
export async function saveAllocations(key: string, lines: AllocationInput[], source: PaycheckAllocation['source'] = 'suggested'): Promise<{ paycheckId: string; undo: UndoInfo; count: number }> {
  const chosen = lines.filter((l) => l.amountCents > 0);
  for (const l of chosen) if (!Number.isInteger(l.amountCents)) throw new Error('Amounts must be whole cents.');
  if (!chosen.length) throw new Error('Choose at least one amount to set aside.');
  return tx(async (created, previous) => {
    const paycheck = await ensurePaycheck(key, created);
    const existing = (await db.paycheckAllocations.where('paycheckId').equals(paycheck.id).toArray()).filter((a) => !a.archived);
    for (const line of chosen) {
      let targetId = line.targetId;
      if (line.targetType === 'envelope' && !targetId && line.createEnvelope) {
        const same = (await db.envelopes.toArray()).find((e) => !e.archived && e.name.toLowerCase() === line.createEnvelope!.name.toLowerCase());
        targetId = same?.id ?? (await insert<Envelope>('envelopes', {
          name: line.createEnvelope.name, purpose: 'other', essential: line.createEnvelope.essential, targetCents: line.createEnvelope.targetCents, targetPer: 'month',
          categoryIds: line.createEnvelope.categoryIds, accountId: paycheck.accountId ?? null, color: line.createEnvelope.color, sortOrder: await nextEnvelopeOrder(),
          startDate: paycheck.expectedDate, debtId: null, notes: '', isDemo: paycheck.isDemo,
        }, created)).id;
      }
      const match = existing.find((a) => a.targetType === line.targetType && (a.targetId ?? null) === (targetId ?? null) && (a.dueKey ?? null) === (line.dueKey ?? null) && (line.targetType !== 'none' || a.label === line.label));
      if (match) {
        const updated = await change<PaycheckAllocation>('paycheckAllocations', match, { amountCents: match.amountCents + line.amountCents }, previous);
        existing.splice(existing.indexOf(match), 1, updated);
      } else {
        existing.push(await insert<PaycheckAllocation>('paycheckAllocations', {
          paycheckId: paycheck.id, group: line.group, targetType: line.targetType, targetId: targetId ?? null, dueKey: line.dueKey ?? null, dueDate: line.dueDate ?? null,
          label: line.label, amountCents: line.amountCents, source, settledAt: null, notes: '', isDemo: paycheck.isDemo,
        }, created));
      }
    }
    await logActivity({ action: 'create', table: 'paycheckAllocations', recordId: paycheck.id, label: `Set aside ${chosen.length} ${chosen.length === 1 ? 'amount' : 'amounts'} from a paycheck`, isDemo: paycheck.isDemo });
    return { paycheckId: paycheck.id, count: chosen.length, undo: { label: 'Undid the allocation', created, previous } };
  });
}

export async function updateAllocation(id: string, changes: Partial<Pick<PaycheckAllocation, 'amountCents' | 'label' | 'group'>>): Promise<UndoInfo> {
  if (changes.amountCents !== undefined && (!Number.isInteger(changes.amountCents) || changes.amountCents < 0)) throw new Error('Enter an amount of zero or more.');
  return tx(async (created, previous) => {
    const a = await db.paycheckAllocations.get(id);
    if (!a || a.archived) throw new Error('That allocation could not be found.');
    if (changes.amountCents === 0) {
      previous.push({ table: 'paycheckAllocations', record: { ...a } });
      await db.paycheckAllocations.delete(id);
    } else {
      await change<PaycheckAllocation>('paycheckAllocations', a, changes, previous);
    }
    return { label: `Undid the change to ${a.label}`, created, previous };
  });
}

/** Release the reservation. No money moves; it simply becomes unassigned again. */
export async function removeAllocation(id: string): Promise<UndoInfo> {
  return updateAllocation(id, { amountCents: 0 });
}

/**
 * Mark an allocation as done. For savings this records the contribution (a transfer you
 * confirm you made); nothing is moved automatically.
 */
export async function settleAllocation(id: string, options: { date: ISODate; fromAccountId?: string | null; recordContribution?: boolean }): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const a = await db.paycheckAllocations.get(id);
    if (!a || a.archived) throw new Error('That allocation could not be found.');
    if (a.settledAt) throw new DuplicateError(`${a.label} is already marked as done.`);
    if (a.targetType === 'goal' && a.targetId && options.recordContribution !== false) {
      // The contribution you made from this paycheck (a transfer you confirm; nothing is moved for you).
      await applyGoalEntry({
        goalId: a.targetId, kind: 'regular', date: options.date, amountCents: a.amountCents, method: options.fromAccountId ? 'transfer' : 'assigned', accountId: options.fromAccountId ?? null,
        allocationId: a.id, allowDuplicate: true,
      }, created, previous);
    }
    await change<PaycheckAllocation>('paycheckAllocations', a, { settledAt: new Date().toISOString() }, previous);
    await logActivity({ action: 'update', table: 'paycheckAllocations', recordId: a.id, label: `Done: ${a.label}` });
    return { label: `Undid “${a.label}”`, created, previous };
  });
}

/**
 * Fund one bill, subscription or debt payment across several paychecks. Plans on paychecks that
 * have not arrived are replaced; money already reserved from paychecks that arrived is kept.
 */
export async function planObligationFunding(input: {
  dueKey: string; dueDate: ISODate; targetType: 'bill' | 'subscription' | 'debt'; targetId: string; label: string;
  parts: Array<{ paycheckKey: string; amountCents: Cents }>;
}): Promise<UndoInfo> {
  for (const p of input.parts) if (!Number.isInteger(p.amountCents) || p.amountCents < 0) throw new Error('Amounts must be zero or more.');
  if (!input.parts.some((p) => p.amountCents > 0)) throw new Error('Set an amount for at least one paycheck.');
  return tx(async (created, previous) => {
    const transactions = await db.transactions.toArray();
    const all = (await db.paycheckAllocations.where('dueKey').equals(input.dueKey).toArray()).filter((a) => !a.archived);
    for (const a of all) {
      const paycheck = await db.paychecks.get(a.paycheckId);
      const arrived = paycheck && paycheckTransaction({ transactions }, paycheck, paycheck.incomeSourceId, paycheck.expectedDate);
      if (arrived) continue;
      previous.push({ table: 'paycheckAllocations', record: { ...a } });
      await db.paycheckAllocations.delete(a.id);
    }
    for (const part of input.parts.filter((p) => p.amountCents > 0)) {
      const paycheck = await ensurePaycheck(part.paycheckKey, created);
      if (paycheckTransaction({ transactions }, paycheck, paycheck.incomeSourceId, paycheck.expectedDate) && all.some((a) => a.paycheckId === paycheck.id)) {
        throw new Error('A paycheck that has arrived already holds money for this. Change it on that paycheck instead.');
      }
      await insert<PaycheckAllocation>('paycheckAllocations', {
        paycheckId: paycheck.id, group: input.targetType === 'debt' ? 'debts' : 'bills', targetType: input.targetType, targetId: input.targetId, dueKey: input.dueKey, dueDate: input.dueDate,
        label: input.label, amountCents: part.amountCents, source: 'split', settledAt: null, notes: '', isDemo: paycheck.isDemo,
      }, created);
    }
    await logActivity({ action: 'update', table: 'paycheckAllocations', recordId: null, label: `Funding plan for ${input.label}` });
    return { label: `Undid the funding plan for ${input.label}`, created, previous };
  });
}

// ---------------------------------------------------------------- envelopes

export const SUGGESTED_ENVELOPES: Array<{ name: string; purpose: EnvelopePurpose; essential: boolean; category?: string; targetPer: Envelope['targetPer'] }> = [
  { name: 'Groceries', purpose: 'groceries', essential: true, category: 'Groceries', targetPer: 'month' },
  { name: 'Transportation', purpose: 'transportation', essential: true, category: 'Transportation', targetPer: 'month' },
  { name: 'Household', purpose: 'household', essential: true, category: 'Household supplies', targetPer: 'month' },
  { name: 'Personal spending', purpose: 'personal', essential: false, category: 'Personal spending', targetPer: 'paycheck' },
  { name: 'Extra debt repayment', purpose: 'extra_debt', essential: false, targetPer: 'month' },
  { name: 'Financial buffer', purpose: 'buffer', essential: false, targetPer: 'total' },
];

/** Adds the suggested envelopes you do not have yet, with no targets (you choose the amounts). */
export async function addSuggestedEnvelopes(today: ISODate): Promise<number> {
  return db.transaction('rw', [db.envelopes, db.categories, db.activity], async () => {
    const have = new Set((await db.envelopes.toArray()).filter((e) => !e.archived).map((e) => e.name.toLowerCase()));
    const categories = (await db.categories.toArray()).filter((c) => !c.archived);
    let order = await nextEnvelopeOrder();
    let n = 0;
    for (const s of SUGGESTED_ENVELOPES) {
      if (have.has(s.name.toLowerCase())) continue;
      const category = s.category ? categories.find((c) => c.name.toLowerCase() === s.category!.toLowerCase()) : undefined;
      const now = new Date().toISOString();
      await db.envelopes.add({
        id: createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: 0, notes: '',
        name: s.name, purpose: s.purpose, essential: s.essential, targetCents: null, targetPer: s.targetPer, categoryIds: category ? [category.id] : [], accountId: null, debtId: null, color: category?.color ?? null, sortOrder: order++, startDate: today,
      });
      n += 1;
    }
    if (n) await logActivity({ action: 'create', table: 'envelopes', recordId: null, label: `Added ${n} suggested envelopes` });
    return n;
  });
}

/** Reassign money from one envelope to another. Only virtual: no account balance changes. */
export async function moveEnvelopeMoney(input: { fromEnvelopeId: string; toEnvelopeId: string; amountCents: Cents; reason?: string; date: ISODate; today: ISODate }): Promise<UndoInfo> {
  ensureAmount(input.amountCents);
  if (input.fromEnvelopeId === input.toEnvelopeId) throw new Error('Choose two different envelopes.');
  const data = await loadFinanceData();
  const from = envelopeStatuses(data, input.today).find((s) => s.envelope.id === input.fromEnvelopeId);
  if (!from) throw new Error('Choose the envelope to move money from.');
  if (!data.envelopes.some((e) => e.id === input.toEnvelopeId && !e.archived)) throw new Error('Choose the envelope to move money to.');
  const available = Math.max(0, from.remainingCents);
  if (input.amountCents > available) throw new Error(`${from.envelope.name} has ${(available / 100).toFixed(2)} in it, so up to that much can be moved.`);
  return tx(async (created) => {
    await insert<AllocationAdjustment>('allocationAdjustments', { date: input.date, fromEnvelopeId: input.fromEnvelopeId, toEnvelopeId: input.toEnvelopeId, amountCents: input.amountCents, reason: input.reason?.trim() ?? '' }, created);
    await logActivity({ action: 'create', table: 'allocationAdjustments', recordId: null, label: `Moved money from ${from.envelope.name}` });
    return { label: 'Undid the envelope move', created, previous: [] };
  });
}

// ---------------------------------------------------------------- templates

/** Lines for a template built from a paycheck you already assigned. Bills and debts follow what is due. */
export function templateLinesFrom(allocations: PaycheckAllocation[]): TemplateLine[] {
  const lines: TemplateLine[] = [];
  const seen = new Set<string>();
  for (const a of allocations.filter((x) => !x.archived)) {
    const obligation = a.targetType === 'bill' || a.targetType === 'subscription' || a.targetType === 'debt';
    const key = `${a.targetType}:${a.targetId ?? a.label}`;
    if (seen.has(key)) {
      if (!obligation) lines.find((l) => `${l.targetType}:${l.targetId ?? l.label}` === key)!.amountCents! += a.amountCents;
      continue;
    }
    seen.add(key);
    lines.push({
      id: createId(), group: a.group, targetType: a.targetType, targetId: a.targetId, label: a.label,
      mode: obligation ? 'need' : 'fixed', amountCents: obligation ? null : a.amountCents, percentBps: null,
    });
  }
  return lines;
}

export function validateTemplate(t: Pick<AllocationTemplate, 'name' | 'lines'>): string | null {
  if (!t.name.trim()) return 'Give the template a name.';
  if (!t.lines.length) return 'Add at least one line.';
  for (const l of t.lines) {
    if (!l.label.trim()) return 'Every line needs a name.';
    if (l.mode === 'fixed' && (!Number.isInteger(l.amountCents) || (l.amountCents ?? 0) <= 0)) return `Enter an amount for ${l.label}.`;
    if (l.mode === 'percent' && (!l.percentBps || l.percentBps <= 0 || l.percentBps > 10_000)) return `Enter a percentage between 0 and 100 for ${l.label}.`;
  }
  const percent = t.lines.filter((l) => l.mode === 'percent').reduce((s, l) => s + (l.percentBps ?? 0), 0);
  if (percent > 10_000) return 'The percentages add up to more than 100%.';
  if (t.lines.filter((l) => l.mode === 'rest').length > 1) return 'Only one line can take whatever is left.';
  return null;
}

export async function saveTemplate(input: { id?: string; name: string; incomeSourceId: string | null; lines: TemplateLine[] }): Promise<AllocationTemplate> {
  const problem = validateTemplate(input);
  if (problem) throw new Error(problem);
  return db.transaction('rw', [db.allocationTemplates, db.activity], async () => {
    const now = new Date().toISOString();
    const existing = input.id ? await db.allocationTemplates.get(input.id) : undefined;
    const record: AllocationTemplate = existing
      ? { ...existing, name: input.name.trim(), incomeSourceId: input.incomeSourceId, lines: input.lines, updatedAt: now }
      : { id: createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: 0, notes: '', name: input.name.trim(), incomeSourceId: input.incomeSourceId, lines: input.lines };
    await db.allocationTemplates.put(record);
    await logActivity({ action: existing ? 'update' : 'create', table: 'allocationTemplates', recordId: record.id, label: `${existing ? 'Updated' : 'Saved'} template: ${record.name}` });
    return record;
  });
}

/** Totals for a paycheck's allocations by group (used in summaries and tests). */
export function allocatedByGroup(allocations: PaycheckAllocation[]): Partial<Record<AllocationGroup, Cents>> {
  const out: Partial<Record<AllocationGroup, Cents>> = {};
  for (const a of allocations.filter((x) => !x.archived)) out[a.group] = sumCents([out[a.group] ?? 0, a.amountCents]);
  return out;
}

export { findPaycheck };

// ---------------------------------------------------------------- envelope records

export type EnvelopeInput = Pick<Envelope, 'name' | 'purpose' | 'essential' | 'targetCents' | 'targetPer' | 'categoryIds'> & Partial<Pick<Envelope, 'debtId' | 'accountId' | 'color' | 'startDate' | 'notes'>>;

/** Create or change an envelope. An envelope holds no balance of its own: only reservations. */
export async function saveEnvelope(input: EnvelopeInput & { id?: string }, today: ISODate): Promise<{ envelope: Envelope; undo: UndoInfo }> {
  if (!input.name.trim()) throw new Error('Give the envelope a name.');
  if (input.targetCents != null && (!Number.isInteger(input.targetCents) || input.targetCents < 0)) throw new Error('Enter the target as an amount, or leave it blank.');
  return tx(async (created, previous) => {
    const others = (await db.envelopes.toArray()).filter((e) => !e.archived && e.id !== input.id);
    if (others.some((e) => e.name.trim().toLowerCase() === input.name.trim().toLowerCase())) throw new Error(`There is already an envelope called ${input.name.trim()}.`);
    const taken = input.categoryIds.filter((c) => others.some((e) => e.categoryIds.includes(c)));
    if (taken.length) throw new Error('A category can belong to one envelope only. Untick the ones another envelope already uses.');
    const fields = {
      name: input.name.trim(), purpose: input.purpose, essential: input.essential, targetCents: input.targetCents, targetPer: input.targetPer, categoryIds: input.categoryIds,
      debtId: input.purpose === 'extra_debt' ? input.debtId ?? null : null, accountId: input.accountId ?? null, color: input.color ?? null, notes: input.notes ?? '',
    };
    const existing = input.id ? await db.envelopes.get(input.id) : undefined;
    const envelope = existing
      ? await change<Envelope>('envelopes', existing, { ...fields, startDate: input.startDate || existing.startDate }, previous)
      : await insert<Envelope>('envelopes', { ...fields, sortOrder: await nextEnvelopeOrder(), startDate: input.startDate || today }, created);
    await logActivity({ action: existing ? 'update' : 'create', table: 'envelopes', recordId: envelope.id, label: `${existing ? 'Changed' : 'Added'} envelope: ${envelope.name}` });
    return { envelope, undo: { label: existing ? 'Undid the envelope change' : 'Removed the new envelope', created, previous } };
  });
}

/** Put an envelope away. It must be empty first, so no reserved money is lost track of. */
export async function archiveEnvelope(id: string, today: ISODate): Promise<UndoInfo> {
  const data = await loadFinanceData();
  const status = envelopeStatuses(data, today).find((s) => s.envelope.id === id);
  if (!status) throw new Error('That envelope could not be found.');
  if (status.remainingCents > 0) throw new Error(`${status.envelope.name} still holds ${(status.remainingCents / 100).toFixed(2)}. Move it to another envelope first.`);
  return tx(async (created, previous) => {
    const envelope = (await db.envelopes.get(id))!;
    await change<Envelope>('envelopes', envelope, { archived: 1, archivedAt: new Date().toISOString() } as Partial<Envelope>, previous);
    // Plans on paychecks that have not arrived would otherwise point at nothing.
    const transactions = await db.transactions.toArray();
    for (const a of (await db.paycheckAllocations.toArray()).filter((x) => !x.archived && x.targetType === 'envelope' && x.targetId === id)) {
      const paycheck = await db.paychecks.get(a.paycheckId);
      if (paycheck && !paycheckTransaction({ transactions }, paycheck, paycheck.incomeSourceId, paycheck.expectedDate)) {
        previous.push({ table: 'paycheckAllocations', record: { ...a } });
        await db.paycheckAllocations.delete(a.id);
      }
    }
    await logActivity({ action: 'archive', table: 'envelopes', recordId: id, label: `Put away envelope: ${envelope.name}` });
    return { label: 'Brought the envelope back', created, previous };
  });
}

/** Put a template away. Income that used it as its default stops using it. */
export async function archiveTemplate(id: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const template = await db.allocationTemplates.get(id);
    if (!template) throw new Error('That template could not be found.');
    await change<AllocationTemplate>('allocationTemplates', template, { archived: 1, archivedAt: new Date().toISOString() } as Partial<AllocationTemplate>, previous);
    for (const s of (await db.incomeSources.toArray()).filter((x) => x.templateId === id)) await change<IncomeSource>('incomeSources', s, { templateId: null }, previous);
    await logActivity({ action: 'archive', table: 'allocationTemplates', recordId: id, label: `Put away template: ${template.name}` });
    return { label: 'Brought the template back', created, previous };
  });
}

/**
 * Month-end for subscriptions with a monthly limit: what was set aside but not charged goes
 * back to each paycheck's unassigned money (the allowance is trimmed to what was used). Safe to
 * run any time; months still running are left alone. Returns how much was handed back.
 */
export async function releaseUnusedLimits(today: ISODate): Promise<{ count: number; releasedCents: Cents; undo: UndoInfo }> {
  const { unusedLimitReleases } = await import('./allocations');
  return tx(async (created, previous) => {
    const releases = unusedLimitReleases(await loadFinanceData(), today);
    let released = 0;
    for (const r of releases) {
      const record = await db.paycheckAllocations.get(r.allocationId);
      if (!record) continue;
      await change<PaycheckAllocation>('paycheckAllocations', record, { amountCents: r.toCents, notes: `${record.notes ? `${record.notes}\n` : ''}Unused ${r.month} allowance returned: ${((r.fromCents - r.toCents) / 100).toFixed(2)}` }, previous);
      released += r.fromCents - r.toCents;
    }
    if (releases.length) await logActivity({ action: 'update', table: 'paycheckAllocations', recordId: releases[0].allocationId, label: `Returned ${(released / 100).toFixed(2)} unused from monthly subscription limits`, isDemo: 0 });
    return { count: releases.length, releasedCents: released, undo: { label: "Returned unused monthly limits", created, previous } };
  });
}
