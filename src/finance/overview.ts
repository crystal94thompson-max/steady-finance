import { occurrencesBetween } from '../lib/recurrence';
import { isContributionEntry, isLiveGoal, monthlyPlanCents } from './savingsMath';
import { sumCents, type Cents } from '../lib/money';
import { coveredKeys, recurringItems } from './recurring';
import { incomeSchedule, paycheckTransaction } from './income';
import { active, type FinanceData } from './data';
import { availableBalance, creditAvailable, currentBalance, everydaySpendingAmount, hasKnownBalance, isIncomeReceived, isSpendable, SAVINGS_ACCOUNT_TYPES, isLiability } from './ledger';
import { inMonth, monthRange, type MonthKey } from './period';

export interface AccountBalance {
  id: string;
  name: string;
  type: import('../db/types').Account['type'];
  balanceCents: Cents;
  /** Balance less pending items (assets only). */
  availableCents: Cents;
  creditAvailableCents: Cents | null;
  balanceKnown: boolean;
  balanceAsOf: string | null;
  hideBalance: boolean;
  liability: boolean;
  spendable: boolean;
  isDemo: boolean;
}

export interface MonthlyOverview {
  month: MonthKey;
  accounts: AccountBalance[];
  /** Cash you can spend now: spendable accounts less pending items. Credit is never included. */
  availableCash: Cents;
  hasSpendableAccounts: boolean;
  /** Unused credit on cards and credit lines with a recorded limit (shown separately). */
  creditAvailable: Cents | null;
  income: { expected: Cents; received: Cents; stillExpected: Cents; hasSources: boolean };
  bills: { total: Cents; paid: Cents; remaining: Cents; count: number };
  debts: { total: Cents; paid: Cents; remaining: Cents; count: number };
  spending: Cents;
  savings: { accountsTotal: Cents; hasSavingsAccounts: boolean; goalsSaved: Cents; plannedThisMonth: Cents; contributedThisMonth: Cents; allocated: Cents };
  /** Income for the month (received + still expected) minus everything assigned or spent. */
  unallocated: Cents;
  totalIncome: Cents;
}

/** Every total is computed from records; nothing is stored, so edits recalculate automatically. */
export function computeOverview(data: FinanceData, month: MonthKey): MonthlyOverview {
  const { start, end } = monthRange(month);
  const transactions = data.transactions.filter((t) => !t.archived);

  const accounts: AccountBalance[] = active(data.accounts).map((a) => ({
    id: a.id, name: a.name, type: a.type, balanceCents: currentBalance(a, transactions), availableCents: availableBalance(a, transactions),
    creditAvailableCents: creditAvailable(a, transactions), balanceKnown: hasKnownBalance(a), balanceAsOf: a.balanceAsOf ?? a.openingDate ?? null,
    hideBalance: Boolean(a.hideBalance), liability: isLiability(a), spendable: isSpendable(a), isDemo: Boolean(a.isDemo),
  }));
  const spendable = accounts.filter((a) => a.spendable && a.balanceKnown);
  const credit = accounts.filter((a) => a.creditAvailableCents !== null);
  const savingsAccounts = accounts.filter((a) => SAVINGS_ACCOUNT_TYPES.has(a.type));

  // Income: paychecks already logged against a schedule + scheduled paydays not yet logged.
  const incomeSources = active(data.incomeSources);
  const monthTx = transactions.filter((t) => inMonth(t.date, month));
  const received = sumCents(monthTx.filter(isIncomeReceived).map((t) => t.amountCents));
  const linkedReceived = sumCents(monthTx.filter((t) => isIncomeReceived(t) && t.linkedTable === 'incomeSources').map((t) => t.amountCents));
  const stillExpected = sumCents(incomeSources.flatMap((s) => {
    const schedule = incomeSchedule(s);
    if (schedule) return occurrencesBetween(s.nextPayDate, schedule, start, end).map(() => s.amountCents);
    // Irregular: the expected paychecks you added this month that have not arrived.
    return (data.paychecks ?? []).filter((p) => !p.archived && !p.skipped && p.incomeSourceId === s.id && p.expectedDate >= start && p.expectedDate <= end && !paycheckTransaction(data, p, s.id, p.expectedDate)).map((p) => p.expectedCents ?? s.amountCents);
  }));

  // Bills: every due date this month, from the shared recurring list. Paid amounts and what is
  // still owed come from the same due date, so nothing is counted twice; skipped ones are left out.
  const billMonth = recurringItems(data, start, end, end, { sources: ['bill'] }).filter((i) => i.status !== 'skipped');
  const billsPaid = sumCents(billMonth.map((i) => i.paidCents));
  const billsRemaining = sumCents(billMonth.map((i) => i.remainingCents));
  const billCount = billMonth.length;

  // Debts: payments made this month + minimums still due this month. A debt a bill stands for is
  // counted with the bills (its payments too).
  const covered = coveredKeys(data.bills);
  const viaBills = new Set(data.billPayments.map((p) => p.debtPaymentId).filter(Boolean));
  const debtsPaid = sumCents(data.debtPayments.filter((p) => !p.archived && inMonth(p.date, month) && !viaBills.has(p.id)).map((p) => p.amountCents));
  const dueDebts = active(data.debts).filter((d) => d.balanceCents > 0 && d.nextDueDate && d.nextDueDate >= start && d.nextDueDate <= end && !covered.has(`debts:${d.id}`));
  const debtsRemaining = sumCents(dueDebts.map((d) => Math.min(d.minimumPaymentCents, d.balanceCents)));

  const spending = sumCents(monthTx.map(everydaySpendingAmount));

  // Savings: planned monthly amounts, or what was actually put in if that is more.
  const goals = active(data.goals);
  // Contributions only: withdrawals and moves between goals are not new savings.
  const contributions = data.goalContributions.filter((c) => !c.archived && inMonth(c.date, month) && isContributionEntry(c) && c.kind !== 'reallocation_in');
  let allocated = 0;
  for (const goal of goals) {
    const contributed = sumCents(contributions.filter((c) => c.goalId === goal.id).map((c) => c.amountCents));
    const planned = isLiveGoal(goal) && goal.savedCents + (goal.spentCents ?? 0) < goal.targetCents ? monthlyPlanCents(goal, data.incomeSources) : 0;
    allocated += Math.max(planned, contributed);
  }
  const savings = {
    accountsTotal: sumCents(savingsAccounts.filter((a) => a.balanceKnown).map((a) => a.balanceCents)),
    hasSavingsAccounts: savingsAccounts.length > 0,
    goalsSaved: sumCents(goals.map((g) => g.savedCents)),
    plannedThisMonth: sumCents(goals.filter((g) => isLiveGoal(g) && g.savedCents + (g.spentCents ?? 0) < g.targetCents).map((g) => monthlyPlanCents(g, data.incomeSources))),
    contributedThisMonth: sumCents(contributions.map((c) => c.amountCents)),
    allocated,
  };

  const totalIncome = received + stillExpected;
  const billsTotal = billsPaid + billsRemaining;
  const debtsTotal = debtsPaid + debtsRemaining;

  return {
    month,
    accounts,
    availableCash: sumCents(spendable.map((a) => a.availableCents)),
    hasSpendableAccounts: spendable.length > 0,
    creditAvailable: credit.length ? sumCents(credit.map((a) => Math.max(0, a.creditAvailableCents!))) : null,
    income: { expected: linkedReceived + stillExpected, received, stillExpected, hasSources: incomeSources.length > 0 },
    bills: { total: billsTotal, paid: billsPaid, remaining: billsRemaining, count: billCount },
    debts: { total: debtsTotal, paid: debtsPaid, remaining: debtsRemaining, count: dueDebts.length },
    spending,
    savings,
    totalIncome,
    unallocated: totalIncome - billsTotal - debtsTotal - savings.allocated - spending,
  };
}

export { isLiability };
