import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import type { FinanceData } from '../finance/data';

/**
 * Loads every table the dashboard reads in one live query. Any change to any of these
 * records re-runs it, so every total on screen recalculates automatically.
 */
export function useFinanceData(): FinanceData | undefined {
  return useLiveQuery(async () => {
    const [accounts, categories, transactions, bills, billPayments, subscriptions, incomeSources, debts, debtPayments, goals, goalContributions, reminders] = await Promise.all([
      db.accounts.toArray(), db.categories.toArray(), db.transactions.toArray(), db.bills.toArray(), db.billPayments.toArray(), db.subscriptions.toArray(),
      db.incomeSources.toArray(), db.debts.toArray(), db.debtPayments.toArray(), db.goals.toArray(), db.goalContributions.toArray(), db.reminders.toArray(),
    ]);
    return { accounts, categories, transactions, bills, billPayments, subscriptions, incomeSources, debts, debtPayments, goals, goalContributions, reminders };
  }, []);
}
