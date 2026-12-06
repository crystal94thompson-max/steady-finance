import type { ISODate } from '../lib/dates';
import type { Cents } from '../lib/money';
import type { CustomUnit, Frequency, WeekendRule } from '../lib/recurrence';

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

export type BillStatus = 'active' | 'paused';

/** A file kept with a bill (a statement or a letter). Stored on this device inside the record. */
export interface BillAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  addedAt: string;
}

/**
 * A recurring bill: the definition only. Each time it is due is a separate BillOccurrence,
 * and each payment toward one is a BillPayment, so changing the bill never rewrites history.
 */
export interface Bill extends BaseRecord {
  name: string;
  /** Expected amount. For variable bills, the usual amount; each occurrence can hold the actual amount. */
  amountCents: Cents;
  isVariableAmount: boolean;
  frequency: Frequency;
  /** For a custom schedule: every N days, weeks or months. */
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  /** First due date: the anchor the schedule is counted from. */
  dueDate: ISODate;
  /** Optional last due date (for example the final loan payment). */
  endDate?: ISODate | null;
  /** When a due date falls on a weekend: keep it, move to the Friday before, or the Monday after. */
  weekendRule?: WeekendRule | null;
  accountId?: string | null;
  categoryId?: string | null;
  /** Autopay is set up with the company. It does NOT mean a payment has happened. */
  autopay: boolean;
  isEssential: boolean;
  /** Paused bills keep their history but no new due dates are created. */
  status?: BillStatus;
  /** The paycheck (income source) this bill is paid from. */
  incomeSourceId?: string | null;
  /** 1 = set aside from one paycheck; 2 or more = split evenly across that many paychecks before it is due. */
  /** How many paychecks share it ('1'–'4'; forms store it as text). */
  paycheckSplit?: number | string | null;
  /** Days before the due date to include it in the reminder summary. */
  reminderDaysBefore?: number | null;
  /** False turns reminders off for this bill only. */
  remindersEnabled?: boolean;
  website?: string;
  attachments?: BillAttachment[];
  /** This bill is the same payment as a subscription or debt, so that one is not counted again. */
  coversTable?: 'subscriptions' | 'debts' | null;
  coversId?: string | null;
}

/**
 * One time a bill is due. Created automatically from the schedule, at most once per bill and
 * scheduled date (a unique index enforces this). Its status comes from its payments.
 */
export interface BillOccurrence extends BaseRecord {
  billId: string;
  /** The date from the schedule. Never changes, so the same date is never created twice. */
  scheduledDate: ISODate;
  /** When it is actually due: after the weekend rule, or a date moved for this time only. */
  dueDate: ISODate;
  /** What is due this time: the expected amount, or the actual amount once known. */
  amountDueCents: Cents;
  amountIsActual?: boolean;
  skipped?: boolean;
  /** The person scheduled the payment (for example in their bank app) for this date. Not paid yet. */
  paymentScheduledFor?: ISODate | null;
  /** Rolled forward into a later month's checklist ("YYYY-MM"). The same record moves; nothing is copied. */
  carriedToMonth?: string | null;
  reminderDismissed?: boolean;
  snoozedUntil?: ISODate | null;
  /** Changed by the person (amount or date), so a schedule change keeps it as it is. */
  manual?: boolean;
}

export interface BillPayment extends BaseRecord {
  billId: string;
  /** The occurrence this payment counts toward. Several payments can cover one occurrence. */
  occurrenceId?: string | null;
  dueDate: ISODate;
  paidDate: ISODate;
  amountCents: Cents;
  accountId?: string | null;
  transactionId?: string | null;
  /** True when the payment created its transaction (reversing deletes it); false when it linked an existing one. */
  createdTransaction?: boolean;
  /** For a bill that is the same payment as a debt: the debt payment recorded with it. */
  debtPaymentId?: string | null;
}

/** The checklist for one month: which occurrences belong to it. Kept, so past months stay as they were. */
export interface BillChecklist extends BaseRecord {
  month: string;
  occurrenceIds: string[];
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

/**
 * Subscription statuses. 'cancelled' is only set when the person confirms the service was
 * canceled; until then a subscription being canceled is 'considering' or 'cancel_scheduled'.
 */
export type SubscriptionStatus = 'active' | 'trial' | 'paused' | 'considering' | 'cancel_scheduled' | 'cancelled' | 'expired';
export type SubscriptionImportance = 'essential' | 'frequent' | 'occasional' | 'rare';
export type SubscriptionUsage = 'daily' | 'weekly' | 'monthly' | 'rarely' | 'not_lately';

export interface Subscription extends BaseRecord {
  name: string;
  /** Base price per charge. */
  amountCents: Cents;
  /** Taxes and fees added to each charge. */
  feesCents?: Cents | null;
  frequency: Frequency;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  nextRenewalDate: ISODate;
  status: SubscriptionStatus;
  plan?: string;
  startDate?: ISODate | null;
  /** Renews by itself (default). When off, nothing is charged unless you renew it. */
  autoRenew?: boolean;
  trialEndsOn?: ISODate | null;
  /** Last day to cancel without another charge or a fee. */
  cancelDeadline?: ISODate | null;
  cancelFeeCents?: Cents | null;
  website?: string;
  usage?: SubscriptionUsage | null;
  importance?: SubscriptionImportance | null;
  /** Short text or emoji shown as the subscription's icon. */
  icon?: string;
  reminderDaysBefore?: number | null;
  /** Cancellation details. */
  cancelRequestedOn?: ISODate | null;
  lastChargeDate?: ISODate | null;
  cancelConfirmation?: string;
  cancelledOn?: ISODate | null;
  /** Earlier versions asked "still useful?"; kept for old records. */
  stillUseful?: 'yes' | 'unsure' | 'no' | null;
  accountId?: string | null;
  categoryId?: string | null;
  cancelHowTo?: string;
}

/** One entry per price a subscription has had, so increases can be seen over time. */
export interface SubscriptionPrice extends BaseRecord {
  subscriptionId: string;
  effectiveDate: ISODate;
  /** Total per charge (price + taxes and fees). */
  amountCents: Cents;
  source: 'setup' | 'edit' | 'charge' | 'manual';
}

export type ReviewAnswer = 'yes' | 'no' | 'unsure';
export type ReviewDecision = 'keep' | 'downgrade' | 'pause' | 'cancel' | 'undecided';

/** A monthly look at one subscription. Every question is optional. */
export interface SubscriptionReview extends BaseRecord {
  subscriptionId: string;
  month: string;
  usedRecently?: ReviewAnswer | null;
  meaningfulValue?: ReviewAnswer | null;
  overlaps?: ReviewAnswer | null;
  cheaperPlanFits?: ReviewAnswer | null;
  decision?: ReviewDecision | null;
  importance?: SubscriptionImportance | null;
  reviewedOn: ISODate;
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
  /** Optional link to what the reminder is about (for example a subscription to follow up on). */
  linkedTable?: 'subscriptions' | 'bills' | null;
  linkedId?: string | null;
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
  billOccurrences: BillOccurrence;
  billPayments: BillPayment;
  billChecklists: BillChecklist;
  debtPayments: DebtPayment;
  goalContributions: GoalContribution;
  subscriptions: Subscription;
  subscriptionPrices: SubscriptionPrice;
  subscriptionReviews: SubscriptionReview;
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
