import { occurrencesBetween } from '../lib/recurrence';
import { sumCents, type Cents } from '../lib/money';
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
  const stillExpected = sumCents(incomeSources.flatMap((s) => occurrencesBetween(s.nextPayDate, s.frequency, start, end).map(() => s.amountCents)));

  // Bills: paid (by the due date they covered) + unpaid occurrences this month. Paying moves the
  // due date forward, so a paid occurrence is never also counted as unpaid.
  const billsPaid = sumCents(data.billPayments.filter((p) => !p.archived && inMonth(p.dueDate, month)).map((p) => p.amountCents));
  const billOccurrences = active(data.bills).flatMap((b) => occurrencesBetween(b.dueDate, b.frequency, start, end).map(() => b.amountCents));
  const billsRemaining = sumCents(billOccurrences);
  const billCount = data.billPayments.filter((p) => !p.archived && inMonth(p.dueDate, month)).length + billOccurrences.length;

  // Debts: payments made this month + minimums still due this month.
  const debtsPaid = sumCents(data.debtPayments.filter((p) => !p.archived && inMonth(p.date, month)).map((p) => p.amountCents));
  const dueDebts = active(data.debts).filter((d) => d.balanceCents > 0 && d.nextDueDate && d.nextDueDate >= start && d.nextDueDate <= end);
  const debtsRemaining = sumCents(dueDebts.map((d) => Math.min(d.minimumPaymentCents, d.balanceCents)));

  const spending = sumCents(monthTx.map(everydaySpendingAmount));

  // Savings: planned monthly amounts, or what was actually put in if that is more.
  const goals = active(data.goals);
  const contributions = data.goalContributions.filter((c) => !c.archived && inMonth(c.date, month));
  let allocated = 0;
  for (const goal of goals) {
    const contributed = sumCents(contributions.filter((c) => c.goalId === goal.id).map((c) => c.amountCents));
    const planned = goal.savedCents < goal.targetCents ? (goal.monthlyContributionCents ?? 0) : 0;
    allocated += Math.max(planned, contributed);
  }
  const savings = {
    accountsTotal: sumCents(savingsAccounts.filter((a) => a.balanceKnown).map((a) => a.balanceCents)),
    hasSavingsAccounts: savingsAccounts.length > 0,
    goalsSaved: sumCents(goals.map((g) => g.savedCents)),
    plannedThisMonth: sumCents(goals.filter((g) => g.savedCents < g.targetCents).map((g) => g.monthlyContributionCents ?? 0)),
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
