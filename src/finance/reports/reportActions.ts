import { logActivity } from '../../db/activity';
import { db } from '../../db/database';
import { buildRecord } from '../../db/repository';
import type { ReportConfig } from '../../db/settings';
import type { Category, HabitEntry, HabitId, IncomeNature, InsightState, InsightStatus, MonthlyReview, ReportSnapshot, ReportView, ReviewStepId, Transaction } from '../../db/types';
import { addMonths, isValidISODate, type ISODate } from '../../lib/dates';
import type { Cents } from '../../lib/money';
import { actionTables, change, insert, type UndoInfo } from '../actions';
import { loadFinanceData } from '../data';
import type { Insight } from './insights';
import { REVIEW_STEPS, buildSnapshot, reviewSummary } from './review';

type Created = UndoInfo['created'];
type Previous = UndoInfo['previous'];

function tx<T>(fn: (created: Created, previous: Previous) => Promise<T>): Promise<T> {
  return db.transaction('rw', actionTables(), async () => fn([], []));
}

const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

export interface SummaryContext { today: ISODate; weekStartsOn: 0 | 1; warnAtBps: number }

// ---------------------------------------------------------------- income type

/** Marks money in as earned income, a reimbursement, borrowed money, a gift or other. */
export async function setIncomeType(transactionId: string, nature: IncomeNature): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const t = await db.transactions.get(transactionId) as Transaction | undefined;
    if (!t || t.archived) throw new Error('That transaction no longer exists.');
    if (t.kind !== 'income') throw new Error('Only money received can be marked this way.');
    await change('transactions', t, { incomeType: nature === 'earned' ? null : nature }, previous);
    await logActivity({ action: 'update', table: 'transactions', recordId: t.id, label: `Marked ${t.description} as ${nature}` });
    return { label: `Marked ${t.description}`, created, previous };
  });
}

// ---------------------------------------------------------------- monthly review

export interface ReviewPatch {
  step?: number;
  done?: ReviewStepId[];
  stepNotes?: Partial<Record<ReviewStepId, string>>;
  accomplishments?: string[];
  improvement?: string;
  reflection?: string;
}

/** Saves progress (creating the month's review the first time). A completed review is kept as it was. */
export async function saveReview(month: string, patch: ReviewPatch): Promise<MonthlyReview> {
  if (!isMonth(month)) throw new Error('Choose a month to review.');
  return tx(async (created, previous) => {
    const existing = (await db.monthlyReviews.where('month').equals(month).first()) as MonthlyReview | undefined;
    if (existing?.completedAt && !existing.archived) throw new Error('This review is complete and kept as a record.');
    const clean: ReviewPatch = {
      ...patch,
      ...(patch.done ? { done: REVIEW_STEPS.map((s) => s.id).filter((id) => patch.done!.includes(id)) } : {}),
      ...(patch.step != null ? { step: Math.max(0, Math.min(REVIEW_STEPS.length - 1, Math.round(patch.step))) } : {}),
      ...(patch.accomplishments ? { accomplishments: patch.accomplishments.map((a) => a.trim()).filter(Boolean).slice(0, 10) } : {}),
    };
    if (existing && !existing.archived) return change<MonthlyReview>('monthlyReviews', existing, clean, previous);
    if (existing) {
      // A review removed earlier is started again in its place (one per month).
      return change<MonthlyReview>('monthlyReviews', existing, { archived: 0, step: 0, done: [], stepNotes: {}, accomplishments: [], improvement: '', reflection: '', startedAt: new Date().toISOString(), completedAt: null, summary: null, ...clean } as Partial<MonthlyReview>, previous);
    }
    const review = await insert<MonthlyReview>('monthlyReviews', {
      month, step: 0, done: [], stepNotes: {}, accomplishments: [], improvement: '', reflection: '', startedAt: new Date().toISOString(), completedAt: null, summary: null, ...clean,
    }, created);
    await logActivity({ action: 'create', table: 'monthlyReviews', recordId: review.id, label: `Started the review for ${month}` });
    return review;
  });
}

/** Completes the review and keeps the month's figures with it, so the record does not change later. */
export async function completeReview(month: string, ctx: SummaryContext): Promise<MonthlyReview> {
  const data = await loadFinanceData();
  const summary = reviewSummary(data, month, ctx.today, ctx);
  return tx(async (created, previous) => {
    const review = (await db.monthlyReviews.where('month').equals(month).first()) as MonthlyReview | undefined;
    if (!review || review.archived) throw new Error('Start the review first.');
    if (review.completedAt) return review;
    const done = await change<MonthlyReview>('monthlyReviews', review, { completedAt: new Date().toISOString(), summary, done: REVIEW_STEPS.map((s) => s.id) }, previous);
    await logActivity({ action: 'update', table: 'monthlyReviews', recordId: review.id, label: `Completed the review for ${month}` });
    void created;
    return done;
  });
}

// ---------------------------------------------------------------- insights

export async function setInsightStatus(insight: Pick<Insight, 'key' | 'kind' | 'title' | 'confidence'>, status: InsightStatus, today: ISODate): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const existing = (await db.insightStates.where('insightKey').equals(insight.key).first()) as InsightState | undefined;
    if (existing) await change<InsightState>('insightStates', existing, { status, lastSeen: today, archived: 0 }, previous);
    else await insert<InsightState>('insightStates', { insightKey: insight.key, kind: insight.kind, title: insight.title, confidence: insight.confidence, status, firstSeen: today, lastSeen: today }, created);
    return { label: status === 'dismissed' ? 'Insight hidden' : 'Insight updated', created, previous };
  });
}

// ---------------------------------------------------------------- saved report layouts

export async function saveReportView(name: string, config: ReportConfig, replaceId: string | null = null): Promise<ReportView> {
  const label = name.trim();
  if (!label) throw new Error('Give the report a name.');
  return tx(async (created, previous) => {
    const all = (await db.reportViews.toArray()) as ReportView[];
    const same = all.find((v) => !v.archived && v.name.toLowerCase() === label.toLowerCase() && v.id !== replaceId);
    if (same) throw new Error(`A saved report is already called “${same.name}”.`);
    const target = replaceId ? all.find((v) => v.id === replaceId && !v.archived) : undefined;
    const stored = { ...config } as unknown as Record<string, unknown>;
    if (target) return change<ReportView>('reportViews', target, { name: label, config: stored }, previous);
    const view = await insert<ReportView>('reportViews', { name: label, config: stored }, created);
    await logActivity({ action: 'create', table: 'reportViews', recordId: view.id, label: `Saved report: ${label}` });
    return view;
  });
}

export async function deleteReportView(id: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const view = (await db.reportViews.get(id)) as ReportView | undefined;
    if (!view || view.archived) throw new Error('That saved report no longer exists.');
    await change<ReportView>('reportViews', view, { archived: 1, archivedAt: new Date().toISOString() } as Partial<ReportView>, previous);
    return { label: `Removed ${view.name}`, created, previous };
  });
}

// ---------------------------------------------------------------- budgets

/**
 * Sets a category's budget from now on, at your request. Past months keep the budget they had:
 * their month-end snapshot is saved first if it is missing.
 */
export async function applyBudgetSuggestion(categoryId: string, amountCents: Cents, ctx: SummaryContext): Promise<UndoInfo> {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter a budget greater than zero.');
  const data = await loadFinanceData();
  const months = [1, 2, 3, 4, 5, 6].map((i) => addMonths(`${ctx.today.slice(0, 7)}-01`, -i).slice(0, 7));
  const missing = months.filter((m) => !data.reportSnapshots.some((s) => !s.archived && s.month === m));
  const snaps = missing.map((m) => buildSnapshot(data, m, ctx.today, ctx));
  return tx(async (created, previous) => {
    const cat = (await db.categories.get(categoryId)) as Category | undefined;
    if (!cat || cat.archived) throw new Error('That category no longer exists.');
    for (const s of snaps) if (!(await db.reportSnapshots.where('month').equals(s.month).first())) await insert<ReportSnapshot>('reportSnapshots', s, created);
    await change<Category>('categories', cat, { budgetCents: amountCents }, previous);
    await logActivity({ action: 'update', table: 'categories', recordId: cat.id, label: `Changed the ${cat.name} budget from now on` });
    return { label: `Changed the ${cat.name} budget`, created, previous };
  });
}

// ---------------------------------------------------------------- habits

export async function markHabit(habit: HabitId, periodKey: string, date: ISODate): Promise<UndoInfo> {
  if (!isValidISODate(date)) throw new Error('Choose a date.');
  return tx(async (created, previous) => {
    const existing = (await db.habitEntries.where('[habit+periodKey]').equals([habit, periodKey]).first()) as HabitEntry | undefined;
    if (existing && !existing.archived) return { label: 'Already marked', created, previous };
    if (existing) await change<HabitEntry>('habitEntries', existing, { archived: 0, date } as Partial<HabitEntry>, previous);
    else await insert<HabitEntry>('habitEntries', { habit, periodKey, date }, created);
    return { label: 'Marked as done', created, previous };
  });
}

export async function unmarkHabit(habit: HabitId, periodKey: string): Promise<UndoInfo> {
  return tx(async (created, previous) => {
    const existing = (await db.habitEntries.where('[habit+periodKey]').equals([habit, periodKey]).first()) as HabitEntry | undefined;
    if (!existing || existing.archived) return { label: 'Not marked', created, previous };
    await change<HabitEntry>('habitEntries', existing, { archived: 1 } as Partial<HabitEntry>, previous);
    return { label: 'Unmarked', created, previous };
  });
}

// ---------------------------------------------------------------- snapshots

/**
 * Keeps month-end figures: last month's is saved once if missing and never changed after; this
 * month's is refreshed (it holds the figures so far). Older months are left as they were.
 */
export async function refreshSnapshots(ctx: SummaryContext): Promise<{ created: number; updated: number }> {
  const data = await loadFinanceData();
  const thisMonth = ctx.today.slice(0, 7);
  const lastMonth = addMonths(`${thisMonth}-01`, -1).slice(0, 7);
  const hasRecords = data.accounts.some((a) => !a.archived) || data.transactions.some((t) => !t.archived);
  if (!hasRecords) return { created: 0, updated: 0 };
  const live = [...data.accounts, ...data.transactions].filter((r) => !r.archived);
  const demoOnly = live.length > 0 && live.every((r) => r.isDemo);
  const plans = [lastMonth, thisMonth].map((m) => ({ month: m, snap: buildSnapshot(data, m, ctx.today, ctx) }));
  return tx(async (created, previous) => {
    let made = 0;
    let changed = 0;
    for (const { month, snap } of plans) {
      const existing = (await db.reportSnapshots.where('month').equals(month).first()) as ReportSnapshot | undefined;
      if (!existing) {
        // Figures worked out only from sample data are marked as sample, so clearing it removes them too.
        const record = buildRecord<ReportSnapshot>(snap, demoOnly ? 1 : 0);
        await db.reportSnapshots.add(record);
        created.push({ table: 'reportSnapshots', id: record.id });
        made++;
      } else if (month === thisMonth && !existing.archived) {
        const { takenAt: _t, ...a } = snap;
        const { takenAt: _u, ...b } = existing;
        void _t; void _u;
        if (JSON.stringify(a) !== JSON.stringify(Object.fromEntries(Object.keys(a).map((k) => [k, (b as Record<string, unknown>)[k]])))) {
          await change<ReportSnapshot>('reportSnapshots', existing, snap, previous);
          changed++;
        }
      }
    }
    return { created: made, updated: changed };
  });
}
