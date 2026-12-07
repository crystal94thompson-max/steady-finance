import { logActivity } from '../db/activity';
import { db } from '../db/database';
import { createId } from '../lib/ids';
import type {
  ChallengeEntry, ContributionFrequency, EssentialSelection, Goal, GoalContribution, GoalCycle, GoalEntryKind, GoalEntryMethod, GoalMilestone, GoalStatus, GoalType, SavingsChallenge, SavingsRule,
  Transaction,
} from '../db/types';
import { addMonths, today as todayISO, type ISODate } from '../lib/dates';
import { formatMoney, sumCents, type Cents } from '../lib/money';
import { actionTables, change, DuplicateError, ensureAmount, insert, linkedTransaction, type UndoInfo } from './actions';
import { loadFinanceData } from './data';
import { isLiability } from './ledger';
import {
  challengeViews, CONTRIBUTION_KINDS, entryEffect, entryKind, goalMilestoneStates, goalStatus, goalViews, isContributionEntry, monthlyPlanCents, suggestedGoalMilestones,
} from './savingsMath';

/**
 * Savings actions. Each runs in one database transaction, refuses duplicates and returns what is
 * needed to undo it. Nothing here moves real money: a "transfer" is a record of a move you made.
 */

const money = (c: Cents) => formatMoney(c);
type Created = UndoInfo['created'];
type Previous = UndoInfo['previous'];

function tx<T>(fn: (created: Created, previous: Previous) => Promise<T>): Promise<T> {
  return db.transaction('rw', actionTables(), async () => fn([], []));
}

// ---------------------------------------------------------------- goals

export interface GoalInput {
  name: string;
  goalType: GoalType;
  targetCents: Cents;
  savedCents?: Cents;
  targetDate?: ISODate | null;
  priority?: Goal['priority'];
  accountId?: string | null;
  contributionCents?: Cents | null;
  contributionFrequency?: ContributionFrequency | null;
  incomeSourceId?: string | null;
  color?: string | null;
  icon?: string | null;
  notes?: string;
  status?: GoalStatus;
  sinkingFund?: boolean;
  repeatsYearly?: boolean;
  billId?: string | null;
  emergencyBasis?: 'fixed' | 'months' | null;
  emergencyMonths?: number | null;
  essentials?: EssentialSelection | null;
}

export function validateGoal(v: GoalInput): string | null {
  if (!v.name.trim()) return 'Give the goal a name.';
  const byMonths = v.emergencyBasis === 'months';
  if (byMonths && (!v.emergencyMonths || v.emergencyMonths <= 0 || v.emergencyMonths > 36)) return 'Choose between 1 and 36 months.';
  if (!byMonths && (!Number.isInteger(v.targetCents) || v.targetCents <= 0)) return 'Enter the target amount, like 1500.';
  if ((v.savedCents ?? 0) < 0) return 'The amount saved cannot be below zero.';
  if (v.contributionCents != null && v.contributionCents < 0) return 'The contribution cannot be below zero.';
  if (v.sinkingFund && !v.targetDate) return 'A planned expense needs the date it is due.';
  return null;
}

/**
 * Add or change a goal. A new goal's saved amount is its starting balance (not a contribution).
 * Changing the saved amount of an existing goal is a correction to that starting balance.
 */
export async function saveGoal(values: GoalInput, existingId?: string | null): Promise<UndoInfo & { goal: Goal }> {
  const error = validateGoal(values);
  if (error) throw new Error(error);
  return tx(async (created, previous) => {
    const sources = await db.incomeSources.toArray();
    const monthly = monthlyPlanCents({ contributionCents: values.contributionCents ?? null, contributionFrequency: values.contributionFrequency ?? null, monthlyContributionCents: null, incomeSourceId: values.incomeSourceId ?? null }, sources);
    const fields = {
      name: values.name.trim(), goalType: values.goalType, targetCents: values.targetCents, targetDate: values.targetDate || null, priority: values.priority ?? 'medium',
      accountId: values.accountId || null, contributionCents: values.contributionCents ?? null, contributionFrequency: values.contributionCents ? values.contributionFrequency ?? 'monthly' : null,
      monthlyContributionCents: monthly || null, incomeSourceId: values.incomeSourceId || null, color: values.color ?? null, icon: values.icon ?? null,
      sinkingFund: Boolean(values.sinkingFund), repeatsYearly: Boolean(values.sinkingFund && values.repeatsYearly), billId: values.sinkingFund ? values.billId ?? null : null,
      emergencyBasis: values.goalType === 'emergency' ? values.emergencyBasis ?? 'fixed' : null,
      emergencyMonths: values.goalType === 'emergency' && values.emergencyBasis === 'months' ? values.emergencyMonths ?? 3 : null,
      essentials: values.goalType === 'emergency' ? values.essentials ?? null : null,
      notes: values.notes ?? '',
    };
    let goal: Goal;
    if (existingId) {
      const existing = await db.goals.get(existingId);
      if (!existing) throw new Error('That goal could not be found.');
      const saved = values.savedCents ?? existing.savedCents;
      const correction = saved - existing.savedCents;
      goal = await change<Goal>('goals', existing, {
        ...fields, savedCents: saved, startingCents: Math.max(0, (existing.startingCents ?? 0) + correction), status: values.status ?? existing.status ?? 'active',
      }, previous);
      await logActivity({ action: 'update', table: 'goals', recordId: goal.id, label: `Changed ${goal.name}`, isDemo: goal.isDemo });
    } else {
      const count = await db.goals.count();
      const saved = values.savedCents ?? 0;
      goal = await insert<Goal>('goals', {
        ...fields, savedCents: saved, startingCents: saved, status: values.status ?? 'active', sortOrder: count, spentCents: 0, cycle: 1, cycles: [], completedAt: null,
      }, created);
      await logActivity({ action: 'create', table: 'goals', recordId: goal.id, label: `Added goal ${goal.name}`, isDemo: goal.isDemo });
    }
    await checkGoalMilestonesIn(todayISO(), created, previous);
    return { label: existingId ? `Undid the change to ${goal.name}` : `Removed ${goal.name}`, created, previous, goal };
  });
}

/** Pause, resume, mark reached or reopen. History and milestones stay as they are. */
export async function setGoalStatus(goalId: string, status: GoalStatus, date: ISODate = todayISO()): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const goal = await db.goals.get(goalId);
    if (!goal) throw new Error('That goal could not be found.');
    await change<Goal>('goals', goal, { status, completedAt: status === 'completed' ? goal.completedAt ?? date : goal.completedAt ?? null }, previous);
    const words = { active: 'Resumed', paused: 'Paused', completed: 'Marked reached' } as const;
    await logActivity({ action: 'update', table: 'goals', recordId: goal.id, label: `${words[status]}: ${goal.name}`, isDemo: goal.isDemo });
    return { label: `Undid: ${words[status]} ${goal.name}`, created, previous };
  });
}

/** Your own order (first = funded first when savings go to one goal at a time). */
export async function reorderGoals(ids: string[]): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    for (const [i, id] of ids.entries()) {
      const g = await db.goals.get(id);
      if (g && g.sortOrder !== i) await change<Goal>('goals', g, { sortOrder: i }, previous);
    }
    await logActivity({ action: 'update', table: 'goals', recordId: null, label: 'Changed the order of goals' });
    return { label: 'Undid the new order', created, previous };
  });
}

// ---------------------------------------------------------------- entries

export interface GoalEntryInput {
  goalId: string;
  kind: GoalEntryKind;
  date: ISODate;
  amountCents: Cents;
  /** How it happened (default: assigned, no money moved). */
  method?: GoalEntryMethod;
  /** The other account of a transfer: where money came from (in) or went to (out). */
  accountId?: string | null;
  /** An entry already in your accounts. */
  linkTransactionId?: string | null;
  note?: string;
  allowDuplicate?: boolean;
  challengeId?: string | null;
  challengeEntryId?: string | null;
  allocationId?: string | null;
  reallocationId?: string | null;
}

const SIGNATURE: Record<GoalEntryKind, string> = {
  regular: 'in', additional: 'in', automatic: 'in', bonus: 'in', challenge: 'in', reallocation_in: 'move', withdrawal: 'out', expense: 'spent', reallocation_out: 'move',
};

/** Record an entry inside a transaction that is already open. */
export async function applyGoalEntry(input: GoalEntryInput, created: Created, previous: Previous): Promise<{ entry: GoalContribution; goal: Goal }> {
  ensureAmount(input.amountCents);
  const goal = await db.goals.get(input.goalId);
  if (!goal || goal.archived) throw new Error('That goal could not be found.');
  const incoming = CONTRIBUTION_KINDS.has(input.kind);
  if (!incoming && input.amountCents > goal.savedCents) {
    throw new Error(`Only ${money(goal.savedCents)} is in ${goal.name}, so up to that much can be taken out.`);
  }
  const history = (await db.goalContributions.where('goalId').equals(goal.id).toArray()).filter((c) => !c.archived);
  if (!input.allowDuplicate && !input.reallocationId && history.some((c) => c.date === input.date && c.amountCents === input.amountCents && SIGNATURE[entryKind(c)] === SIGNATURE[input.kind])) {
    throw new DuplicateError(`${incoming ? 'A contribution' : 'An entry'} of ${money(input.amountCents)} for ${goal.name} on this date is already recorded.`, true);
  }

  let method: GoalEntryMethod = input.method ?? 'assigned';
  let transactionId: string | null = null;
  let createdTransaction = false;
  if (input.linkTransactionId) {
    const t = await db.transactions.get(input.linkTransactionId);
    if (!t || t.archived) throw new Error('That entry could not be found in your accounts.');
    const takenByGoal = (await db.goalContributions.where('transactionId').equals(t.id).toArray()).some((c) => !c.archived);
    const takenElsewhere = (await db.billPayments.where('transactionId').equals(t.id).toArray()).some((p) => !p.archived) || (await db.debtPayments.where('transactionId').equals(t.id).toArray()).some((p) => !p.archived);
    if (takenByGoal || takenElsewhere) throw new DuplicateError('That entry is already linked to another payment or savings entry, so it would be counted twice.');
    if (t.amountCents !== input.amountCents) throw new Error(`That entry is ${money(t.amountCents)}. Use the same amount to link it.`);
    method = 'linked';
    transactionId = t.id;
    if (!t.linkedTable) await change<Transaction>('transactions', t, { linkedTable: 'goals', linkedId: goal.id }, previous);
  } else if (method === 'transfer') {
    const other = input.accountId ?? null;
    if (!other) throw new Error('Choose the other account for the transfer, or record it without moving money.');
    if (other === goal.accountId) {
      method = 'assigned';
    } else {
      const account = await db.accounts.get(other);
      if (!account || account.archived) throw new Error('That account could not be found.');
      if (isLiability(account)) throw new Error('Choose a bank or cash account for the transfer.');
      const t = await insert<Transaction>('transactions', linkedTransaction({
        date: input.date, description: incoming ? `Saved for ${goal.name}` : `From ${goal.name}`, amountCents: input.amountCents, kind: 'transfer',
        accountId: incoming ? other : goal.accountId ?? null, transferAccountId: incoming ? goal.accountId ?? null : other, linkedTable: 'goals', linkedId: goal.id,
      }), created);
      transactionId = t.id;
      createdTransaction = true;
    }
  }

  const effect = incoming ? input.amountCents : -input.amountCents;
  const entry = await insert<GoalContribution>('goalContributions', {
    goalId: goal.id, date: input.date, amountCents: input.amountCents, kind: input.kind, effectCents: effect, method, accountId: method === 'transfer' ? input.accountId ?? null : null,
    transactionId, createdTransaction, cycle: goal.cycle ?? 1, reallocationId: input.reallocationId ?? null, challengeId: input.challengeId ?? null, challengeEntryId: input.challengeEntryId ?? null,
    allocationId: input.allocationId ?? null, notes: input.note ?? '', isDemo: goal.isDemo,
  }, created);

  const saved = goal.savedCents + effect;
  const spent = (goal.spentCents ?? 0) + (input.kind === 'expense' ? input.amountCents : 0);
  const changes: Partial<Goal> = { savedCents: saved, spentCents: spent };
  const target = goal.targetCents;
  const status = goalStatus(goal);
  // Reaching the target marks the goal reached (a repeating fund keeps going until its expense is paid).
  if (status === 'active' && !goal.repeatsYearly && goal.emergencyBasis !== 'months' && target > 0 && saved + spent >= target) {
    changes.status = 'completed';
    changes.completedAt = goal.completedAt ?? input.date;
  }
  // A plain withdrawal below the target reopens it, so planning picks it up again. Milestones stay reached.
  if (status === 'completed' && input.kind !== 'expense' && !incoming && saved + spent < target) changes.status = 'active';
  const updated = await change<Goal>('goals', goal, changes, previous);
  const verb = incoming ? `Added ${money(input.amountCents)} to` : input.kind === 'expense' ? `Spent ${money(input.amountCents)} from` : `Took ${money(input.amountCents)} from`;
  await logActivity({ action: 'create', table: 'goalContributions', recordId: entry.id, label: `${verb} ${goal.name}`, isDemo: goal.isDemo });
  return { entry, goal: updated };
}

/** Record a contribution, withdrawal or money spent on what a goal is for. */
export async function recordGoalEntry(input: GoalEntryInput): Promise<UndoInfo & { entry: GoalContribution; milestones: GoalMilestone[] }> {
  return tx(async (created, previous) => {
    const { entry, goal } = await applyGoalEntry(input, created, previous);
    const milestones = await checkGoalMilestonesIn(input.date, created, previous);
    const incoming = isContributionEntry(entry);
    return { label: `Removed the ${incoming ? 'contribution to' : 'entry for'} ${goal.name}`, created, previous, entry, milestones };
  });
}

/** Compatible with earlier versions: a contribution, moved from an account when one is given. */
export async function addSavingsContribution(input: { goalId: string; date: ISODate; amountCents: Cents; fromAccountId?: string | null; allowDuplicate?: boolean }): Promise<UndoInfo> {
  return recordGoalEntry({
    goalId: input.goalId, kind: 'regular', date: input.date, amountCents: input.amountCents, method: input.fromAccountId ? 'transfer' : 'assigned', accountId: input.fromAccountId ?? null, allowDuplicate: input.allowDuplicate,
  });
}

/** Move money from one goal to another. A transfer is recorded too when the goals are kept in different accounts and you moved it. */
export async function reallocateBetweenGoals(input: { fromGoalId: string; toGoalId: string; amountCents: Cents; date: ISODate; recordTransfer?: boolean; note?: string }): Promise<UndoInfo> {
  if (input.fromGoalId === input.toGoalId) throw new Error('Choose two different goals.');
  return tx(async (created, previous) => {
    const from = await db.goals.get(input.fromGoalId);
    const to = await db.goals.get(input.toGoalId);
    if (!from || !to) throw new Error('That goal could not be found.');
    const reallocationId = createId();
    const differentAccounts = Boolean(from.accountId && to.accountId && from.accountId !== to.accountId);
    await applyGoalEntry({ goalId: from.id, kind: 'reallocation_out', date: input.date, amountCents: input.amountCents, reallocationId, note: input.note }, created, previous);
    await applyGoalEntry({
      goalId: to.id, kind: 'reallocation_in', date: input.date, amountCents: input.amountCents, reallocationId, note: input.note,
      method: differentAccounts && input.recordTransfer ? 'transfer' : 'assigned', accountId: differentAccounts && input.recordTransfer ? from.accountId : null,
    }, created, previous);
    await checkGoalMilestonesIn(input.date, created, previous);
    return { label: `Undid the move from ${from.name} to ${to.name}`, created, previous };
  });
}

/**
 * Reverse an entry: it stays in the history (marked reversed), the goal's amount goes back, and a
 * transfer it created is removed (a linked entry is only unlinked). Both halves of a move are reversed.
 */
export async function reverseGoalEntry(entryId: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const first = await db.goalContributions.get(entryId);
    if (!first || first.archived) throw new Error('That entry could not be found.');
    const entries = first.reallocationId ? (await db.goalContributions.where('reallocationId').equals(first.reallocationId).toArray()).filter((e) => !e.archived) : [first];
    for (const e of entries) {
      const goal = await db.goals.get(e.goalId);
      if (!goal) continue;
      if ((e.cycle ?? 1) < (goal.cycle ?? 1)) throw new Error('This entry belongs to a finished round of this fund. It is kept as history.');
      if (e.transactionId) {
        const t = await db.transactions.get(e.transactionId);
        if (t && e.createdTransaction) { previous.push({ table: 'transactions', record: { ...t } }); await db.transactions.delete(t.id); }
        else if (t && t.linkedTable === 'goals' && t.linkedId === goal.id) await change<Transaction>('transactions', t, { linkedTable: null, linkedId: null }, previous);
      }
      const effect = entryEffect(e);
      const spent = (goal.spentCents ?? 0) - (entryKind(e) === 'expense' ? e.amountCents : 0);
      const saved = goal.savedCents - effect;
      if (saved < 0) throw new Error(`Reversing this would take ${goal.name} below zero. Reverse the later withdrawal first.`);
      const changes: Partial<Goal> = { savedCents: saved, spentCents: Math.max(0, spent) };
      if (goalStatus(goal) === 'completed' && saved + spent < goal.targetCents && !goal.repeatsYearly) changes.status = 'active';
      await change<Goal>('goals', goal, changes, previous);
      await change<GoalContribution>('goalContributions', e, { archived: 1, archivedAt: new Date().toISOString() }, previous);
      if (e.challengeEntryId) {
        const ce = await db.challengeEntries.get(e.challengeEntryId);
        if (ce && !ce.archived) await change<ChallengeEntry>('challengeEntries', ce, { archived: 1, archivedAt: new Date().toISOString() }, previous);
      }
      await logActivity({ action: 'archive', table: 'goalContributions', recordId: e.id, label: `Reversed an entry for ${goal.name}`, isDemo: goal.isDemo });
    }
    return { label: 'Restored the entry', created, previous };
  });
}

// ---------------------------------------------------------------- sinking funds

/**
 * The planned expense was paid. What was spent from the fund is recorded (linked to the payment in
 * your accounts when there is one). A fund that repeats every year starts its next round: what is left
 * carries over, and the finished round is kept as history. A one-time fund is marked reached.
 */
export async function closeSinkingRound(input: { goalId: string; date: ISODate; spentCents: Cents; linkTransactionId?: string | null; method?: GoalEntryMethod; accountId?: string | null; nextDueDate?: ISODate | null; nextTargetCents?: Cents | null }): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    let goal = await db.goals.get(input.goalId);
    if (!goal) throw new Error('That goal could not be found.');
    if (input.spentCents > 0) {
      goal = (await applyGoalEntry({ goalId: goal.id, kind: 'expense', date: input.date, amountCents: input.spentCents, linkTransactionId: input.linkTransactionId ?? null, method: input.method, accountId: input.accountId, allowDuplicate: true }, created, previous)).goal;
    }
    const spent = goal.spentCents ?? 0;
    if (goal.repeatsYearly) {
      const cycle: GoalCycle = { cycle: goal.cycle ?? 1, dueDate: goal.targetDate ?? input.date, targetCents: goal.targetCents, fundedCents: goal.savedCents + spent, spentCents: spent, closedOn: input.date };
      const next = input.nextDueDate ?? addMonths(goal.targetDate ?? input.date, 12);
      await change<Goal>('goals', goal, {
        cycles: [...(goal.cycles ?? []), cycle], cycle: (goal.cycle ?? 1) + 1, spentCents: 0, targetDate: next, status: 'active', completedAt: null,
        targetCents: input.nextTargetCents && input.nextTargetCents > 0 ? input.nextTargetCents : goal.targetCents,
      }, previous);
      await logActivity({ action: 'update', table: 'goals', recordId: goal.id, label: `${goal.name}: round ${cycle.cycle} done, next due ${next}`, isDemo: goal.isDemo });
    } else {
      await change<Goal>('goals', goal, { status: 'completed', completedAt: goal.completedAt ?? input.date }, previous);
      await logActivity({ action: 'update', table: 'goals', recordId: goal.id, label: `${goal.name}: expense paid`, isDemo: goal.isDemo });
    }
    await checkGoalMilestonesIn(input.date, created, previous);
    return { label: `Undid the expense for ${goal.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- milestones

/** Mark newly reached milestones (kept once reached, even after a withdrawal). */
export async function checkGoalMilestonesIn(date: ISODate, created: Created, previous: Previous): Promise<GoalMilestone[]> {
  void created;
  const data = await loadFinanceData();
  const states = goalMilestoneStates(data.goalMilestones, goalViews(data, date));
  const reached: GoalMilestone[] = [];
  for (const s of states) {
    if (s.milestone.achievedAt || !s.reached) continue;
    reached.push(await change<GoalMilestone>('goalMilestones', s.milestone, { achievedAt: date }, previous));
  }
  return reached;
}

export async function addSuggestedGoalMilestones(goalId: string | null): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const goal = goalId ? await db.goals.get(goalId) : null;
    if (goalId && !goal) throw new Error('That goal could not be found.');
    const existing = (await db.goalMilestones.toArray()).filter((m) => !m.archived && (m.goalId ?? null) === goalId);
    for (const m of suggestedGoalMilestones(goal ?? null)) {
      if (existing.some((e) => e.kind === m.kind && (e.percentBps ?? null) === (m.percentBps ?? null))) continue;
      await insert<GoalMilestone>('goalMilestones', { ...m, enabled: true, achievedAt: null, celebratedAt: null, notes: '', isDemo: goal?.isDemo ?? 0 }, created);
    }
    await checkGoalMilestonesIn(todayISO(), created, previous);
    return { label: 'Removed the suggested milestones', created, previous };
  });
}

export async function saveGoalMilestone(values: { goalId: string | null; kind: GoalMilestone['kind']; label: string; percentBps?: number | null; amountCents?: Cents | null }): Promise<UndoInfo> {
  if (!values.label.trim()) throw new Error('Give the milestone a name.');
  if (values.kind === 'percent' && (!values.percentBps || values.percentBps <= 0 || values.percentBps > 10_000)) throw new Error('Choose a percentage between 1 and 100.');
  if (values.kind === 'amount' && (!values.amountCents || values.amountCents <= 0)) throw new Error('Enter the amount, like 500.');
  return tx(async (created, previous) => {
    await insert<GoalMilestone>('goalMilestones', { ...values, label: values.label.trim(), enabled: true, achievedAt: null, celebratedAt: null, notes: '' }, created);
    await checkGoalMilestonesIn(todayISO(), created, previous);
    return { label: 'Removed the milestone', created, previous };
  });
}

export async function markGoalMilestoneSeen(id: string): Promise<void> {
  const m = await db.goalMilestones.get(id);
  if (m && !m.celebratedAt) await db.goalMilestones.put({ ...m, celebratedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}

// ---------------------------------------------------------------- challenges

export interface ChallengeInput {
  name: string; kind: SavingsChallenge['kind']; goalId?: string | null; startDate: ISODate; frequency: SavingsChallenge['frequency'];
  slotCount: number; startCents: Cents; incrementCents: Cents; roundToCents?: Cents | null;
}

export function validateChallenge(v: ChallengeInput): string | null {
  if (!v.name.trim()) return 'Give the challenge a name.';
  if (v.kind === 'round_up') return v.roundToCents && v.roundToCents > 0 ? null : 'Choose what to round up to, like 1.00.';
  if (!Number.isInteger(v.slotCount) || v.slotCount < 1 || v.slotCount > 366) return 'Choose between 1 and 366 envelopes, weeks or days.';
  if (v.startCents <= 0) return 'Enter the starting amount, like 2.00.';
  if (v.incrementCents < 0) return 'The increase cannot be below zero.';
  return null;
}

export async function createChallenge(values: ChallengeInput): Promise<UndoInfo & { challenge: SavingsChallenge }> {
  const error = validateChallenge(values);
  if (error) throw new Error(error);
  return tx(async (created, previous) => {
    const challenge = await insert<SavingsChallenge>('savingsChallenges', {
      ...values, name: values.name.trim(), goalId: values.goalId || null, status: 'active', slotCount: values.kind === 'round_up' ? 0 : values.slotCount,
      roundToCents: values.kind === 'round_up' ? values.roundToCents ?? 100 : null, pausedAt: null, completedAt: null, notes: '',
    }, created);
    await logActivity({ action: 'create', table: 'savingsChallenges', recordId: challenge.id, label: `Started ${challenge.name}` });
    return { label: `Removed ${challenge.name}`, created, previous, challenge };
  });
}

/** Pause or resume. Progress is kept either way. */
export async function setChallengeStatus(id: string, status: SavingsChallenge['status'], date: ISODate = todayISO()): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const ch = await db.savingsChallenges.get(id);
    if (!ch) throw new Error('That challenge could not be found.');
    await change<SavingsChallenge>('savingsChallenges', ch, { status, pausedAt: status === 'paused' ? date : null, completedAt: status === 'completed' ? date : null }, previous);
    await logActivity({ action: 'update', table: 'savingsChallenges', recordId: ch.id, label: `${status === 'paused' ? 'Paused' : status === 'active' ? 'Resumed' : 'Finished'} ${ch.name}` });
    return { label: `Undid the change to ${ch.name}`, created, previous };
  });
}

/**
 * Mark an envelope (week, day…) done. With `record` on, a contribution of its amount is recorded for
 * the challenge's goal too. Choosing an envelope on screen never records anything; only this does.
 */
export async function completeChallengeSlot(input: {
  challengeId: string; slot: number | null; date: ISODate; amountCents?: Cents | null; record: boolean; method?: GoalEntryMethod; accountId?: string | null; transactionIds?: string[];
}): Promise<UndoInfo & { entry: ChallengeEntry; finished: boolean; milestones: GoalMilestone[] }> {
  return tx(async (created, previous) => {
    const ch = await db.savingsChallenges.get(input.challengeId);
    if (!ch || ch.archived) throw new Error('That challenge could not be found.');
    if (ch.status === 'paused') throw new Error(`${ch.name} is paused. Resume it to record progress.`);
    const entries = (await db.challengeEntries.where('challengeId').equals(ch.id).toArray()).filter((e) => !e.archived);
    // A slot can be filled in one go or gradually: amounts add up until the slot's amount is reached.
    const slotFull = (slot: number, extra = 0) => sumCents(entries.filter((e) => e.slot === slot).map((e) => e.amountCents)) + extra >= ch.startCents + ch.incrementCents * (slot - 1);
    let amount = input.amountCents ?? 0;
    if (input.slot != null) {
      if (input.slot < 1 || input.slot > ch.slotCount) throw new Error('That envelope is not part of this challenge.');
      if (slotFull(input.slot)) throw new DuplicateError(`Number ${input.slot} is already done.`);
      const left = ch.startCents + ch.incrementCents * (input.slot - 1) - sumCents(entries.filter((e) => e.slot === input.slot).map((e) => e.amountCents));
      if (input.amountCents == null) amount = left;
      if (amount > left) throw new Error(`Number ${input.slot} only needs ${(left / 100).toFixed(2)} more.`);
    }
    ensureAmount(amount);
    if (input.transactionIds?.length) {
      const used = new Set(entries.flatMap((e) => e.transactionIds ?? []));
      if (input.transactionIds.some((id) => used.has(id))) throw new DuplicateError('Some of these purchases were already rounded up.');
    }
    const entry = await insert<ChallengeEntry>('challengeEntries', { challengeId: ch.id, slot: input.slot, date: input.date, amountCents: amount, contributionId: null, transactionIds: input.transactionIds ?? [], notes: '', isDemo: ch.isDemo }, created);
    let saved = entry;
    if (input.record && ch.goalId) {
      const { entry: contribution } = await applyGoalEntry({
        // Each envelope can only be done once (checked above), so equal amounts on one day are not duplicates.
        goalId: ch.goalId, kind: 'challenge', date: input.date, amountCents: amount, method: input.method, accountId: input.accountId, challengeId: ch.id, challengeEntryId: entry.id, allowDuplicate: true,
      }, created, previous);
      saved = { ...entry, contributionId: contribution.id };
      await db.challengeEntries.put(saved);
    }
    const all = [...entries, entry];
    let doneCount = 0;
    for (let n = 1; n <= ch.slotCount; n++) if (sumCents(all.filter((e) => e.slot === n).map((e) => e.amountCents)) >= ch.startCents + ch.incrementCents * (n - 1)) doneCount++;
    const finished = ch.slotCount > 0 && doneCount >= ch.slotCount;
    if (finished) await change<SavingsChallenge>('savingsChallenges', ch, { status: 'completed', completedAt: input.date }, previous);
    const milestones = await checkGoalMilestonesIn(input.date, created, previous);
    await logActivity({ action: 'create', table: 'challengeEntries', recordId: entry.id, label: `${ch.name}: ${input.slot != null ? `number ${input.slot}${slotFull(input.slot, amount) ? ' done' : ' partly filled'}` : 'round-ups done'}` });
    return { label: `Undid ${ch.name} progress`, created, previous, entry: saved, finished, milestones };
  });
}

/** Undo a done envelope; its contribution (if any) is reversed too. */
export async function undoChallengeSlot(entryId: string): Promise<UndoInfo> {
  const entry = await db.challengeEntries.get(entryId);
  if (!entry || entry.archived) throw new Error('That entry could not be found.');
  if (entry.contributionId) {
    const c = await db.goalContributions.get(entry.contributionId);
    if (c && !c.archived) return reverseGoalEntry(c.id);
  }
  return tx(async (created, previous) => {
    await change<ChallengeEntry>('challengeEntries', entry, { archived: 1, archivedAt: new Date().toISOString() }, previous);
    const ch = await db.savingsChallenges.get(entry.challengeId);
    if (ch?.status === 'completed') await change<SavingsChallenge>('savingsChallenges', ch, { status: 'active', completedAt: null }, previous);
    return { label: 'Restored the envelope', created, previous };
  });
}

/**
 * Reopen a slot: every amount that went into it is taken back (with its contribution, if one was
 * recorded), so it can be filled again. History of the amounts stays in the activity log.
 */
export async function reopenChallengeSlot(challengeId: string, slot: number): Promise<number> {
  const entries = (await db.challengeEntries.where('challengeId').equals(challengeId).toArray()).filter((e) => !e.archived && e.slot === slot);
  for (const e of entries) await undoChallengeSlot(e.id);
  return entries.length;
}

/** Challenge views for the current data (used by tests and the page). */
export async function loadChallengeViews(today: ISODate) {
  return challengeViews(await loadFinanceData(), today);
}

// ---------------------------------------------------------------- savings rules

export async function saveSavingsRule(values: { goalId: string; kind: SavingsRule['kind']; percentBps?: number | null; amountCents?: Cents | null; incomeSourceId?: string | null; enabled?: boolean }, existingId?: string | null): Promise<UndoInfo> {
  if (!values.goalId) throw new Error('Choose the goal.');
  if (values.kind === 'percent' && (!values.percentBps || values.percentBps <= 0 || values.percentBps > 10_000)) throw new Error('Choose a percentage between 0.01 and 100.');
  if (values.kind === 'fixed' && (!values.amountCents || values.amountCents <= 0)) throw new Error('Enter the amount from each paycheck, like 50.');
  return tx(async (created, previous) => {
    const fields = { goalId: values.goalId, kind: values.kind, percentBps: values.kind === 'percent' ? values.percentBps : null, amountCents: values.kind === 'fixed' ? values.amountCents : null, incomeSourceId: values.incomeSourceId || null, enabled: values.enabled ?? true };
    if (existingId) {
      const rule = await db.savingsRules.get(existingId);
      if (!rule) throw new Error('That rule could not be found.');
      await change<SavingsRule>('savingsRules', rule, fields, previous);
    } else {
      const count = (await db.savingsRules.toArray()).filter((r) => !r.archived).length;
      await insert<SavingsRule>('savingsRules', { ...fields, sortOrder: count, notes: '' }, created);
    }
    await logActivity({ action: existingId ? 'update' : 'create', table: 'savingsRules', recordId: existingId ?? null, label: 'Saved a savings rule' });
    return { label: 'Undid the savings rule change', created, previous };
  });
}

export async function removeSavingsRule(id: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const rule = await db.savingsRules.get(id);
    if (!rule) throw new Error('That rule could not be found.');
    await change<SavingsRule>('savingsRules', rule, { archived: 1, archivedAt: new Date().toISOString() }, previous);
    return { label: 'Restored the savings rule', created, previous };
  });
}
