import type { PaycheckPrefs } from '../db/settings';
import type { GoalType } from '../db/types';

/**
 * Your financial priorities, in your order. They steer the Paycheck Planner's suggestions:
 * the order groups of money are suggested in, and which savings goals come first. Bills and
 * debt payments that are due are always suggested first, and spending money always comes
 * after essentials, debt and savings, whatever the order.
 */

export type PriorityFocus = 'bills' | 'essentials' | 'savings' | 'extra_debt' | 'discretionary' | 'buffer';

export interface FinancialPriority {
  id: string;
  label: string;
  /** The part of a paycheck it is about. */
  focus: PriorityFocus;
  /** For savings priorities: the kinds of goal it stands for. */
  goalTypes?: string[];
}

export const PRIORITY_FOCUS_LABEL: Record<PriorityFocus, string> = {
  bills: 'Bills', essentials: 'Essentials', savings: 'Savings goals', extra_debt: 'Extra toward debt', discretionary: 'Spending money', buffer: 'Cushion',
};

/** A starting list for anyone; personal setup can replace it. Edit, reorder or remove freely. */
export const DEFAULT_FINANCIAL_PRIORITIES: FinancialPriority[] = [
  { id: 'bills_on_time', label: 'Pay required bills on time', focus: 'bills' },
  { id: 'emergency_fund', label: 'Maintain an emergency fund', focus: 'savings', goalTypes: ['emergency'] },
  { id: 'avoid_card_debt', label: 'Avoid increasing credit card debt', focus: 'essentials' },
  { id: 'reduce_debt', label: 'Reduce existing debt', focus: 'extra_debt' },
  { id: 'control_spending', label: 'Control unnecessary spending', focus: 'discretionary' },
  { id: 'long_term', label: 'Build long-term financial stability', focus: 'savings', goalTypes: ['retirement', 'home', 'custom'] },
];

type Group = PaycheckPrefs['priorityOrder'][number];
const ALL_GROUPS: Group[] = ['bills', 'debts', 'essentials', 'savings', 'extra_debt', 'buffer', 'discretionary'];

/**
 * The Paycheck Planner's group order from your priorities: in the order the priorities name
 * them, debt payments right after bills, anything not named after that, and spending money last.
 */
export function groupOrderFrom(priorities: FinancialPriority[]): Group[] {
  const out: Group[] = [];
  const add = (g: Group) => { if (!out.includes(g)) out.push(g); };
  for (const p of priorities) {
    if (p.focus === 'discretionary') continue;
    add(p.focus);
    if (p.focus === 'bills') add('debts');
  }
  for (const g of ALL_GROUPS) if (g !== 'discretionary') add(g);
  add('discretionary');
  // Required debt payments never wait behind savings: keep them right after bills.
  const rest = out.filter((g) => g !== 'bills' && g !== 'debts');
  return ['bills', 'debts', ...rest];
}

/** Goal kinds in priority order (a goal of a kind not listed comes after). */
export function goalTypeOrderFrom(priorities: FinancialPriority[]): string[] {
  const out: string[] = [];
  for (const p of priorities) for (const t of p.goalTypes ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

/** Where a goal sits in the priority order (lower first). */
export function goalRank(goalType: GoalType | string, order: string[] | undefined): number {
  if (!order?.length) return 0;
  const i = order.indexOf(goalType);
  return i < 0 ? order.length : i;
}

/** The planner settings your priorities imply (written together whenever priorities change). */
export function paycheckPrefsFrom(priorities: FinancialPriority[]): Pick<PaycheckPrefs, 'priorityOrder' | 'goalTypeOrder'> {
  return { priorityOrder: groupOrderFrom(priorities), goalTypeOrder: goalTypeOrderFrom(priorities) };
}

/** Clean up a list (from a file or old settings): labels trimmed, ids unique, focus valid. */
export function normalizePriorities(list: unknown): FinancialPriority[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const focuses = Object.keys(PRIORITY_FOCUS_LABEL);
  const out: FinancialPriority[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    if (!label) continue;
    let id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    const focus = (focuses.includes(r.focus as string) ? r.focus : 'savings') as PriorityFocus;
    const goalTypes = Array.isArray(r.goalTypes) ? r.goalTypes.filter((t): t is string => typeof t === 'string') : undefined;
    out.push({ id, label: label.slice(0, 120), focus, ...(goalTypes?.length ? { goalTypes } : {}) });
  }
  return out;
}
