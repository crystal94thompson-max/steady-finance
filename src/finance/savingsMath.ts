import type {
  Account, ChallengeEntry, ContributionFrequency, EssentialSelection, Goal, GoalContribution, GoalEntryKind, GoalMilestone, GoalStatus, GoalType, IncomeSource, SavingsChallenge,
  SavingsRule, Transaction,
} from '../db/types';
import { addDays, addMonths, daysBetween, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import { monthlyEquivalent as scheduleMonthly } from '../lib/recurrence';
import type { FinanceData } from './data';
import { debtViews } from './debtMath';
import { allPaydays, paysPerYear } from './income';
import { currentBalance, hasKnownBalance, isLiability } from './ledger';
import { monthlyBudgetEquivalent } from './spending';

/**
 * Savings calculations. A goal is a share of real money: its saved amount lives in a real account
 * (several goals can share one), so goals are never added to what you own. Every figure is worked
 * out from the goal and its entries, so it changes as soon as an entry or a target changes.
 */

// ---------------------------------------------------------------- entries

export const CONTRIBUTION_KINDS: ReadonlySet<GoalEntryKind> = new Set(['regular', 'additional', 'automatic', 'bonus', 'challenge', 'reallocation_in']);
export const WITHDRAWAL_KINDS: ReadonlySet<GoalEntryKind> = new Set(['withdrawal', 'expense', 'reallocation_out']);

export const entryKind = (e: Pick<GoalContribution, 'kind'>): GoalEntryKind => e.kind ?? 'regular';
export const isContributionEntry = (e: Pick<GoalContribution, 'kind'>) => CONTRIBUTION_KINDS.has(entryKind(e));
/** The change an entry made to the goal's saved amount. */
export const entryEffect = (e: Pick<GoalContribution, 'kind' | 'amountCents' | 'effectCents'>): Cents => e.effectCents ?? (isContributionEntry(e) ? e.amountCents : -e.amountCents);

// ---------------------------------------------------------------- goals

export const goalStatus = (g: Pick<Goal, 'status'>): GoalStatus => g.status ?? 'active';
/** Being saved for now: not archived, paused or reached. */
export const isLiveGoal = (g: Goal) => !g.archived && goalStatus(g) === 'active';
export const goalType = (g: Pick<Goal, 'goalType'>): GoalType => (g.goalType === 'other' || g.goalType === 'sinking_fund' ? 'custom' : g.goalType);
export const isSinkingFund = (g: Pick<Goal, 'sinkingFund' | 'goalType'>) => Boolean(g.sinkingFund) || g.goalType === 'sinking_fund';

export function sortGoals<T extends Goal>(goals: T[]): T[] {
  const p = { high: 0, medium: 1, low: 2 } as const;
  return [...goals].sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || p[a.priority] - p[b.priority] || (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || a.name.localeCompare(b.name));
}

const PER_YEAR: Record<Exclude<ContributionFrequency, 'per_paycheck'>, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, quarterly: 4, yearly: 1 };

/** Paychecks a year from the goal's paycheck (or 26 when none is chosen). */
export function paychecksPerYear(source: IncomeSource | null | undefined): number {
  return source ? paysPerYear(source) : 26;
}

export function contributionsPerYear(frequency: ContributionFrequency | null | undefined, source?: IncomeSource | null): number {
  if (!frequency) return 12;
  return frequency === 'per_paycheck' ? paychecksPerYear(source) : PER_YEAR[frequency];
}

/** The monthly equivalent of a contribution plan. */
export function monthlyPlanCents(goal: Pick<Goal, 'contributionCents' | 'contributionFrequency' | 'monthlyContributionCents' | 'incomeSourceId'>, sources: IncomeSource[]): Cents {
  if (goal.contributionCents != null && goal.contributionCents > 0) {
    const source = goal.incomeSourceId ? sources.find((s) => s.id === goal.incomeSourceId) : null;
    return Math.round((goal.contributionCents * contributionsPerYear(goal.contributionFrequency, source)) / 12);
  }
  return goal.monthlyContributionCents ?? 0;
}

/** Paydays from today up to (not including) a date: from the goal's paycheck, or every regular paycheck. */
export function paydaysBefore(data: FinanceData, incomeSourceId: string | null | undefined, today: ISODate, before: ISODate): ISODate[] {
  if (before <= today) return [];
  const sources = data.incomeSources.filter((s) => !s.archived && !s.irregular && s.frequency !== 'once' && (!incomeSourceId || s.id === incomeSourceId));
  const ids = new Set(sources.map((s) => s.id));
  const scoped = { ...data, incomeSources: sources, paychecks: data.paychecks.filter((p) => p.incomeSourceId && ids.has(p.incomeSourceId)) };
  return allPaydays(scoped, today, addDays(before, -1));
}

/** Whole months from today until a date (at least 1 while the date is ahead). */
export function monthsUntil(today: ISODate, date: ISODate): number {
  const days = daysBetween(today, date);
  if (days <= 0) return 0;
  return Math.max(1, Math.ceil(days / 30.44));
}

const ceilDiv = (a: Cents, n: number) => (n <= 0 ? a : Math.ceil(a / n));

export type PaceStatus = 'reached' | 'on_pace' | 'needs_more' | 'past_date' | 'no_date';

export interface GoalView {
  goal: Goal;
  type: GoalType;
  status: GoalStatus;
  sinking: boolean;
  account: Account | null;
  /** The target in use (an emergency fund measured in months is worked out from essential costs). */
  targetCents: Cents;
  savedCents: Cents;
  /** Spent on what the goal was for in this round: it counts as progress. */
  spentCents: Cents;
  progressCents: Cents;
  remainingCents: Cents;
  share: number;
  entries: GoalContribution[];
  contributedCents: Cents;
  withdrawnCents: Cents;
  spentTotalCents: Cents;
  contributionCount: number;
  averageCents: Cents;
  /** Contributions per month over the last three months, less withdrawals. */
  recentMonthlyCents: Cents;
  monthlyPlanCents: Cents;
  /** Needed each month / paycheck to reach the target by its date. */
  requiredMonthlyCents: Cents | null;
  requiredPerPaycheckCents: Cents | null;
  paydaysLeft: number | null;
  monthsLeft: number | null;
  estimateDate: ISODate | null;
  estimateBasis: 'plan' | 'recent' | null;
  pace: PaceStatus;
  /** Where it would be by now if saved evenly from the start to the target date. */
  expectedByNowCents: Cents | null;
}

export function goalViews(data: FinanceData, today: ISODate): GoalView[] {
  const entriesBy = new Map<string, GoalContribution[]>();
  for (const e of data.goalContributions) if (!e.archived) entriesBy.set(e.goalId, [...(entriesBy.get(e.goalId) ?? []), e]);
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  let essentials: EssentialCosts | null = null;
  const views = data.goals.filter((g) => !g.archived).map((goal): GoalView => {
    const entries = (entriesBy.get(goal.id) ?? []).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    let target = goal.targetCents;
    if (goal.emergencyBasis === 'months' && goal.emergencyMonths) {
      essentials ??= essentialCosts(data, null, today);
      const own = goal.essentials ? essentialCosts(data, goal.essentials, today) : essentials;
      target = Math.round(own.totalCents * goal.emergencyMonths);
    }
    const saved = goal.savedCents;
    const spent = goal.spentCents ?? 0;
    const progress = saved + spent;
    const remaining = Math.max(0, target - progress);
    const contributions = entries.filter(isContributionEntry);
    const contributed = sumCents(contributions.map((e) => e.amountCents));
    const withdrawn = sumCents(entries.filter((e) => entryKind(e) === 'withdrawal' || entryKind(e) === 'reallocation_out').map((e) => e.amountCents));
    const spentTotal = sumCents(entries.filter((e) => entryKind(e) === 'expense').map((e) => e.amountCents));
    const since = addMonths(today, -3);
    const recent = entries.filter((e) => e.date > since && e.date <= today && entryKind(e) !== 'expense');
    const recentMonthly = Math.max(0, Math.round(sumCents(recent.map(entryEffect)) / 3));
    const plan = monthlyPlanCents(goal, data.incomeSources);
    const status = goalStatus(goal);

    let requiredMonthly: Cents | null = null;
    let requiredPerPaycheck: Cents | null = null;
    let paydaysLeft: number | null = null;
    let monthsLeft: number | null = null;
    if (goal.targetDate) {
      monthsLeft = monthsUntil(today, goal.targetDate);
      requiredMonthly = remaining === 0 ? 0 : monthsLeft === 0 ? remaining : ceilDiv(remaining, monthsLeft);
      const days = paydaysBefore(data, goal.incomeSourceId, today, goal.targetDate);
      paydaysLeft = days.length;
      requiredPerPaycheck = remaining === 0 ? 0 : ceilDiv(remaining, Math.max(1, days.length));
    }

    const rate = plan > 0 ? plan : recentMonthly;
    const estimateBasis = remaining === 0 ? null : plan > 0 ? 'plan' : recentMonthly > 0 ? 'recent' : null;
    const estimateDate = remaining === 0 ? today : rate > 0 ? addMonths(today, Math.ceil(remaining / rate)) : null;

    let pace: PaceStatus = 'no_date';
    let expected: Cents | null = null;
    if (remaining === 0 && target > 0) pace = 'reached';
    else if (goal.targetDate) {
      const start = (goal.createdAt ?? today).slice(0, 10);
      const total = Math.max(1, daysBetween(start, goal.targetDate));
      const elapsed = Math.min(total, Math.max(0, daysBetween(start, today)));
      const startAmount = Math.min(target, goal.startingCents ?? 0);
      expected = Math.round(startAmount + ((target - startAmount) * elapsed) / total);
      pace = today > goal.targetDate ? 'past_date' : progress >= expected || (estimateDate !== null && estimateDate <= goal.targetDate) ? 'on_pace' : 'needs_more';
    }

    return {
      goal, type: goalType(goal), status, sinking: isSinkingFund(goal), account: goal.accountId ? accounts.get(goal.accountId) ?? null : null,
      targetCents: target, savedCents: saved, spentCents: spent, progressCents: progress, remainingCents: remaining, share: target > 0 ? Math.min(1, progress / target) : 0,
      entries, contributedCents: contributed, withdrawnCents: withdrawn, spentTotalCents: spentTotal, contributionCount: contributions.length,
      averageCents: contributions.length ? Math.round(contributed / contributions.length) : 0, recentMonthlyCents: recentMonthly, monthlyPlanCents: plan,
      requiredMonthlyCents: requiredMonthly, requiredPerPaycheckCents: requiredPerPaycheck, paydaysLeft, monthsLeft,
      estimateDate, estimateBasis, pace, expectedByNowCents: expected,
    };
  });
  return sortGoals(views.map((v) => v.goal)).map((g) => views.find((v) => v.goal.id === g.id)!);
}

// ---------------------------------------------------------------- emergency fund

export const DEFAULT_ESSENTIALS: EssentialSelection = { billIds: null, includeDebts: true, categoryIds: null };

export interface EssentialLine { kind: 'bill' | 'debt' | 'category'; id: string; name: string; monthlyCents: Cents; basis: string }
export interface EssentialCosts { lines: EssentialLine[]; totalCents: Cents; billsCents: Cents; debtsCents: Cents; categoriesCents: Cents }

/** Average monthly spending in a category over the last three full months. */
export function categoryMonthlyAverage(data: FinanceData, categoryId: string, today: ISODate): Cents {
  const end = `${today.slice(0, 7)}-01`;
  const start = addMonths(end, -3);
  const total = sumCents(data.transactions.filter((t) => !t.archived && t.categoryId === categoryId && t.date >= start && t.date < end && (t.kind === 'expense' || t.kind === 'refund'))
    .map((t) => (t.kind === 'refund' ? -t.amountCents : t.amountCents)));
  return Math.max(0, Math.round(total / 3));
}

/**
 * Essential costs a month: chosen bills, required debt payments and chosen spending categories.
 * With no choice made, only what is marked essential counts; flexible spending is never added unless chosen.
 */
export function essentialCosts(data: FinanceData, selection: EssentialSelection | null | undefined, today: ISODate): EssentialCosts {
  const sel = selection ?? DEFAULT_ESSENTIALS;
  const lines: EssentialLine[] = [];
  for (const bill of data.bills.filter((b) => !b.archived && (b.status ?? 'active') === 'active')) {
    const chosen = sel.billIds ? sel.billIds.includes(bill.id) : bill.isEssential;
    if (!chosen) continue;
    // A bill that is the same payment as a debt is counted with the debts instead.
    if (sel.includeDebts && bill.coversTable === 'debts') continue;
    lines.push({ kind: 'bill', id: bill.id, name: bill.name, monthlyCents: scheduleMonthly(bill.amountCents, bill), basis: 'Bill' });
  }
  if (sel.includeDebts) {
    for (const v of debtViews(data, today).filter((x) => x.active && x.requiredCents > 0)) {
      lines.push({ kind: 'debt', id: v.debt.id, name: v.debt.name, monthlyCents: v.requiredCents, basis: 'Required payment' });
    }
  }
  for (const c of data.categories.filter((x) => !x.archived && x.kind === 'expense' && !x.parentId)) {
    const chosen = sel.categoryIds ? sel.categoryIds.includes(c.id) : Boolean(c.isEssential);
    if (!chosen) continue;
    const budget = monthlyBudgetEquivalent(c, data);
    const monthly = budget > 0 ? budget : categoryMonthlyAverage(data, c.id, today);
    if (monthly > 0) lines.push({ kind: 'category', id: c.id, name: c.name, monthlyCents: monthly, basis: budget > 0 ? 'Budget' : '3-month average' });
  }
  const by = (k: EssentialLine['kind']) => sumCents(lines.filter((l) => l.kind === k).map((l) => l.monthlyCents));
  return { lines, totalCents: sumCents(lines.map((l) => l.monthlyCents)), billsCents: by('bill'), debtsCents: by('debt'), categoriesCents: by('category') };
}

/** How many months of essential costs an amount covers (null when no essential costs are known). */
export function monthsCovered(savedCents: Cents, monthlyEssentialsCents: Cents): number | null {
  return monthlyEssentialsCents > 0 ? savedCents / monthlyEssentialsCents : null;
}

export function emergencyTarget(basis: 'fixed' | 'months', fixedCents: Cents, months: number, monthlyEssentialsCents: Cents): Cents {
  return basis === 'months' ? Math.round(monthlyEssentialsCents * months) : fixedCents;
}

// ---------------------------------------------------------------- real money behind goals

export interface SavingsAccountFunding {
  account: Account;
  balanceCents: Cents;
  /** Given to goals (any status but archived). */
  assignedCents: Cents;
  /** In the account but not given to any goal. */
  unassignedCents: Cents;
  /** Goals hold more than the account has: shown as a difference to look at, never hidden. */
  overCents: Cents;
  goals: Goal[];
}

/**
 * The real money behind goals, per account. Goals only divide what is in an account; they are not
 * extra money. When goals add up to more than the account holds the gap is flagged.
 */
export function savingsFunding(data: FinanceData): { accounts: SavingsAccountFunding[]; unlinkedGoals: Goal[]; unlinkedCents: Cents; overCents: Cents; realCents: Cents; assignedCents: Cents } {
  const goals = data.goals.filter((g) => !g.archived);
  const transactions = data.transactions.filter((t) => !t.archived);
  const ids = new Set(goals.map((g) => g.accountId).filter(Boolean) as string[]);
  const savingsAccounts = data.accounts.filter((a) => !a.archived && !isLiability(a) && (ids.has(a.id) || a.type === 'savings' || a.purpose === 'emergency' || a.purpose === 'goal' || a.purpose === 'savings'));
  const accounts = savingsAccounts.map((account) => {
    const own = goals.filter((g) => g.accountId === account.id);
    const balance = hasKnownBalance(account) ? currentBalance(account, transactions) : 0;
    const assigned = sumCents(own.map((g) => g.savedCents));
    return { account, balanceCents: balance, assignedCents: assigned, unassignedCents: Math.max(0, balance - assigned), overCents: Math.max(0, assigned - balance), goals: own };
  });
  const unlinked = goals.filter((g) => !g.accountId || !savingsAccounts.some((a) => a.id === g.accountId));
  return {
    accounts, unlinkedGoals: unlinked, unlinkedCents: sumCents(unlinked.map((g) => g.savedCents)),
    overCents: sumCents(accounts.map((a) => a.overCents)), realCents: sumCents(accounts.map((a) => a.balanceCents)), assignedCents: sumCents(accounts.map((a) => a.assignedCents)),
  };
}

// ---------------------------------------------------------------- overview

export function savingsOverview(views: GoalView[]) {
  const open = views.filter((v) => v.status !== 'completed');
  return {
    count: views.length,
    savedCents: sumCents(views.map((v) => v.savedCents)),
    targetCents: sumCents(open.map((v) => v.targetCents)),
    remainingCents: sumCents(open.filter((v) => v.status === 'active').map((v) => v.remainingCents)),
    monthlyPlanCents: sumCents(views.filter((v) => v.status === 'active').map((v) => v.monthlyPlanCents)),
    contributedCents: sumCents(views.map((v) => v.contributedCents)),
    withdrawnCents: sumCents(views.map((v) => v.withdrawnCents)),
    reached: views.filter((v) => v.status === 'completed' || v.pace === 'reached').length,
    /** The goal to focus on: the first active goal that still needs money. */
    focus: views.find((v) => v.status === 'active' && v.remainingCents > 0) ?? null,
  };
}

// ---------------------------------------------------------------- history

/** Saved at the end of each of the last `months` months (from the entries), oldest first. */
export function growthSeries(goals: Goal[], entries: GoalContribution[], today: ISODate, months = 12): Array<{ month: string; savedCents: Cents }> {
  const ids = new Set(goals.map((g) => g.id));
  const own = entries.filter((e) => !e.archived && ids.has(e.goalId));
  const now = sumCents(goals.map((g) => g.savedCents));
  const out: Array<{ month: string; savedCents: Cents }> = [];
  for (let i = months - 1; i >= 0; i--) {
    const first = addMonths(`${today.slice(0, 7)}-01`, -i);
    const end = addDays(addMonths(first, 1), -1);
    const after = sumCents(own.filter((e) => e.date > end).map(entryEffect));
    out.push({ month: first.slice(0, 7), savedCents: Math.max(0, now - after) });
  }
  return out;
}

/** Money in and out of goals on each day of a month. */
export function entriesByDay(entries: GoalContribution[], month: string): Map<ISODate, { inCents: Cents; outCents: Cents; count: number }> {
  const map = new Map<ISODate, { inCents: Cents; outCents: Cents; count: number }>();
  for (const e of entries) {
    if (e.archived || e.date.slice(0, 7) !== month) continue;
    const day = map.get(e.date) ?? { inCents: 0, outCents: 0, count: 0 };
    const effect = entryEffect(e);
    if (effect >= 0) day.inCents += effect;
    else day.outCents += -effect;
    day.count += 1;
    map.set(e.date, day);
  }
  return map;
}

// ---------------------------------------------------------------- milestones

export interface GoalMilestoneState { milestone: GoalMilestone; reached: boolean; currentCents: Cents; thresholdCents: Cents; share: number }

/** Progress toward each milestone. Money spent on what a goal was for still counts. */
export function goalMilestoneStates(milestones: GoalMilestone[], views: GoalView[]): GoalMilestoneState[] {
  return milestones.filter((m) => !m.archived && m.enabled).map((m) => {
    const scope = m.goalId ? views.filter((v) => v.goal.id === m.goalId) : views;
    const current = sumCents(scope.map((v) => v.progressCents));
    const target = sumCents(scope.map((v) => v.targetCents));
    const threshold = m.kind === 'amount' ? m.amountCents ?? 0 : m.kind === 'percent' ? Math.round((target * (m.percentBps ?? 0)) / 10_000) : target;
    const reachedNow = threshold > 0 && current >= threshold && (m.kind !== 'completed' || scope.every((v) => v.remainingCents === 0 || v.status === 'completed'));
    return { milestone: m, reached: Boolean(m.achievedAt) || reachedNow, currentCents: current, thresholdCents: threshold, share: threshold > 0 ? Math.min(1, current / threshold) : 0 };
  }).sort((a, b) => Number(a.reached) - Number(b.reached) || b.share - a.share);
}

export function suggestedGoalMilestones(goal: Goal | null): Array<Pick<GoalMilestone, 'kind' | 'label' | 'percentBps' | 'amountCents' | 'goalId'>> {
  const name = goal ? goal.name : 'all savings';
  const pct = (p: number) => ({ kind: 'percent' as const, label: `${p}% of ${name}`, percentBps: p * 100, amountCents: null, goalId: goal?.id ?? null });
  return [pct(25), pct(50), pct(75), { kind: 'completed', label: goal ? `${goal.name} reached` : 'Every goal reached', percentBps: null, amountCents: null, goalId: goal?.id ?? null }];
}

// ---------------------------------------------------------------- challenges

export interface ChallengePreset { id: string; kind: SavingsChallenge['kind']; name: string; slotCount: number; startCents: Cents; incrementCents: Cents; frequency: SavingsChallenge['frequency']; roundToCents?: Cents; hint: string }

/** Starting points only; every number can be changed before the challenge starts. */
export const CHALLENGE_PRESETS: ChallengePreset[] = [
  { id: 'env100', kind: 'envelopes', name: '100-envelope challenge', slotCount: 100, startCents: 200, incrementCents: 200, frequency: 'any', hint: 'Envelopes from $2 to $200 in steps of $2. Fill them in any order.' },
  { id: 'env50', kind: 'envelopes', name: '50-envelope challenge', slotCount: 50, startCents: 100, incrementCents: 100, frequency: 'any', hint: 'Envelopes from $1 to $50. Fill them in any order.' },
  { id: 'weeks52', kind: 'weeks52', name: '52-week challenge', slotCount: 52, startCents: 100, incrementCents: 100, frequency: 'weekly', hint: 'Week 1 is $1, week 2 is $2, and so on. Weeks can be done in any order.' },
  { id: 'monthly', kind: 'monthly', name: 'Monthly challenge', slotCount: 12, startCents: 5_000, incrementCents: 0, frequency: 'monthly', hint: 'The same amount each month for a year. Change the amount to suit you.' },
  { id: 'no_spend', kind: 'no_spend', name: 'No-spend savings', slotCount: 30, startCents: 500, incrementCents: 0, frequency: 'daily', hint: 'Each day you choose not to spend, save a set amount.' },
  { id: 'round_up', kind: 'round_up', name: 'Round-ups', slotCount: 0, startCents: 0, incrementCents: 0, frequency: 'any', roundToCents: 100, hint: 'Round each purchase up to the next dollar and save the difference.' },
  { id: 'custom', kind: 'custom', name: 'My challenge', slotCount: 10, startCents: 1_000, incrementCents: 0, frequency: 'any', hint: 'Your own number of steps and amounts.' },
];

export function slotAmount(ch: Pick<SavingsChallenge, 'startCents' | 'incrementCents'>, slot: number): Cents {
  return ch.startCents + ch.incrementCents * (slot - 1);
}

/** n × start + increment × n(n−1)/2. */
export function challengeTotal(ch: Pick<SavingsChallenge, 'slotCount' | 'startCents' | 'incrementCents'>): Cents {
  const n = ch.slotCount;
  return n * ch.startCents + (ch.incrementCents * n * (n - 1)) / 2;
}

export const SLOT_NOUN: Record<SavingsChallenge['kind'], string> = { envelopes: 'Envelope', weeks52: 'Week', monthly: 'Month', no_spend: 'Day', round_up: 'Round-up', custom: 'Step' };

export interface ChallengeView {
  challenge: SavingsChallenge;
  /**
   * Each slot: its amount, what has gone into it so far (a slot can be filled gradually), the
   * entries that filled it, and `entry` (the last of them) once it is full.
   */
  slots: Array<{ slot: number; amountCents: Cents; fundedCents: Cents; entries: ChallengeEntry[]; entry: ChallengeEntry | null }>;
  entries: ChallengeEntry[];
  totalCents: Cents | null;
  savedCents: Cents;
  doneCount: number;
  share: number;
  /** Slots that would be done by today at the chosen pace (null when any pace is fine). */
  expectedByNow: number | null;
}

export function challengeViews(data: FinanceData, today: ISODate): ChallengeView[] {
  return data.savingsChallenges.filter((c) => !c.archived).map((challenge) => {
    const entries = data.challengeEntries.filter((e) => !e.archived && e.challengeId === challenge.id).sort((a, b) => b.date.localeCompare(a.date));
    const bySlot = new Map<number, ChallengeEntry[]>();
    for (const e of [...entries].reverse()) if (e.slot != null) bySlot.set(e.slot, [...(bySlot.get(e.slot) ?? []), e]);
    const slots = Array.from({ length: challenge.slotCount }, (_, i) => {
      const amount = slotAmount(challenge, i + 1);
      const list = bySlot.get(i + 1) ?? [];
      const funded = sumCents(list.map((e) => e.amountCents));
      return { slot: i + 1, amountCents: amount, fundedCents: funded, entries: list, entry: funded >= amount && list.length ? list[list.length - 1] : null };
    });
    const total = challenge.slotCount > 0 ? challengeTotal(challenge) : null;
    const saved = sumCents(entries.map((e) => e.amountCents));
    const done = challenge.slotCount > 0 ? slots.filter((s) => s.entry).length : entries.length;
    const step = { any: 0, daily: 1, weekly: 7, biweekly: 14, monthly: 30.44 }[challenge.frequency];
    const expected = step && challenge.slotCount ? Math.min(challenge.slotCount, Math.max(0, Math.floor(daysBetween(challenge.startDate, today) / step) + 1)) : null;
    return { challenge, slots, entries, totalCents: total, savedCents: saved, doneCount: done, share: total ? Math.min(1, saved / total) : 0, expectedByNow: expected };
  });
}

/** Purchases since the challenge started that can be rounded up (each only once). */
export function roundUpCandidates(data: FinanceData, ch: SavingsChallenge): Array<{ transaction: Transaction; roundUpCents: Cents }> {
  const step = ch.roundToCents && ch.roundToCents > 0 ? ch.roundToCents : 100;
  const used = new Set(data.challengeEntries.filter((e) => !e.archived && e.challengeId === ch.id).flatMap((e) => e.transactionIds ?? []));
  return data.transactions
    .filter((t) => !t.archived && t.kind === 'expense' && t.date >= ch.startDate && !used.has(t.id) && t.amountCents % step !== 0)
    .map((t) => ({ transaction: t, roundUpCents: step - (t.amountCents % step) }))
    .sort((a, b) => a.transaction.date.localeCompare(b.transaction.date));
}

/** Days in a range with no spending recorded (a hint for no-spend challenges; you decide what counts). */
export function daysWithoutSpending(data: FinanceData, from: ISODate, to: ISODate): ISODate[] {
  const spent = new Set(data.transactions.filter((t) => !t.archived && t.kind === 'expense' && t.date >= from && t.date <= to).map((t) => t.date));
  const days: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!spent.has(d)) days.push(d);
  return days;
}

// ---------------------------------------------------------------- savings rules

export interface RuleAmount { rule: SavingsRule; goal: Goal; amountCents: Cents; label: string }

/** What each rule asks of a paycheck (before goals that are reached are skipped). */
export function ruleAmounts(data: FinanceData, paycheckCents: Cents, incomeSourceId: string | null, money: (c: Cents) => string = (c) => `$${(c / 100).toFixed(2)}`): RuleAmount[] {
  const goals = new Map(data.goals.map((g) => [g.id, g]));
  return data.savingsRules
    .filter((r) => !r.archived && r.enabled && (!r.incomeSourceId || r.incomeSourceId === incomeSourceId))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .flatMap((rule) => {
      const goal = goals.get(rule.goalId);
      if (!goal || !isLiveGoal(goal)) return [];
      const amount = rule.kind === 'percent' ? Math.round((paycheckCents * (rule.percentBps ?? 0)) / 10_000) : rule.amountCents ?? 0;
      const label = rule.kind === 'percent' ? `${((rule.percentBps ?? 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% of each paycheck` : `${money(rule.amountCents ?? 0)} from each paycheck`;
      return amount > 0 ? [{ rule, goal, amountCents: amount, label }] : [];
    });
}

/**
 * One goal at a time: the money for savings goes to the first goal (in your order) until it is
 * reached, then to the next. Returns how much each goal gets.
 */
export function oneAtATime(pool: Cents, goals: Array<{ id: string; remainingCents: Cents }>): Map<string, Cents> {
  const out = new Map<string, Cents>();
  let left = pool;
  for (const g of goals) {
    if (left <= 0) break;
    const amount = Math.min(left, g.remainingCents);
    if (amount > 0) { out.set(g.id, amount); left -= amount; }
  }
  return out;
}

// ---------------------------------------------------------------- simulator

export interface SavingsSimInput {
  startCents: Cents;
  targetCents: Cents;
  contributionCents: Cents;
  frequency: ContributionFrequency;
  /** For "each paycheck": paychecks a year (26 by default). */
  paychecksPerYear?: number;
  start: ISODate;
  targetDate?: ISODate | null;
  lumps: Array<{ date: ISODate; amountCents: Cents; label?: string }>;
  /** No contributions between these dates (inclusive). */
  pauses: Array<{ from: ISODate; to: ISODate }>;
}

export interface SavingsSimResult {
  completionDate: ISODate | null;
  contributions: number;
  contributedCents: Cents;
  /** Each contribution needed to reach the target by its date (null without a date). */
  requiredPerContributionCents: Cents | null;
  timeline: Array<{ month: string; savedCents: Cents }>;
  /** Saved by the target date. */
  atTargetDateCents: Cents | null;
}

/** Contribution dates from `start` up to `end`. */
export function contributionDates(frequency: ContributionFrequency, start: ISODate, end: ISODate, paychecksPerYearValue = 26, limit = 3_000): ISODate[] {
  const perYear = frequency === 'per_paycheck' ? paychecksPerYearValue : PER_YEAR[frequency];
  const out: ISODate[] = [];
  if (perYear >= 52) for (let d = start; d <= end && out.length < limit; d = addDays(d, 7)) out.push(d);
  else if (perYear >= 26) for (let d = start; d <= end && out.length < limit; d = addDays(d, 14)) out.push(d);
  else if (perYear >= 24) {
    for (let m = `${start.slice(0, 7)}-01`; m <= end && out.length < limit; m = addMonths(m, 1)) {
      for (const day of [m, addDays(m, 14)]) if (day >= start && day <= end) out.push(day);
    }
  } else {
    const step = perYear >= 12 ? 1 : perYear >= 4 ? 3 : 12;
    for (let i = 0; out.length < limit; i++) {
      const d = addMonths(start, i * step);
      if (d > end) break;
      out.push(d);
    }
  }
  return out;
}

const paused = (date: ISODate, pauses: SavingsSimInput['pauses']) => pauses.some((p) => p.from && p.to && date >= p.from && date <= p.to);

/** A hypothetical: nothing here changes a goal or records money. */
export function simulateSavings(input: SavingsSimInput): SavingsSimResult {
  const horizon = addMonths(input.start, 12 * 50);
  const dates = input.contributionCents > 0 ? contributionDates(input.frequency, input.start, horizon, input.paychecksPerYear).filter((d) => !paused(d, input.pauses)) : [];
  const lumps = input.lumps.filter((l) => l.amountCents > 0 && l.date >= input.start).sort((a, b) => a.date.localeCompare(b.date));
  const events = [...dates.map((d) => ({ date: d, amount: input.contributionCents, regular: true })), ...lumps.map((l) => ({ date: l.date, amount: l.amountCents, regular: false }))]
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.regular) - Number(b.regular));
  let saved = input.startCents;
  let completion: ISODate | null = input.targetCents > 0 && saved >= input.targetCents ? input.start : null;
  let atTarget: Cents | null = input.targetDate ? saved : null;
  let count = 0;
  let contributed = 0;
  const monthEnd = new Map<string, Cents>([[input.start.slice(0, 7), saved]]);
  for (const e of events) {
    // Stop once the target is reached and the target date (if any) has passed.
    if (completion && (!input.targetDate || e.date > input.targetDate)) break;
    saved += e.amount;
    if (e.regular) { count += 1; contributed += e.amount; }
    monthEnd.set(e.date.slice(0, 7), saved);
    if (input.targetDate && e.date <= input.targetDate) atTarget = saved;
    if (!completion && input.targetCents > 0 && saved >= input.targetCents) completion = e.date;
  }

  let required: Cents | null = null;
  if (input.targetDate) {
    const before = contributionDates(input.frequency, input.start, input.targetDate, input.paychecksPerYear).filter((d) => !paused(d, input.pauses));
    const lumpsBefore = sumCents(lumps.filter((l) => l.date <= input.targetDate!).map((l) => l.amountCents));
    const need = Math.max(0, input.targetCents - input.startCents - lumpsBefore);
    required = need === 0 ? 0 : before.length ? Math.ceil(need / before.length) : need;
  }

  const endMonth = (completion ?? input.targetDate ?? addMonths(input.start, 24)).slice(0, 7);
  const timeline: Array<{ month: string; savedCents: Cents }> = [];
  let last = input.startCents;
  for (let m = `${input.start.slice(0, 7)}-01`, i = 0; m.slice(0, 7) <= endMonth && i < 600; m = addMonths(m, 1), i++) {
    last = monthEnd.get(m.slice(0, 7)) ?? last;
    timeline.push({ month: m.slice(0, 7), savedCents: last });
  }
  return { completionDate: completion, contributions: count, contributedCents: contributed, requiredPerContributionCents: required, timeline, atTargetDateCents: atTarget };
}
