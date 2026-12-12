// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Account, Category, Transaction } from '../db/types';
import type { AgendaItem } from './agenda';
import { safeToSpend, spendingBreakdown } from './dashboard';

const base = { createdAt: '', updatedAt: '', archived: 0 as const, archivedAt: null, isDemo: 0 as const };
const account = (type: Account['type'], balanceCents: number, archived: 0 | 1 = 0): Account => ({ ...base, id: `${type}-${balanceCents}`, name: type, type, balanceCents, includeInNetWorth: true, archived });
const item = (kind: AgendaItem['kind'], date: string, amountCents: number | null): AgendaItem => ({
  key: `${kind}-${date}-${amountCents}`, date, kind, title: kind, amountCents, status: 'upcoming', required: true, sourceTable: 'x', sourceId: 'x',
});
const category = (id: string, name: string): Category => ({ ...base, id, name, kind: 'expense' });
const expense = (categoryId: string | null, amountCents: number, date = '2026-12-05'): Transaction => ({
  ...base, id: `${categoryId}-${amountCents}-${date}`, date, description: 'x', amountCents, kind: 'expense', categoryId, status: 'cleared',
});

describe('safeToSpend', () => {
  it('counts only checking and cash as available', () => {
    const result = safeToSpend([account('checking', 100_000), account('cash', 5_000), account('savings', 900_000), account('credit_card', 40_000), account('checking', 77_000, 1)], [], '2026-12-12');
    expect(result.availableCents).toBe(105_000);
  });
  it('sets aside obligations due before the next payday, including autopay and overdue', () => {
    const agenda = [
      item('income', '2026-12-20', 200_000),
      item('bill', '2026-12-10', 4_500), // overdue
      item('bill', '2026-12-15', 120_000),
      item('subscription', '2026-12-19', 1_549),
      item('debt', '2026-12-20', 9_000), // due on payday: not counted
      item('reminder', '2026-12-14', null),
    ];
    const result = safeToSpend([account('checking', 200_000)], agenda, '2026-12-12');
    expect(result.untilDate).toBe('2026-12-19');
    expect(result.hasPayday).toBe(true);
    expect(result.committedCents).toBe(4_500 + 120_000 + 1_549);
    expect(result.obligationCount).toBe(3);
    expect(result.safeCents).toBe(200_000 - 126_049);
  });
  it('falls back to a 14 day window without a payday and can be negative', () => {
    const result = safeToSpend([account('checking', 10_000)], [item('bill', '2026-12-20', 50_000), item('bill', '2027-01-20', 99_999)], '2026-12-12');
    expect(result.hasPayday).toBe(false);
    expect(result.untilDate).toBe('2026-12-26');
    expect(result.safeCents).toBe(-40_000);
  });
});

describe('spendingBreakdown', () => {
  const categories = [category('h', 'Housing'), category('d', 'Debt'), category('t', 'Transportation'), category('f', 'Fun'), category('g', 'Groceries')];
  it('groups by category, largest first, and folds the rest into Other', () => {
    const result = spendingBreakdown(
      [expense('h', 44_000), expense('d', 24_000), expense('t', 18_000), expense('f', 9_000), expense('g', 3_000), expense(null, 2_000)],
      categories, '2026-12-12',
    );
    expect(result.totalCents).toBe(100_000);
    expect(result.slices.map((s) => s.name)).toEqual(['Housing', 'Debt', 'Transportation', 'Other']);
    expect(result.slices[3].cents).toBe(14_000);
    expect(result.slices.reduce((n, s) => n + s.share, 0)).toBeCloseTo(1);
  });
  it('ignores income, other months and archived records', () => {
    const income: Transaction = { ...expense('h', 500_000), kind: 'income' };
    const result = spendingBreakdown([income, expense('h', 1_000, '2026-11-30'), { ...expense('h', 2_000), archived: 1 }, expense('h', 3_000)], categories, '2026-12-12');
    expect(result.totalCents).toBe(3_000);
  });
  it('returns an empty breakdown when nothing was spent', () => {
    expect(spendingBreakdown([], categories, '2026-12-12')).toEqual({ totalCents: 0, slices: [] });
  });
});
