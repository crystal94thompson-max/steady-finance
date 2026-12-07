import Dexie, { type Table } from 'dexie';
import type { ActivityEntry, RecordTables, SettingsRow, Snapshot } from './types';
import { migrateDebtV8, migrateSavingsV9, migrateSpendingV6, migratePaycheckV7, migrateSubscriptionsV5, migrateToBillOccurrences, migrateToTransactionLedger } from './migrations';

export const DB_NAME = 'steady-finance';

/**
 * Schema history. NEVER edit an existing version: add a new `this.version(n)` block
 * with only the changed tables (and an `.upgrade()` if existing data must change).
 * Only indexed fields are listed; records can hold any other fields freely,
 * which is what lets modules grow without a rebuild.
 */
export const SCHEMA_VERSION = 12;

export class SteadyDatabase extends Dexie {
  accounts!: Table<RecordTables['accounts'], string>;
  accountGroups!: Table<RecordTables['accountGroups'], string>;
  reconciliations!: Table<RecordTables['reconciliations'], string>;
  balanceSnapshots!: Table<RecordTables['balanceSnapshots'], string>;
  categories!: Table<RecordTables['categories'], string>;
  transactions!: Table<RecordTables['transactions'], string>;
  bills!: Table<RecordTables['bills'], string>;
  billOccurrences!: Table<RecordTables['billOccurrences'], string>;
  billPayments!: Table<RecordTables['billPayments'], string>;
  billChecklists!: Table<RecordTables['billChecklists'], string>;
  debtPayments!: Table<RecordTables['debtPayments'], string>;
  goalContributions!: Table<RecordTables['goalContributions'], string>;
  subscriptions!: Table<RecordTables['subscriptions'], string>;
  subscriptionPrices!: Table<RecordTables['subscriptionPrices'], string>;
  subscriptionReviews!: Table<RecordTables['subscriptionReviews'], string>;
  incomeSources!: Table<RecordTables['incomeSources'], string>;
  paycheckPlans!: Table<RecordTables['paycheckPlans'], string>;
  debts!: Table<RecordTables['debts'], string>;
  goals!: Table<RecordTables['goals'], string>;
  reminders!: Table<RecordTables['reminders'], string>;
  budgetAdjustments!: Table<RecordTables['budgetAdjustments'], string>;
  purchaseIdeas!: Table<RecordTables['purchaseIdeas'], string>;
  spendingChallenges!: Table<RecordTables['spendingChallenges'], string>;
  categoryRules!: Table<RecordTables['categoryRules'], string>;
  paychecks!: Table<RecordTables['paychecks'], string>;
  paycheckAllocations!: Table<RecordTables['paycheckAllocations'], string>;
  envelopes!: Table<RecordTables['envelopes'], string>;
  allocationAdjustments!: Table<RecordTables['allocationAdjustments'], string>;
  allocationTemplates!: Table<RecordTables['allocationTemplates'], string>;
  debtRateChanges!: Table<RecordTables['debtRateChanges'], string>;
  debtInstallments!: Table<RecordTables['debtInstallments'], string>;
  debtBalances!: Table<RecordTables['debtBalances'], string>;
  debtStrategies!: Table<RecordTables['debtStrategies'], string>;
  debtSimulations!: Table<RecordTables['debtSimulations'], string>;
  debtMilestones!: Table<RecordTables['debtMilestones'], string>;
  goalMilestones!: Table<RecordTables['goalMilestones'], string>;
  savingsChallenges!: Table<RecordTables['savingsChallenges'], string>;
  challengeEntries!: Table<RecordTables['challengeEntries'], string>;
  savingsRules!: Table<RecordTables['savingsRules'], string>;
  calendarEvents!: Table<RecordTables['calendarEvents'], string>;
  calendarEventStates!: Table<RecordTables['calendarEventStates'], string>;
  financialRoutines!: Table<RecordTables['financialRoutines'], string>;
  routineRuns!: Table<RecordTables['routineRuns'], string>;
  monthlyReviews!: Table<RecordTables['monthlyReviews'], string>;
  insightStates!: Table<RecordTables['insightStates'], string>;
  reportSnapshots!: Table<RecordTables['reportSnapshots'], string>;
  reportViews!: Table<RecordTables['reportViews'], string>;
  habitEntries!: Table<RecordTables['habitEntries'], string>;
  automations!: Table<RecordTables['automations'], string>;
  automationRuns!: Table<RecordTables['automationRuns'], string>;
  notifications!: Table<RecordTables['notifications'], string>;
  scheduledReminders!: Table<RecordTables['scheduledReminders'], string>;
  routineTemplates!: Table<RecordTables['routineTemplates'], string>;
  checklistLogs!: Table<RecordTables['checklistLogs'], string>;
  priorityStates!: Table<RecordTables['priorityStates'], string>;
  resetSessions!: Table<RecordTables['resetSessions'], string>;
  activity!: Table<ActivityEntry, string>;
  snapshots!: Table<Snapshot, string>;
  settings!: Table<SettingsRow, string>;

  constructor(name = DB_NAME) {
    super(name);
    this.version(1).stores({
      accounts: 'id, name, type, archived, isDemo',
      categories: 'id, name, kind, archived, isDemo',
      transactions: 'id, date, accountId, categoryId, kind, archived, isDemo',
      bills: 'id, dueDate, accountId, categoryId, archived, isDemo',
      billPayments: 'id, billId, dueDate, paidDate, archived, isDemo',
      subscriptions: 'id, nextRenewalDate, status, accountId, categoryId, archived, isDemo',
      incomeSources: 'id, nextPayDate, accountId, archived, isDemo',
      paycheckPlans: 'id, payDate, incomeSourceId, archived, isDemo',
      debts: 'id, nextDueDate, accountId, archived, isDemo',
      goals: 'id, targetDate, accountId, archived, isDemo',
      reminders: 'id, dueDate, archived, isDemo',
      activity: 'id, at, table, recordId, isDemo',
      snapshots: 'id, createdAt',
      settings: 'key',
    });
    // Phase 2: payment history, transfers and links. Existing records need no changes.
    this.version(2).stores({
      transactions: 'id, date, accountId, transferAccountId, categoryId, kind, linkedId, archived, isDemo',
      billPayments: 'id, billId, dueDate, paidDate, [billId+dueDate], transactionId, archived, isDemo',
      debtPayments: 'id, debtId, date, dueDate, [debtId+dueDate], transactionId, archived, isDemo',
      goalContributions: 'id, goalId, date, transactionId, archived, isDemo',
    });
    // Phase 3: transaction-based balances, account groups, reconciliation and balance history.
    this.version(3)
      .stores({
        accounts: 'id, name, type, groupId, archived, isDemo',
        accountGroups: 'id, name, sortOrder, archived, isDemo',
        reconciliations: 'id, accountId, date, [accountId+date], adjustmentTransactionId, archived, isDemo',
        balanceSnapshots: 'id, accountId, date, [accountId+date], source, archived, isDemo',
      })
      .upgrade((tx) => migrateToTransactionLedger(tx));
    // Phase 4: bill definitions are kept apart from each time a bill is due (occurrences),
    // and each month gets its own checklist. Existing payments are attached to occurrences.
    this.version(4)
      .stores({
        bills: 'id, dueDate, accountId, categoryId, incomeSourceId, status, archived, isDemo',
        billOccurrences: 'id, billId, dueDate, scheduledDate, &[billId+scheduledDate], carriedToMonth, archived, isDemo',
        billPayments: 'id, billId, occurrenceId, dueDate, paidDate, [billId+dueDate], transactionId, archived, isDemo',
        billChecklists: 'id, &month, archived, isDemo',
      })
      .upgrade((tx) => migrateToBillOccurrences(tx));
    // Phase 5: subscription price history and monthly reviews; new statuses and fields.
    this.version(5)
      .stores({
        subscriptions: 'id, name, nextRenewalDate, status, accountId, categoryId, archived, isDemo',
        subscriptionPrices: 'id, subscriptionId, effectiveDate, [subscriptionId+effectiveDate], archived, isDemo',
        subscriptionReviews: 'id, subscriptionId, month, &[subscriptionId+month], archived, isDemo',
      })
      .upgrade((tx) => migrateSubscriptionsV5(tx));
    // Phase 6: subcategories and budget periods, split/refund/import links on transactions,
    // budget moves, purchases being considered, no-spend challenges and approved rules.
    this.version(6)
      .stores({
        categories: 'id, name, kind, parentId, archived, isDemo',
        transactions: 'id, date, accountId, transferAccountId, categoryId, subcategoryId, kind, linkedId, splitGroupId, refundOfId, importBatchId, archived, isDemo',
        budgetAdjustments: 'id, date, periodDate, fromCategoryId, toCategoryId, archived, isDemo',
        purchaseIdeas: 'id, status, goalId, archived, isDemo',
        spendingChallenges: 'id, startDate, endDate, archived, isDemo',
        categoryRules: 'id, categoryId, archived, isDemo',
      })
      .upgrade((tx) => migrateSpendingV6(tx));
    // Phase 7: paycheck occurrences, allocations (reservations), envelopes, envelope moves and templates.
    this.version(7)
      .stores({
        paychecks: 'id, incomeSourceId, expectedDate, transactionId, archived, isDemo',
        paycheckAllocations: 'id, paycheckId, targetType, targetId, dueKey, archived, isDemo',
        envelopes: 'id, purpose, archived, isDemo',
        allocationAdjustments: 'id, date, fromEnvelopeId, toEnvelopeId, archived, isDemo',
        allocationTemplates: 'id, incomeSourceId, archived, isDemo',
      })
      .upgrade((tx) => migratePaycheckV7(tx));
    // Phase 8: debt details, rate history, installment schedules, balance history, plans, what-ifs and milestones.
    this.version(8)
      .stores({
        debts: 'id, debtType, status, accountId, nextDueDate, archived, isDemo',
        debtPayments: 'id, debtId, date, dueDate, [debtId+dueDate], kind, transactionId, installmentId, archived, isDemo',
        debtRateChanges: 'id, debtId, date, archived, isDemo',
        debtInstallments: 'id, debtId, dueDate, archived, isDemo',
        debtBalances: 'id, debtId, date, archived, isDemo',
        debtStrategies: 'id, active, archived, isDemo',
        debtSimulations: 'id, archived, isDemo',
        debtMilestones: 'id, kind, debtId, archived, isDemo',
      })
      .upgrade((tx) => migrateDebtV8(tx));
    // Phase 9: goal details and statuses, typed contributions and withdrawals, milestones, challenges and savings rules.
    this.version(9)
      .stores({
        goals: 'id, goalType, status, targetDate, accountId, incomeSourceId, archived, isDemo',
        goalContributions: 'id, goalId, date, kind, transactionId, reallocationId, challengeEntryId, archived, isDemo',
        goalMilestones: 'id, goalId, kind, archived, isDemo',
        savingsChallenges: 'id, kind, status, goalId, archived, isDemo',
        challengeEntries: 'id, challengeId, slot, date, archived, isDemo',
        savingsRules: 'id, goalId, incomeSourceId, archived, isDemo',
      })
      .upgrade((tx) => migrateSavingsV9(tx));
    // Phase 10: custom calendar events, what you did with generated events, financial routines and their runs.
    this.version(10).stores({
      calendarEvents: 'id, date, frequency, accountId, categoryId, archived, isDemo',
      calendarEventStates: 'id, &eventKey, eventType, eventDate, archived, isDemo',
      financialRoutines: 'id, kind, status, incomeSourceId, archived, isDemo',
      routineRuns: 'id, routineId, scheduledDate, dueDate, &[routineId+scheduledDate], archived, isDemo',
    });
    this.version(11).stores({
      monthlyReviews: 'id, &month, completedAt, archived, isDemo',
      insightStates: 'id, &insightKey, kind, status, archived, isDemo',
      reportSnapshots: 'id, &month, archived, isDemo',
      reportViews: 'id, name, archived, isDemo',
      habitEntries: 'id, habit, periodKey, &[habit+periodKey], archived, isDemo',
    });
    // Phase 12: automations and their history, the inbox, planned reminders, routine templates and
    // checklist history, what you did with priorities, and financial resets. Existing data is unchanged.
    this.version(12).stores({
      automations: 'id, &key, enabled, nextRunAt, archived, isDemo',
      automationRuns: 'id, automationKey, startedAt, status, archived, isDemo',
      notifications: 'id, &dedupeKey, kind, category, status, eventDate, automationKey, archived, isDemo',
      scheduledReminders: 'id, &dedupeKey, status, fireAt, eventKey, eventDate, archived, isDemo',
      routineTemplates: 'id, name, kind, archived, isDemo',
      checklistLogs: 'id, routineId, scheduledDate, at, archived, isDemo',
      priorityStates: 'id, &priorityKey, status, archived, isDemo',
      resetSessions: 'id, startedAt, completedAt, archived, isDemo',
    });
  }
}

export const db = new SteadyDatabase();

export const RECORD_TABLES = [
  'accounts',
  'accountGroups',
  'reconciliations',
  'balanceSnapshots',
  'categories',
  'transactions',
  'bills',
  'billOccurrences',
  'billPayments',
  'billChecklists',
  'debtPayments',
  'goalContributions',
  'subscriptions',
  'subscriptionPrices',
  'subscriptionReviews',
  'incomeSources',
  'paycheckPlans',
  'debts',
  'goals',
  'reminders',
  'budgetAdjustments',
  'purchaseIdeas',
  'spendingChallenges',
  'categoryRules',
  'paychecks',
  'paycheckAllocations',
  'envelopes',
  'allocationAdjustments',
  'allocationTemplates',
  'debtRateChanges',
  'debtInstallments',
  'debtBalances',
  'debtStrategies',
  'debtSimulations',
  'debtMilestones',
  'goalMilestones',
  'savingsChallenges',
  'challengeEntries',
  'savingsRules',
  'calendarEvents',
  'calendarEventStates',
  'financialRoutines',
  'routineRuns',
  'monthlyReviews',
  'insightStates',
  'reportSnapshots',
  'reportViews',
  'habitEntries',
  'automations',
  'automationRuns',
  'notifications',
  'scheduledReminders',
  'routineTemplates',
  'checklistLogs',
  'priorityStates',
  'resetSessions',
] as const satisfies ReadonlyArray<keyof RecordTables>;

/** Tables included in backups and snapshots (everything except the snapshots themselves). */
export const BACKUP_TABLES = [...RECORD_TABLES, 'activity', 'settings'] as const;
export type BackupTableName = (typeof BACKUP_TABLES)[number];

export function recordTable<K extends keyof RecordTables>(name: K): Table<RecordTables[K], string> {
  return db.table(name) as Table<RecordTables[K], string>;
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistentStorage(): Promise<'persisted' | 'not-persisted' | 'unsupported'> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return 'unsupported';
  if (await navigator.storage.persisted()) return 'persisted';
  return (await navigator.storage.persist()) ? 'persisted' : 'not-persisted';
}
