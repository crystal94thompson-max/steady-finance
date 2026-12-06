import type {
  Account, Bill, BillPayment, Category, Debt, DebtPayment, Goal, GoalContribution, IncomeSource, Reminder, Subscription, Transaction,
} from '../db/types';

/** Everything the dashboard calculations read. Loaded together so totals always agree. */
export interface FinanceData {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  bills: Bill[];
  billPayments: BillPayment[];
  subscriptions: Subscription[];
  incomeSources: IncomeSource[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  goals: Goal[];
  goalContributions: GoalContribution[];
  reminders: Reminder[];
}

export const EMPTY_FINANCE_DATA: FinanceData = {
  accounts: [], categories: [], transactions: [], bills: [], billPayments: [], subscriptions: [],
  incomeSources: [], debts: [], debtPayments: [], goals: [], goalContributions: [], reminders: [],
};

export function active<T extends { archived: number }>(rows: T[]): T[] {
  return rows.filter((r) => !r.archived);
}
