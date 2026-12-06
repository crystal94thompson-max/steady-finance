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

export type AccountType = 'checking' | 'savings' | 'cash' | 'credit_card' | 'loan' | 'line_of_credit' | 'investment' | 'other';

export interface Account extends BaseRecord {
  name: string;
  type: AccountType;
  institution?: string;
  balanceCents: Cents;
  balanceAsOf?: ISODate | null;
  includeInNetWorth: boolean;
}

export interface Category extends BaseRecord {
  name: string;
  kind: 'expense' | 'income' | 'transfer';
  monthlyBudgetCents?: Cents | null;
}

export interface Transaction extends BaseRecord {
  date: ISODate;
  description: string;
  amountCents: Cents; // always positive; direction comes from `kind`
  kind: 'expense' | 'income' | 'transfer';
  accountId?: string | null;
  categoryId?: string | null;
  status: 'cleared' | 'pending';
}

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
  categories: Category;
  transactions: Transaction;
  bills: Bill;
  billPayments: BillPayment;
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
