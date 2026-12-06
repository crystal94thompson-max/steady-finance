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

export type BudgetPeriod = 'weekly' | 'paycheck' | 'monthly' | 'custom';

export interface Category extends BaseRecord {
  name: string;
  kind: 'expense' | 'income' | 'transfer';
  /** Set for a subcategory: the category it sits under. Budgets belong to top-level categories. */
  parentId?: string | null;
  /** Colour used for the category's dot and chart segment (a hex value from the palette). */
  color?: string | null;
  sortOrder?: number;
  /** Budget for each period. null/0 = no budget. */
  budgetCents?: Cents | null;
  budgetPeriod?: BudgetPeriod | null;
  /** Custom periods: every N days from `budgetStart`. */
  budgetEveryDays?: number | null;
  budgetStart?: ISODate | null;
  /** Paycheck periods: the income source whose paydays start each period (default: the first one). */
  budgetIncomeSourceId?: string | null;
  /** Unused budget carries into the next period. */
  rollover?: boolean;
  /** Show a warning at this share of the budget, in basis points (8000 = 80%). null = use the app setting. */
  warnAtBps?: number | null;
  /** Earlier versions: monthly budget. Moved to budgetCents (monthly) in version 6, kept for old backups. */
  monthlyBudgetCents?: Cents | null;
  /** Needed every month (groceries, fuel…); its remaining budget is reserved in safe-to-spend. */
  isEssential?: boolean;
}

/** A file kept with a record (a receipt, a statement or a letter). Stored on this device inside the record. */
export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  addedAt: string;
}

export interface Transaction extends BaseRecord {
  date: ISODate;
  /** The merchant or a short name. */
  description: string;
  /** Positive; direction comes from `kind`. Only balance adjustments are signed (+ raises the shown balance). */
  amountCents: Cents;
  kind: TransactionKind;
  accountId?: string | null;
  /** For transfers and card payments: where the money went. */
  transferAccountId?: string | null;
  categoryId?: string | null;
  /** A subcategory of `categoryId`. */
  subcategoryId?: string | null;
  status: 'cleared' | 'pending';
  /** What this transaction settles (a bill, debt, paycheck, subscription or goal) and which scheduled date. */
  linkedTable?: LinkedTable | null;
  linkedId?: string | null;
  linkedDate?: ISODate | null;
  necessity?: 'essential' | 'discretionary' | null;
  planned?: 'planned' | 'unplanned' | null;
  tags?: string[];
  attachments?: Attachment[];
  /** Parts of one purchase split across categories share this id; together they add up to the purchase. */
  splitGroupId?: string | null;
  /** A refund: the purchase it gives money back for. */
  refundOfId?: string | null;
  /** Debt payments: the part that is interest and fees (the rest is principal). */
  interestCents?: Cents | null;
  /** Imported from a file in this batch. */
  importBatchId?: string | null;
  /** Waiting in the review inbox (imported or missing details). Cleared when reviewed. */
  needsReview?: boolean;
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

export type BillAttachment = Attachment;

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

/** Budget moved between categories (or added/removed) for one budget period. Kept as history. */
export interface BudgetAdjustment extends BaseRecord {
  date: ISODate;
  /** Start date of the budget period it applies to (the period of `periodDate`). */
  periodDate: ISODate;
  fromCategoryId?: string | null;
  toCategoryId?: string | null;
  amountCents: Cents;
  reason?: string;
}

export type PurchaseIdeaStatus = 'waiting' | 'bought' | 'skipped';

/** A purchase being considered. Saving one never records a transaction. */
export interface PurchaseIdea extends BaseRecord {
  item: string;
  priceCents: Cents;
  reason?: string;
  priority?: 'high' | 'medium' | 'low' | null;
  /** Hours to wait before deciding. */
  waitHours: number;
  /** When the wait started (ISO date-time). */
  waitStartedAt: string;
  intendedDate?: ISODate | null;
  link?: string;
  goalId?: string | null;
  categoryId?: string | null;
  /** Optional reflection answers. */
  answers?: Partial<Record<'planned' | 'ownSimilar' | 'canWait' | 'fitsBudget', 'yes' | 'no' | 'unsure'>>;
  status: PurchaseIdeaStatus;
  decidedOn?: ISODate | null;
  transactionId?: string | null;
}

/** A no-spend challenge. Days are worked out from transactions; nothing is stored per day. */
export interface SpendingChallenge extends BaseRecord {
  name: string;
  startDate: ISODate;
  endDate: ISODate;
  /** Categories that count. Empty = every spending category. */
  categoryIds: string[];
  /** Essentials allowed without breaking a day: these categories, plus anything marked essential. */
  allowedCategoryIds: string[];
}

/** An automatic categorization rule. Only created when the person approves it. */
export interface CategoryRule extends BaseRecord {
  /** Text in the merchant/name, matched without case. */
  match: string;
  matchType: 'contains' | 'equals';
  categoryId: string;
  subcategoryId?: string | null;
  necessity?: 'essential' | 'discretionary' | null;
  enabled: boolean;
}

export type IncomeType = 'employment' | 'military' | 'bonus' | 'additional' | 'household' | 'reimbursement' | 'other';

export interface IncomeSource extends BaseRecord {
  name: string;
  amountCents: Cents; // typical take-home amount
  isVariableAmount: boolean;
  frequency: Frequency;
  /** For frequency "custom": every N days, weeks or months. */
  customEvery?: number | null;
  customUnit?: 'days' | 'weeks' | 'months' | null;
  /** No fixed schedule: paydays come only from expected paychecks you add. */
  irregular?: boolean;
  incomeType?: IncomeType;
  nextPayDate: ISODate;
  accountId?: string | null;
  /** Allocation template suggested for this income's paychecks. */
  templateId?: string | null;
}

/**
 * One paycheck (an occurrence of an income source, or a one-off). Stored once you do something
 * with it: plan, receive, add notes. The money itself is the linked income transaction, so a
 * paycheck never adds to an account balance on its own.
 */
export interface Paycheck extends BaseRecord {
  incomeSourceId: string | null;
  /** For one-off income with no source. */
  name?: string;
  expectedDate: ISODate;
  /** Null = the income source's usual amount. */
  expectedCents: Cents | null;
  actualDate?: ISODate | null;
  actualCents?: Cents | null;
  accountId?: string | null;
  transactionId?: string | null;
  /** Set when you have finished assigning it (payday routine, last step). */
  finalizedAt?: string | null;
  /** Set when you have checked every reservation against what really happened. */
  reconciledAt?: string | null;
  /** Payday routine progress, so you can stop and come back. */
  routine?: { step: number; done: string[] } | null;
  /** It did not come (or will not): left out of plans and forecasts. */
  skipped?: boolean;
}

export type AllocationGroup = 'bills' | 'debts' | 'essentials' | 'savings' | 'discretionary' | 'extra_debt' | 'buffer' | 'other';
export type AllocationTargetType = 'bill' | 'subscription' | 'debt' | 'goal' | 'envelope' | 'none';

/** Money from a paycheck reserved for one purpose. A reservation, never a transaction. */
export interface PaycheckAllocation extends BaseRecord {
  paycheckId: string;
  group: AllocationGroup;
  targetType: AllocationTargetType;
  targetId: string | null;
  /** The recurring due date this is for (bill, subscription or debt payment key). */
  dueKey: string | null;
  dueDate: ISODate | null;
  label: string;
  amountCents: Cents;
  source: 'suggested' | 'template' | 'manual' | 'split';
  /** Savings: moved to the goal. Other purposes: marked as done by you. */
  settledAt?: string | null;
}

export type EnvelopePurpose = 'groceries' | 'transportation' | 'household' | 'personal' | 'buffer' | 'extra_debt' | 'sinking' | 'other';

/** A virtual envelope: money set aside for a purpose. Its balance is worked out, never stored as an account. */
export interface Envelope extends BaseRecord {
  name: string;
  purpose: EnvelopePurpose;
  essential: boolean;
  targetCents: Cents | null;
  /** What the target is for: each paycheck, each month, or a total to build up. */
  targetPer: 'paycheck' | 'month' | 'total';
  /** Spending in these categories comes out of the envelope. */
  categoryIds: string[];
  /** Extra payments to this debt come out of the envelope. */
  debtId?: string | null;
  /** Where the money sits (for your information; no balance is created). */
  accountId?: string | null;
  color?: string | null;
  sortOrder: number;
  /** Spending from this date on counts against the envelope. */
  startDate: ISODate;
}

/** Money moved from one envelope to another, kept as history. */
export interface AllocationAdjustment extends BaseRecord {
  date: ISODate;
  fromEnvelopeId: string;
  toEnvelopeId: string;
  amountCents: Cents;
  reason: string;
}

export interface TemplateLine {
  id: string;
  group: AllocationGroup;
  targetType: AllocationTargetType;
  targetId: string | null;
  label: string;
  /** fixed amount, percent of the paycheck, what is needed now (follows bills and budgets), or whatever is left. */
  mode: 'fixed' | 'percent' | 'need' | 'rest';
  amountCents: Cents | null;
  percentBps: number | null;
}

/** A reusable way to split a paycheck. Lines are applied in order (that is the priority). */
export interface AllocationTemplate extends BaseRecord {
  name: string;
  incomeSourceId: string | null;
  lines: TemplateLine[];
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
  budgetAdjustments: BudgetAdjustment;
  purchaseIdeas: PurchaseIdea;
  spendingChallenges: SpendingChallenge;
  categoryRules: CategoryRule;
  paychecks: Paycheck;
  paycheckAllocations: PaycheckAllocation;
  envelopes: Envelope;
  allocationAdjustments: AllocationAdjustment;
  allocationTemplates: AllocationTemplate;
}

export type RecordTableName = keyof RecordTables;
export type AnyRecord = RecordTables[RecordTableName];

/** Input for creating a record: system fields are filled in automatically. */
export type NewRecord<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<Pick<BaseRecord, 'notes' | 'isDemo' | 'id'>>;
