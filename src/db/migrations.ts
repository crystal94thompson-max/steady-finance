import type { Transaction as DexieTransaction } from 'dexie';
import { createId, nowISO } from '../lib/ids';

/**
 * Version 2 → 3: accounts move from "last confirmed balance + entries since" to a
 * transaction-based ledger (opening balance + every cleared entry since the opening date).
 *
 * The opening balance is chosen so that every account shows exactly the same balance after
 * the upgrade as before it. A balance snapshot records that figure, so the history starts here.
 * Old account types are renamed (loan → personal loan, other → custom).
 */
type OldAccount = Record<string, unknown> & {
  id: string; type: string; createdAt: string; archived: number; isDemo: number;
  balanceCents?: number; balanceAsOf?: string | null; balanceUpdatedAt?: string | null; name?: string;
};
type Tx = { id: string; date: string; createdAt: string; amountCents: number; kind: string; status: string; archived: number; accountId?: string | null; transferAccountId?: string | null };

const OLD_LIABILITIES = new Set(['credit_card', 'loan', 'line_of_credit']);
const TYPE_RENAMES: Record<string, string> = { loan: 'personal_loan', other: 'custom' };
const DEFAULT_PURPOSE: Record<string, string> = { checking: 'spending', cash: 'spending', savings: 'savings', credit_card: 'spending', loan: 'debt', line_of_credit: 'debt', investment: 'long_term', other: 'other' };

function heldEffect(tx: Tx, id: string): number {
  let held = 0;
  if (tx.accountId === id) held += tx.kind === 'income' ? tx.amountCents : -tx.amountCents;
  if (tx.kind === 'transfer' && tx.transferAccountId === id) held += tx.amountCents;
  return held;
}

/** Exported for tests: the opening balance and date that keep an account's balance unchanged. */
export function openingFor(account: OldAccount, transactions: Tx[]): { openingBalanceCents: number; openingDate: string; balance: number } {
  const sign = OLD_LIABILITIES.has(account.type) ? -1 : 1;
  const anchorTime = account.balanceUpdatedAt ?? account.createdAt;
  const anchorDate = account.balanceAsOf ?? anchorTime.slice(0, 10);
  const touching = transactions.filter((t) => !t.archived && t.status === 'cleared' && (t.accountId === account.id || t.transferAccountId === account.id));
  // Version 2 rule: stored balance + cleared entries created after the anchor and dated on/after it.
  let balance = account.balanceCents ?? 0;
  for (const t of touching) if (t.createdAt > anchorTime && t.date >= anchorDate) balance += sign * heldEffect(t, account.id);
  // Version 3 rule: opening + every cleared entry dated on/after the opening date.
  let since = 0;
  for (const t of touching) if (t.date >= anchorDate) since += sign * heldEffect(t, account.id);
  return { openingBalanceCents: balance - since, openingDate: anchorDate, balance };
}

export async function migrateToTransactionLedger(tx: DexieTransaction): Promise<void> {
  const transactions = (await tx.table('transactions').toArray()) as Tx[];
  const accounts = (await tx.table('accounts').toArray()) as OldAccount[];
  const sorted = [...accounts].sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  const now = nowISO();
  for (const account of accounts) {
    const { openingBalanceCents, openingDate, balance } = openingFor(account, transactions);
    const next: Record<string, unknown> = {
      ...account,
      type: TYPE_RENAMES[account.type] ?? account.type,
      openingBalanceCents,
      openingDate,
      balanceAsOf: openingDate,
      purpose: DEFAULT_PURPOSE[account.type] ?? 'other',
      sortOrder: sorted.indexOf(account),
      excludeFromAvailable: false,
      hideBalance: false,
      draft: false,
    };
    delete next.balanceCents;
    delete next.balanceUpdatedAt;
    await tx.table('accounts').put(next);
    await tx.table('balanceSnapshots').add({
      id: createId(), accountId: account.id, date: now.slice(0, 10), balanceCents: balance, source: 'migration',
      createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: account.isDemo ?? 0,
    });
  }
}

/**
 * Version 3 → 4: bills get the new optional fields, and every past payment is attached to an
 * occurrence (one per bill and due date) so payment history keeps working. A bill's due date
 * was "the next unpaid due date"; it becomes the first date of its schedule, which gives the
 * same upcoming dates.
 */
export async function migrateToBillOccurrences(tx: DexieTransaction): Promise<void> {
  const bills = tx.table('bills');
  const amounts = new Map<string, number>();
  await bills.toCollection().modify((bill: Record<string, unknown>) => {
    amounts.set(bill.id as string, bill.amountCents as number);
    if (!bill.status) bill.status = 'active';
    if (bill.remindersEnabled === undefined) bill.remindersEnabled = true;
    if (!bill.weekendRule) bill.weekendRule = 'none';
  });
  const payments = (await tx.table('billPayments').toArray()) as Array<Record<string, unknown> & { id: string; billId: string; dueDate: string; amountCents: number; isDemo: number; archived: number; transactionId?: string | null }>;
  const occurrences = new Map<string, Record<string, unknown>>();
  const now = nowISO();
  for (const p of payments) {
    const key = `${p.billId}|${p.dueDate}`;
    let occ = occurrences.get(key);
    if (!occ) {
      occ = {
        id: createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: p.isDemo ?? 0, notes: '',
        billId: p.billId, scheduledDate: p.dueDate, dueDate: p.dueDate, amountDueCents: amounts.get(p.billId) ?? p.amountCents,
      };
      occurrences.set(key, occ);
    }
    await tx.table('billPayments').update(p.id, { occurrenceId: occ.id, createdTransaction: Boolean(p.transactionId) });
  }
  if (occurrences.size) await tx.table('billOccurrences').bulkAdd([...occurrences.values()]);
}

/**
 * Version 5: subscriptions gain auto-renew, importance and cancellation details, and each one
 * starts its price history with the price it has today. Nothing about amounts changes.
 */
export async function migrateSubscriptionsV5(tx: DexieTransaction): Promise<void> {
  const subs = tx.table('subscriptions');
  const prices: Array<Record<string, unknown>> = [];
  const now = nowISO();
  const importance: Record<string, string> = { yes: 'frequent', unsure: 'occasional', no: 'rare' };
  await subs.toCollection().modify((sub: Record<string, unknown>) => {
    if (sub.autoRenew === undefined) sub.autoRenew = true;
    if (!sub.importance && typeof sub.stillUseful === 'string') sub.importance = importance[sub.stillUseful] ?? null;
    if (sub.status === 'cancelled' && !sub.cancelledOn) sub.cancelledOn = String(sub.updatedAt ?? now).slice(0, 10);
    prices.push({
      id: createId(), createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: sub.isDemo ?? 0, notes: '',
      subscriptionId: sub.id, effectiveDate: String(sub.startDate ?? sub.createdAt ?? now).slice(0, 10), amountCents: sub.amountCents, source: 'setup',
    });
  });
  if (prices.length) await tx.table('subscriptionPrices').bulkAdd(prices);
}

/**
 * Version 6: a category's monthly budget becomes a budget with a period (monthly), and
 * categories get a sort order. Transactions are unchanged: new fields are optional.
 */
export async function migrateSpendingV6(tx: DexieTransaction): Promise<void> {
  let order = 0;
  await tx.table('categories').toCollection().modify((c: Record<string, unknown>) => {
    if (c.budgetCents === undefined) c.budgetCents = typeof c.monthlyBudgetCents === 'number' ? c.monthlyBudgetCents : null;
    if (!c.budgetPeriod) c.budgetPeriod = 'monthly';
    if (typeof c.sortOrder !== 'number') c.sortOrder = order;
    if (c.parentId === undefined) c.parentId = null;
    order += 1;
  });
}

/**
 * Version 7: income sources get a type; plans from the old paycheck-plan table become paycheck
 * records with their allocations (as reservations). The old table is left as it was.
 */
export async function migratePaycheckV7(tx: DexieTransaction): Promise<void> {
  await tx.table('incomeSources').toCollection().modify((s: Record<string, unknown>) => {
    if (!s.incomeType) s.incomeType = 'employment';
    if (s.irregular === undefined) s.irregular = false;
  });
  const plans = (await tx.table('paycheckPlans').toArray()) as Array<Record<string, unknown>>;
  for (const plan of plans) {
    const now = new Date().toISOString();
    const base = { createdAt: now, updatedAt: now, archived: plan.archived ?? 0, archivedAt: plan.archivedAt ?? null, isDemo: plan.isDemo ?? 0, notes: '' };
    const paycheckId = `pc-${String(plan.id)}`;
    await tx.table('paychecks').put({
      ...base, id: paycheckId, incomeSourceId: plan.incomeSourceId ?? null, expectedDate: plan.payDate, expectedCents: plan.amountCents ?? null,
      finalizedAt: plan.status === 'done' ? now : null, notes: String(plan.notes ?? ''),
    });
    const allocations = Array.isArray(plan.allocations) ? (plan.allocations as Array<Record<string, unknown>>) : [];
    for (const a of allocations) {
      const target = a.target as { table?: string; id?: string } | null | undefined;
      const targetType = target?.table === 'bills' ? 'bill' : target?.table === 'debts' ? 'debt' : target?.table === 'goals' ? 'goal' : 'none';
      const group = targetType === 'bill' ? 'bills' : targetType === 'debt' ? 'debts' : targetType === 'goal' ? 'savings' : 'other';
      await tx.table('paycheckAllocations').put({
        ...base, id: `pa-${String(plan.id)}-${String(a.id)}`, paycheckId, group, targetType, targetId: target?.id ?? null, dueKey: null, dueDate: null,
        label: String(a.label ?? 'Allocation'), amountCents: Number(a.amountCents) || 0, source: 'manual', settledAt: a.done ? now : null,
      });
    }
  }
}

/**
 * Version 8: debts get a status and their details; every past debt payment becomes a typed entry
 * (a due-date payment is the minimum, anything else extra) with its known interest part. The
 * balance each debt has now is kept as the first point of its balance history.
 */
export async function migrateDebtV8(tx: DexieTransaction): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const transactions = new Map(((await tx.table('transactions').toArray()) as Array<Record<string, unknown>>).map((t) => [t.id, t]));
  await tx.table('debtPayments').toCollection().modify((p: Record<string, unknown>) => {
    if (p.kind) return;
    const linked = p.transactionId ? transactions.get(p.transactionId) : undefined;
    const interest = linked && typeof linked.interestCents === 'number' ? (linked.interestCents as number) : null;
    p.kind = p.dueDate ? 'minimum' : 'extra';
    // Earlier versions lowered the balance by the principal part only.
    p.effectCents = -((p.amountCents as number) - (interest ?? 0));
    p.interestCents = interest;
    p.principalCents = interest === null ? null : (p.amountCents as number) - interest;
    p.feeCents = interest === null ? null : 0;
    p.installmentId = null;
    p.reconciledAt = null;
    // Earlier versions created the transaction for each debt payment (bills link their own).
    p.createdTransaction = Boolean(linked && linked.linkedTable === 'debts');
  });
  const debts = (await tx.table('debts').toArray()) as Array<Record<string, unknown>>;
  for (const d of debts) {
    await tx.table('debts').update(d.id as string, { status: d.status ?? ((d.balanceCents as number) > 0 ? 'active' : 'paid_off'), autopay: d.autopay ?? false });
    const now = new Date().toISOString();
    await tx.table('debtBalances').put({
      id: `db-${String(d.id)}`, createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: d.isDemo ?? 0, notes: '',
      debtId: d.id, date: today, balanceCents: d.balanceCents, creditLimitCents: null, source: 'migration',
    });
    if (typeof d.aprBps === 'number') {
      await tx.table('debtRateChanges').put({
        id: `dr-${String(d.id)}`, createdAt: now, updatedAt: now, archived: 0, archivedAt: null, isDemo: d.isDemo ?? 0, notes: '',
        debtId: d.id, date: today, aprBps: d.aprBps, kind: 'standard',
      });
    }
  }
}

/**
 * Version 9: goals get a status, a contribution plan, an order and their sinking-fund and emergency
 * details; every earlier contribution becomes a typed entry. 'Planned expense' goals become sinking
 * funds and 'other' becomes custom. Nothing is removed.
 */
export async function migrateSavingsV9(tx: DexieTransaction): Promise<void> {
  const goals = (await tx.table('goals').toArray()) as Array<Record<string, unknown>>;
  const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const sorted = [...goals].sort((a, b) => (order[String(a.priority)] ?? 1) - (order[String(b.priority)] ?? 1) || String(a.targetDate ?? '9999').localeCompare(String(b.targetDate ?? '9999')));
  for (const [i, g] of sorted.entries()) {
    const type = String(g.goalType ?? 'other');
    const sinking = type === 'sinking_fund';
    const saved = Number(g.savedCents) || 0;
    const target = Number(g.targetCents) || 0;
    const monthly = typeof g.monthlyContributionCents === 'number' ? (g.monthlyContributionCents as number) : null;
    await tx.table('goals').update(g.id as string, {
      goalType: sinking || type === 'other' ? 'custom' : type,
      sinkingFund: g.sinkingFund ?? sinking,
      repeatsYearly: g.repeatsYearly ?? false,
      status: g.status ?? (target > 0 && saved >= target ? 'completed' : 'active'),
      completedAt: g.completedAt ?? null,
      contributionCents: g.contributionCents ?? monthly,
      contributionFrequency: g.contributionFrequency ?? (monthly ? 'monthly' : null),
      incomeSourceId: g.incomeSourceId ?? null,
      sortOrder: typeof g.sortOrder === 'number' ? g.sortOrder : i,
      startingCents: typeof g.startingCents === 'number' ? g.startingCents : null,
      spentCents: g.spentCents ?? 0,
      cycle: g.cycle ?? 1,
      cycles: g.cycles ?? [],
      emergencyBasis: g.emergencyBasis ?? (type === 'emergency' ? 'fixed' : null),
    });
  }
  await tx.table('goalContributions').toCollection().modify((c: Record<string, unknown>) => {
    if (c.kind) return;
    c.kind = 'regular';
    c.effectCents = c.amountCents;
    c.method = c.transactionId ? 'transfer' : 'assigned';
    c.createdTransaction = Boolean(c.transactionId);
    c.cycle = 1;
  });
  // Goals saved before any contribution was recorded: what was there counts as the starting balance.
  const contributions = (await tx.table('goalContributions').toArray()) as Array<Record<string, unknown>>;
  for (const g of goals) {
    if (typeof g.startingCents === 'number') continue;
    const added = contributions.filter((c) => c.goalId === g.id && !c.archived).reduce((sum, c) => sum + (Number(c.effectCents) || 0), 0);
    await tx.table('goals').update(g.id as string, { startingCents: Math.max(0, (Number(g.savedCents) || 0) - added) });
  }
}
