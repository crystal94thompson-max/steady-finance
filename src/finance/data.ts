import type {
  MonthlyReview, InsightState, ReportSnapshot, ReportView, HabitEntry,
  AutomationRule, AutomationRun, AppNotification, ScheduledReminder, RoutineTemplate, ChecklistLog, PriorityState, ResetSession,
  Account, AccountGroup, BalanceSnapshot, BudgetAdjustment, CategoryRule, PurchaseIdea, SpendingChallenge, Bill, BillChecklist, BillOccurrence, BillPayment, Category, Debt, DebtPayment, Goal, GoalContribution, IncomeSource, Paycheck, PaycheckAllocation, Envelope, AllocationAdjustment, AllocationTemplate, DebtBalance, DebtInstallment, DebtMilestone, DebtRateChange, DebtSimulation, DebtStrategy, GoalMilestone, SavingsChallenge, ChallengeEntry, SavingsRule, CustomCalendarEvent, CalendarEventState, FinancialRoutine, RoutineRun, Reconciliation, Reminder, Subscription, SubscriptionPrice, SubscriptionReview, Transaction,
} from '../db/types';
import { db } from '../db/database';

/** Everything the dashboard calculations read. Loaded together so totals always agree. */
export interface FinanceData {
  accounts: Account[];
  accountGroups: AccountGroup[];
  reconciliations: Reconciliation[];
  balanceSnapshots: BalanceSnapshot[];
  categories: Category[];
  transactions: Transaction[];
  bills: Bill[];
  billOccurrences: BillOccurrence[];
  billPayments: BillPayment[];
  billChecklists: BillChecklist[];
  subscriptions: Subscription[];
  subscriptionPrices: SubscriptionPrice[];
  subscriptionReviews: SubscriptionReview[];
  incomeSources: IncomeSource[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  goals: Goal[];
  goalContributions: GoalContribution[];
  reminders: Reminder[];
  budgetAdjustments: BudgetAdjustment[];
  purchaseIdeas: PurchaseIdea[];
  spendingChallenges: SpendingChallenge[];
  categoryRules: CategoryRule[];
  paychecks: Paycheck[];
  paycheckAllocations: PaycheckAllocation[];
  envelopes: Envelope[];
  allocationAdjustments: AllocationAdjustment[];
  allocationTemplates: AllocationTemplate[];
  debtRateChanges: DebtRateChange[];
  debtInstallments: DebtInstallment[];
  debtBalances: DebtBalance[];
  debtStrategies: DebtStrategy[];
  debtSimulations: DebtSimulation[];
  debtMilestones: DebtMilestone[];
  goalMilestones: GoalMilestone[];
  savingsChallenges: SavingsChallenge[];
  challengeEntries: ChallengeEntry[];
  savingsRules: SavingsRule[];
  calendarEvents: CustomCalendarEvent[];
  calendarEventStates: CalendarEventState[];
  financialRoutines: FinancialRoutine[];
  routineRuns: RoutineRun[];
  monthlyReviews: MonthlyReview[];
  insightStates: InsightState[];
  reportSnapshots: ReportSnapshot[];
  reportViews: ReportView[];
  habitEntries: HabitEntry[];
  automations: AutomationRule[];
  automationRuns: AutomationRun[];
  notifications: AppNotification[];
  scheduledReminders: ScheduledReminder[];
  routineTemplates: RoutineTemplate[];
  checklistLogs: ChecklistLog[];
  priorityStates: PriorityState[];
  resetSessions: ResetSession[];
}

export const EMPTY_FINANCE_DATA: FinanceData = {
  accounts: [], accountGroups: [], reconciliations: [], balanceSnapshots: [], categories: [], transactions: [], bills: [], billOccurrences: [], billPayments: [], billChecklists: [], subscriptions: [], subscriptionPrices: [], subscriptionReviews: [],
  incomeSources: [], debts: [], debtPayments: [], goals: [], goalContributions: [], reminders: [],
  budgetAdjustments: [], purchaseIdeas: [], spendingChallenges: [], categoryRules: [],
  paychecks: [], paycheckAllocations: [], envelopes: [], allocationAdjustments: [], allocationTemplates: [],
  debtRateChanges: [], debtInstallments: [], debtBalances: [], debtStrategies: [], debtSimulations: [], debtMilestones: [],
  goalMilestones: [], savingsChallenges: [], challengeEntries: [], savingsRules: [], calendarEvents: [], calendarEventStates: [], financialRoutines: [], routineRuns: [], monthlyReviews: [], insightStates: [], reportSnapshots: [], reportViews: [], habitEntries: [],
  automations: [], automationRuns: [], notifications: [], scheduledReminders: [], routineTemplates: [], checklistLogs: [], priorityStates: [], resetSessions: [],
};

export function active<T extends { archived: number }>(rows: T[]): T[] {
  return rows.filter((r) => !r.archived);
}

/** Reads every table in FinanceData at once (used by the live dashboard hook and by tests). */
export async function loadFinanceData(): Promise<FinanceData> {
  const [accounts, accountGroups, reconciliations, balanceSnapshots, categories, transactions, bills, billOccurrences, billPayments, billChecklists, subscriptions, subscriptionPrices, subscriptionReviews, incomeSources, debts, debtPayments, goals, goalContributions, reminders, budgetAdjustments, purchaseIdeas, spendingChallenges, categoryRules, paychecks, paycheckAllocations, envelopes, allocationAdjustments, allocationTemplates, debtRateChanges, debtInstallments, debtBalances, debtStrategies, debtSimulations, debtMilestones, goalMilestones, savingsChallenges, challengeEntries, savingsRules, calendarEvents, calendarEventStates, financialRoutines, routineRuns, monthlyReviews, insightStates, reportSnapshots, reportViews, habitEntries, automations, automationRuns, notifications, scheduledReminders, routineTemplates, checklistLogs, priorityStates, resetSessions] = await Promise.all([
    db.accounts.toArray(), db.accountGroups.toArray(), db.reconciliations.toArray(), db.balanceSnapshots.toArray(), db.categories.toArray(), db.transactions.toArray(), db.bills.toArray(), db.billOccurrences.toArray(), db.billPayments.toArray(), db.billChecklists.toArray(), db.subscriptions.toArray(), db.subscriptionPrices.toArray(), db.subscriptionReviews.toArray(),
    db.incomeSources.toArray(), db.debts.toArray(), db.debtPayments.toArray(), db.goals.toArray(), db.goalContributions.toArray(), db.reminders.toArray(),
    db.budgetAdjustments.toArray(), db.purchaseIdeas.toArray(), db.spendingChallenges.toArray(), db.categoryRules.toArray(),
    db.paychecks.toArray(), db.paycheckAllocations.toArray(), db.envelopes.toArray(), db.allocationAdjustments.toArray(), db.allocationTemplates.toArray(),
    db.debtRateChanges.toArray(), db.debtInstallments.toArray(), db.debtBalances.toArray(), db.debtStrategies.toArray(), db.debtSimulations.toArray(), db.debtMilestones.toArray(),
    db.goalMilestones.toArray(), db.savingsChallenges.toArray(), db.challengeEntries.toArray(), db.savingsRules.toArray(),
    db.calendarEvents.toArray(), db.calendarEventStates.toArray(), db.financialRoutines.toArray(), db.routineRuns.toArray(),
    db.monthlyReviews.toArray(), db.insightStates.toArray(), db.reportSnapshots.toArray(), db.reportViews.toArray(), db.habitEntries.toArray(),
    db.automations.toArray(), db.automationRuns.toArray(), db.notifications.toArray(), db.scheduledReminders.toArray(), db.routineTemplates.toArray(), db.checklistLogs.toArray(), db.priorityStates.toArray(), db.resetSessions.toArray(),
  ]);
  return { accounts, accountGroups, reconciliations, balanceSnapshots, categories, transactions, bills, billOccurrences, billPayments, billChecklists, subscriptions, subscriptionPrices, subscriptionReviews, incomeSources, debts, debtPayments, goals, goalContributions, reminders, budgetAdjustments, purchaseIdeas, spendingChallenges, categoryRules, paychecks, paycheckAllocations, envelopes, allocationAdjustments, allocationTemplates, debtRateChanges, debtInstallments, debtBalances, debtStrategies, debtSimulations, debtMilestones, goalMilestones, savingsChallenges, challengeEntries, savingsRules, calendarEvents, calendarEventStates, financialRoutines, routineRuns, monthlyReviews, insightStates, reportSnapshots, reportViews, habitEntries, automations, automationRuns, notifications, scheduledReminders, routineTemplates, checklistLogs, priorityStates, resetSessions };
}
