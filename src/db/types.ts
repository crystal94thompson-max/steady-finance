import type { ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import type { Frequency } from '../lib/recurrence';

/** Fields every user record shares. Booleans used in indexes are stored as 0/1 (IndexedDB cannot index booleans). */
export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  archived: 0 | 1;
  archivedAt: string | null;
  /** 1 = sample record created by demo mode; removed together when demo mode is turned off. */
  isDemo: 0 | 1;
  notes?: string;
}

export type AccountType =
  | 'checking' | 'savings' | 'cash' | 'credit_card' | 'personal_loan' | 'auto_loan' | 'student_loan'
  | 'line_of_credit' | 'retirement' | 'investment' | 'bnpl' | 'custom';

export type AccountPurpose = 'spending' | 'bills' | 'emergency' | 'goal' | 'savings' | 'long_term' | 'debt' | 'other';

/**
 * An account. Its balance is never stored as a running total: it is the opening balance
 * plus every cleared transaction dated on or after the opening date (see finance/ledger.ts).
 * For credit cards, loans, lines of credit and buy-now-pay-later, balances are the amount owed.
 */
export interface Account extends BaseRecord {
  name: string;
  type: AccountType;
  institution?: string;
  /** Balance on `openingDate`. null = not known yet (the account is saved as "to finish"). */
  openingBalanceCents: Cents | null;
  openingDate: ISODate;
  /** Date the balance was last confirmed against the bank (opening or reconciliation). */
  balanceAsOf?: ISODate | null;
  creditLimitCents?: Cents | null;
  aprBps?: number | null;
  minimumPaymentCents?: Cents | null;
  paymentDueDate?: ISODate | null;
  purpose?: AccountPurpose | null;
  goalId?: string | null;
  groupId?: string | null;
  sortOrder?: number;
  icon?: string | null;
  color?: string | null;
  includeInNetWorth: boolean;
  /** Leave out of "available to spend" (e.g. a checking account kept for bills only). */
  excludeFromAvailable?: boolean;
  /** Show this account's balance as dots until revealed. */
  hideBalance?: boolean;
  /** Custom accounts only: true when the balance is money owed. */
  customIsLiability?: boolean;
  /** Saved part-way through setup; shown with a "Finish setup" prompt. */
  draft?: boolean;
}

export interface AccountGroup extends BaseRecord {
  name: string;
  sortOrder: number;
}

/** A check of the app's balance against the bank's, with the adjustment it produced (if any). */
export interface Reconciliation extends BaseRecord {
  accountId: string;
  date: ISODate;
  statementBalanceCents: Cents;
  ledgerBalanceCents: Cents;
  adjustmentCents: Cents;
  adjustmentTransactionId?: string | null;
}

/** A point-in-time record of an account's balance, kept for history even if entries change later. */
export interface BalanceSnapshot extends BaseRecord {
  accountId: string;
  date: ISODate;
  balanceCents: Cents;
  source: 'opening' | 'reconcile' | 'daily' | 'archive' | 'migration';
}

export interface Category extends BaseRecord {
  name: string;
  kind: 'expense' | 'income' | 'transfer';
  monthlyBudgetCents?: Cents | null;
  /** Needed every month (groceries, fuel…); its remaining budget is reserved in safe-to-spend. */
  isEssential?: boolean;
}

export interface Transaction extends BaseRecord {
  date: ISODate;
  description: string;
  /** Positive; direction comes from `kind`. Only balance adjustments are signed (+ raises the shown balance). */
  amountCents: Cents;
  kind: TransactionKind;
  accountId?: string | null;
  /** For transfers and card payments: where the money went. */
  transferAccountId?: string | null;
  categoryId?: string | null;
  status: 'cleared' | 'pending';
  /** What this transaction settles (a bill, debt, paycheck, subscription or goal) and which scheduled date. */
  linkedTable?: LinkedTable | null;
  linkedId?: string | null;
  linkedDate?: ISODate | null;
}

/**
 * expense: a purchase (from a bank account, cash or on a credit card)
 * income: money received · refund: money given back for a purchase
 * transfer: between your own accounts, including credit card and loan repayments
 * interest: interest or fees charged · adjustment: correction from reconciling with the bank
 */
export type TransactionKind = 'expense' | 'income' | 'transfer' | 'refund' | 'interest' | 'adjustment';

export type LinkedTable = 'bills' | 'debts' | 'incomeSources' | 'subscriptions' | 'goals';

export interface Bill extends BaseRecord {
  name: string;
  amountCents: Cents;
  isVariableAmount: boolean;
  frequency: Frequency;
  dueDate: ISODate; // next due date; also the anchor for the schedule
  accountId?: string | null;
  categoryId?: string | null;
  autopay: boolean;
  isEssential: boolean;
  reminderDaysBefore?: number | null;
  website?: string;
}

export interface BillPayment extends BaseRecord {
  billId: string;
  dueDate: ISODate;
  paidDate: ISODate;
  amountCents: Cents;
  accountId?: string | null;
  transactionId?: string | null;
}

export interface DebtPayment extends BaseRecord {
  debtId: string;
  date: ISODate;
  /** The due date this payment covers; null for an extra payment. */
  dueDate?: ISODate | null;
  amountCents: Cents;
  accountId?: string | null;
  transactionId?: string | null;
}

export interface GoalContribution extends BaseRecord {
  goalId: string;
  date: ISODate;
  amountCents: Cents;
  accountId?: string | null;
  transactionId?: string | null;
}

export interface Subscription extends BaseRecord {
  name: string;
  amountCents: Cents;
  frequency: Frequency;
  nextRenewalDate: ISODate;
  status: 'active' | 'trial' | 'paused' | 'cancelled';
  trialEndsOn?: ISODate | null;
  stillUseful?: 'yes' | 'unsure' | 'no' | null;
  accountId?: string | null;
  categoryId?: string | null;
  cancelHowTo?: string;
}

export interface IncomeSource extends BaseRecord {
  name: string;
  amountCents: Cents; // typical take-home amount
  isVariableAmount: boolean;
  frequency: Frequency;
  nextPayDate: ISODate;
  accountId?: string | null;
}

export interface Allocation {
  id: string;
  label: string;
  amountCents: Cents;
  target?: { table: string; id: string } | null;
  done: boolean;
}

export interface PaycheckPlan extends BaseRecord {
  payDate: ISODate;
  incomeSourceId?: string | null;
  amountCents: Cents;
  allocations: Allocation[];
  status: 'draft' | 'done';
}

export interface Debt extends BaseRecord {
  name: string;
  debtType: 'credit_card' | 'student_loan' | 'auto' | 'medical' | 'personal' | 'mortgage' | 'other';
  lender?: string;
  balanceCents: Cents;
  /** Balance when tracking started, used for payoff progress. */
  originalBalanceCents?: Cents | null;
  aprBps?: number | null;
  minimumPaymentCents: Cents;
  nextDueDate?: ISODate | null;
  accountId?: string | null;
}

export interface Goal extends BaseRecord {
  name: string;
  goalType: 'emergency' | 'sinking_fund' | 'purchase' | 'other';
  targetCents: Cents;
  savedCents: Cents;
  /** Planned amount to set aside each month (reserved in safe-to-spend). */
  monthlyContributionCents?: Cents | null;
  targetDate?: ISODate | null;
  priority: 'high' | 'medium' | 'low';
  accountId?: string | null;
}

export interface Reminder extends BaseRecord {
  title: string;
  dueDate: ISODate;
  frequency: Frequency;
  isRequired: boolean;
  done: boolean;
}

export interface ActivityEntry {
  id: string;
  at: string;
  action: 'create' | 'update' | 'archive' | 'restore' | 'delete' | 'import' | 'restore-backup' | 'demo';
  table: string;
  recordId: string | null;
  label: string;
  isDemo: 0 | 1;
}

export interface Snapshot {
  id: string;
  createdAt: string;
  reason: string;
  recordCount: number;
  data: string; // JSON of a BackupFile
}

export interface SettingsRow {
  key: string;
  value: unknown;
}

/** Maps each record table to its record type. Adding a module = add a table here + an entity definition. */
export interface RecordTables {
  accounts: Account;
  accountGroups: AccountGroup;
  reconciliations: Reconciliation;
  balanceSnapshots: BalanceSnapshot;
  categories: Category;
  transactions: Transaction;
  bills: Bill;
  billPayments: BillPayment;
  debtPayments: DebtPayment;
  goalContributions: GoalContribution;
  subscriptions: Subscription;
  incomeSources: IncomeSource;
  paycheckPlans: PaycheckPlan;
  debts: Debt;
  goals: Goal;
  reminders: Reminder;
}

export type RecordTableName = keyof RecordTables;
export type AnyRecord = RecordTables[RecordTableName];

/** Input for creating a record: system fields are filled in automatically. */
export type NewRecord<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<Pick<BaseRecord, 'notes' | 'isDemo' | 'id'>>;
