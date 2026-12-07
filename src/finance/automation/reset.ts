import type { AppSettings } from '../../db/settings';
import type { Account, ResetMode, ResetStepId, Transaction } from '../../db/types';
import { addDays, daysBetween, type ISODate } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { active, type FinanceData } from '../data';
import { paycheckViews, type PaycheckView } from '../income';
import { balanceAgeDays, hasKnownBalance, isSpendable } from '../ledger';
import { buildObligations, type Obligation } from '../obligations';
import { computeSafeToSpend, type SafeToSpendResult } from '../safeToSpend';
import { reviewInbox } from '../spending';
import { smartPriorities, type SmartPriority } from './priorityEngine';

/**
 * Financial reset: a guided way back after days or weeks away. It starts from today. Missed
 * routines are not owed: nothing has to be caught up before starting again, and every record and
 * accomplishment already saved stays as it is.
 */

export interface ResetStepDef {
  id: ResetStepId;
  title: string;
  /** What this step is for, in one line. */
  purpose: string;
  /** About how long it takes. */
  minutes: number;
}

export const RESET_STEPS: ResetStepDef[] = [
  { id: 'balances', title: 'Check your account balances', purpose: 'Start from what is really in your accounts today. Only everyday accounts matter for now.', minutes: 5 },
  { id: 'obligations', title: 'See what is overdue and coming up', purpose: 'Bills and payments past their date, and the ones due in the next two weeks.', minutes: 3 },
  { id: 'transactions', title: 'Add anything you have not recorded', purpose: 'Big or important ones only. Small purchases can stay unrecorded; the balances already include them.', minutes: 5 },
  { id: 'payments', title: 'Mark payments you already made', purpose: 'Bills you paid while away, so they stop showing as overdue.', minutes: 4 },
  { id: 'funds', title: 'See the money you have to work with', purpose: 'What is left after what is due before your next paycheck.', minutes: 2 },
  { id: 'allocations', title: 'Give recent paychecks a plan', purpose: 'Only paychecks from the last month. Older ones are fine as they are.', minutes: 5 },
  { id: 'next', title: 'Choose your next priority', purpose: 'One thing to do next. That is enough for today.', minutes: 1 },
];

const QUICK: ResetStepId[] = ['balances', 'obligations', 'funds', 'next'];

export function stepsFor(mode: ResetMode): ResetStepId[] {
  return mode === 'quick' ? QUICK : RESET_STEPS.map((s) => s.id);
}

export const STEP_BY_ID = new Map(RESET_STEPS.map((s) => [s.id, s]));

/** The last day anything was recorded or changed. */
export function lastActivityDate(data: FinanceData): ISODate | null {
  let last = '';
  const look = (rows: Array<{ createdAt: string; updatedAt: string; isDemo: 0 | 1 }>) => {
    for (const r of rows) if (!r.isDemo && r.updatedAt > last) last = r.updatedAt;
  };
  look(data.transactions);
  look(data.billPayments);
  look(data.reconciliations);
  look(data.balanceSnapshots.filter((b) => b.source !== 'daily'));
  look(data.goalContributions);
  look(data.debtPayments);
  look(data.paycheckAllocations);
  look(data.routineRuns);
  return last ? last.slice(0, 10) : null;
}

/** Suggest a reset after a week or more with nothing recorded (never before any records exist). */
export function resetSuggestion(data: FinanceData, today: ISODate, afterDays = 7): { gapDays: number; lastDate: ISODate } | null {
  const last = lastActivityDate(data);
  if (!last) return null;
  const gap = daysBetween(last, today);
  if (gap < afterDays) return null;
  if (data.resetSessions.some((r) => !r.archived && !r.completedAt)) return null;
  return { gapDays: gap, lastDate: last };
}

export interface ResetChecks {
  balances: Array<{ account: Account; ageDays: number | null; known: boolean }>;
  overdue: Obligation[];
  upcoming: Obligation[];
  inbox: Transaction[];
  lastEntryDate: ISODate | null;
  unpaid: Obligation[];
  safe: SafeToSpendResult;
  paychecks: PaycheckView[];
  priorities: SmartPriority[];
  /** Plain notes about information that is missing. */
  missing: string[];
  totals: { overdueCents: Cents; upcomingCents: Cents };
}

/** What each step shows, worked out from the records as they are now. */
export function resetChecks(data: FinanceData, settings: AppSettings, today: ISODate): ResetChecks {
  const accounts = active(data.accounts).filter((a) => !a.draft || isSpendable(a));
  const everyday = accounts.filter((a) => isSpendable(a));
  const obligations = buildObligations(data, today, { lookaheadDays: 14 });
  const overdue = obligations.filter((o) => o.date < today && (o.kind === 'bill' || o.kind === 'debt' || o.kind === 'reminder'));
  const upcoming = obligations.filter((o) => o.date >= today && o.date <= addDays(today, 14) && o.kind !== 'payday');
  const spending = active(data.transactions).filter((t) => t.kind === 'expense');
  const lastEntry = spending.reduce((m, t) => (t.date > m ? t.date : m), '');
  const paychecks = paycheckViews(data, addDays(today, -31), today).filter((p) => p.received && !p.finalized && p.unallocatedCents > 0);
  const missing: string[] = [];
  const unknown = everyday.filter((a) => !hasKnownBalance(a));
  if (unknown.length) missing.push(`${unknown.length} everyday ${unknown.length === 1 ? 'account has' : 'accounts have'} no balance yet.`);
  if (!data.incomeSources.some((s) => !s.archived)) missing.push('No income is set up, so "until payday" uses the end of the month.');
  const sum = (list: Obligation[]) => list.reduce((s, o) => s + (o.amountCents ?? 0), 0);
  return {
    balances: everyday.map((a) => ({ account: a, known: hasKnownBalance(a), ageDays: hasKnownBalance(a) ? balanceAgeDays(a, today) : null })),
    overdue, upcoming, inbox: reviewInbox(data.transactions), lastEntryDate: lastEntry || null,
    unpaid: overdue.filter((o) => o.kind === 'bill' || o.kind === 'debt'),
    safe: computeSafeToSpend(data, today, { weekStartsOn: settings.weekStartsOn }),
    paychecks, priorities: smartPriorities(data, settings, today), missing,
    totals: { overdueCents: sum(overdue), upcomingCents: sum(upcoming) },
  };
}
