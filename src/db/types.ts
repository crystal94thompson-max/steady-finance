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
  /** Set on records created by personal setup, so running setup again never adds them twice. */
  setupKey?: string | null;
  /**
   * How sure each field is, by field name: confirmed, an estimate, missing (not known yet) or
   * outdated. A field with no entry is treated as entered by you. Editing a field to a new value
   * marks it confirmed.
   */
  dataStatus?: DataStatusMap | null;
}

export type DataStatus = 'confirmed' | 'estimate' | 'missing' | 'outdated';
export type DataStatusMap = Partial<Record<string, DataStatus>>;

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
  /** Money in: earned income, or a reimbursement, borrowed money, a gift (empty = earned). */
  incomeType?: IncomeNature | null;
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

export type DebtEntryKind =
  | 'minimum' | 'extra' | 'principal' | 'interest_payment'
  | 'fee' | 'interest_charge' | 'charge' | 'refund' | 'adjustment';

/**
 * Anything that changes what you owe on a debt: payments, fees, interest charged, new charges,
 * refunds and balance adjustments. Payments link to the account transaction (one, never a copy).
 */
export interface DebtPayment extends BaseRecord {
  debtId: string;
  date: ISODate;
  /** The due date this payment covers; null for an extra payment. */
  dueDate?: ISODate | null;
  /** Always positive. `effectCents` says which way the balance moved. */
  amountCents: Cents;
  accountId?: string | null;
  transactionId?: string | null;
  kind?: DebtEntryKind;
  /** Change to what is owed (negative = lower). */
  effectCents?: Cents;
  /** Breakdown of a payment, when known. null = not classified yet. */
  principalCents?: Cents | null;
  interestCents?: Cents | null;
  feeCents?: Cents | null;
  installmentId?: string | null;
  reconciledAt?: string | null;
  /** True when recording this entry created its transaction (reversing removes it); false when it linked an existing one. */
  createdTransaction?: boolean;
  /** A linked bank entry that was money out, turned into a transfer to the card (restored on reversal). */
  convertedFromExpense?: boolean;
}

/**
 * What happened to a goal's money. Contributions add to it; withdrawals, money spent on what the goal
 * was for ('expense') and moves to another goal take from it. Older entries have no kind: they are
 * regular contributions.
 */
export type GoalEntryKind = 'regular' | 'additional' | 'automatic' | 'bonus' | 'challenge' | 'withdrawal' | 'expense' | 'reallocation_in' | 'reallocation_out';
/**
 * How the money got there. 'transfer': this entry created a transfer between accounts. 'linked': an
 * entry already in your accounts. 'assigned': money already in the goal's account was given to the
 * goal (a savings allocation; no money moved).
 */
export type GoalEntryMethod = 'transfer' | 'linked' | 'assigned';

export interface GoalContribution extends BaseRecord {
  goalId: string;
  date: ISODate;
  /** Always positive; the kind says which way it went. */
  amountCents: Cents;
  /** The other account for a transfer (where the money came from or went to). */
  accountId?: string | null;
  transactionId?: string | null;
  kind?: GoalEntryKind;
  /** Change to the goal's saved amount (negative = taken out). */
  effectCents?: Cents;
  method?: GoalEntryMethod;
  /** True when recording this entry created its transaction (reversing removes it). */
  createdTransaction?: boolean;
  /** The two halves of a move between goals share this id. */
  reallocationId?: string | null;
  /** Sinking funds that repeat: which round this belongs to (1 = the first). */
  cycle?: number;
  challengeId?: string | null;
  challengeEntryId?: string | null;
  /** The paycheck allocation this contribution settled, if any. */
  allocationId?: string | null;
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
  /**
   * A usage-based subscription with a monthly spending limit: charges vary, up to this much a month.
   * When set, the subscription is budgeted at this limit (not its base price) and reserved from
   * paychecks as a monthly allowance instead of one renewal charge.
   */
  budgetCapCents?: Cents | null;
  /** With a monthly limit: how much each paycheck sets aside toward it (the limit at most, per month). */
  reservePerPaycheckCents?: Cents | null;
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
  /** Text in the merchant/name, matched without case (empty = any merchant, when another condition is set). */
  match: string;
  matchType: 'contains' | 'equals';
  /** Optional extra conditions; every condition that is set must match. */
  descriptionMatch?: string | null;
  minAmountCents?: Cents | null;
  maxAmountCents?: Cents | null;
  accountId?: string | null;
  /** How many entries it has filled in (kept for the history). */
  appliedCount?: number | null;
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

export type DebtType =
  | 'credit_card' | 'line_of_credit' | 'personal' | 'auto' | 'student_loan' | 'mortgage'
  | 'affirm' | 'afterpay' | 'klarna' | 'installment' | 'medical' | 'other';
export type DebtStatus = 'active' | 'paused' | 'paid_off' | 'closed';

export interface Debt extends BaseRecord {
  name: string;
  debtType: DebtType;
  /** The bank, lender or service (for example the card issuer, or Affirm). */
  lender?: string;
  /** What is owed now, as a statement shows it (interest charged is included). For a debt linked to a tracked account, the account's balance is used instead. */
  balanceCents: Cents;
  /** What was owed at the start (the purchase amount for buy now, pay later), used for progress. */
  originalBalanceCents?: Cents | null;
  /** The principal part of the balance, when known. */
  principalCents?: Cents | null;
  aprBps?: number | null;
  minimumPaymentCents: Cents;
  /** What you plan to pay each time, if more than the minimum (or the fixed loan payment). */
  scheduledPaymentCents?: Cents | null;
  nextDueDate?: ISODate | null;
  creditLimitCents?: Cents | null;
  /** Loan term in months. */
  termMonths?: number | null;
  originationDate?: ISODate | null;
  promoAprBps?: number | null;
  promoEndDate?: ISODate | null;
  autopay?: boolean;
  /** The income whose paychecks cover this debt. */
  incomeSourceId?: string | null;
  /** The account payments usually come from. */
  paymentAccountId?: string | null;
  /** The tracked card or loan account this debt is (its balance comes from the ledger). */
  accountId?: string | null;
  /** The date the balance was last confirmed. */
  balanceAsOf?: ISODate | null;
  status?: DebtStatus;
  /** Merchant, for a buy now, pay later purchase. */
  merchant?: string;
  /** Position in a custom repayment order (lower first). */
  priorityOrder?: number | null;
  /** Student loans and similar: deferred means no payments are due yet (for example while in school). */
  repaymentStatus?: 'repaying' | 'deferred' | null;
  /** When repayment is expected to start (deferred loans). */
  repaymentStartDate?: ISODate | null;
}

/** Interest rate history: every rate change, promotional rates included. */
export interface DebtRateChange extends BaseRecord {
  debtId: string;
  date: ISODate;
  aprBps: number;
  kind: 'standard' | 'promo_start' | 'promo_end' | 'change';
}

/** One scheduled installment (buy now, pay later and fixed payment plans). */
export interface DebtInstallment extends BaseRecord {
  debtId: string;
  seq: number;
  dueDate: ISODate;
  amountCents: Cents;
  /** Interest included in this installment, if the plan charges any. */
  interestCents: Cents;
}

/** A snapshot of a debt's balance, kept whenever it changes (for history and utilization). */
export interface DebtBalance extends BaseRecord {
  debtId: string;
  date: ISODate;
  balanceCents: Cents;
  creditLimitCents?: Cents | null;
  source: 'opening' | 'entry' | 'update' | 'reconcile' | 'migration';
}

export type RepaymentMethod = 'snowball' | 'avalanche' | 'custom' | 'minimum' | 'target';
export type PaymentFrequency = 'monthly' | 'biweekly' | 'weekly';

/** Your repayment plan: the method, the extra amount and (for custom) the order. */
export interface DebtStrategy extends BaseRecord {
  name: string;
  method: RepaymentMethod;
  /** Extra on top of the required payments, per payment period. */
  extraCents: Cents;
  frequency: PaymentFrequency;
  customOrder: string[];
  targetDate?: ISODate | null;
  /** The plan you follow (only one). Others are saved for comparison. */
  active: boolean;
}

export type LumpSumSource = 'bonus' | 'tax_refund' | 'retention_bonus' | 'other';

/** A saved what-if: always hypothetical, never applied to your records. */
export interface DebtSimulation extends BaseRecord {
  name: string;
  method: RepaymentMethod;
  extraCents: Cents;
  frequency: PaymentFrequency;
  customOrder: string[];
  targetDate?: ISODate | null;
  lumpSums: Array<{ id: string; date: ISODate; amountCents: Cents; debtId: string | null; source: LumpSumSource; label: string }>;
  rateOverrides: Array<{ debtId: string; aprBps: number }>;
}

export type MilestoneKind = 'repaid_amount' | 'percent' | 'debt_paid' | 'debt_free' | 'custom_amount';

export interface DebtMilestone extends BaseRecord {
  kind: MilestoneKind;
  label: string;
  /** For amounts repaid. */
  amountCents?: Cents | null;
  /** For a share of debt eliminated. */
  percentBps?: number | null;
  /** For one debt paid off. */
  debtId?: string | null;
  enabled: boolean;
  /** Kept once reached, even if new debt is added later. */
  achievedAt?: ISODate | null;
  /** Shown (or dismissed) once. */
  celebratedAt?: string | null;
}

export type GoalType =
  | 'emergency' | 'vacation' | 'vehicle' | 'education' | 'home' | 'medical' | 'holiday' | 'gifts' | 'annual_bills' | 'retirement' | 'purchase' | 'custom';
export type GoalStatus = 'active' | 'paused' | 'completed';
export type ContributionFrequency = 'per_paycheck' | 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';

/** Which essential costs an emergency fund is measured against. null lists mean "everything marked essential". */
export interface EssentialSelection {
  /** Bills to count (null = every bill marked essential). */
  billIds: string[] | null;
  /** Count required debt payments. */
  includeDebts: boolean;
  /** Spending categories to count (null = every category marked essential). Others only when chosen. */
  categoryIds: string[] | null;
}

/** One finished round of a repeating sinking fund, kept as history. */
export interface GoalCycle {
  cycle: number;
  dueDate: ISODate;
  targetCents: Cents;
  /** Saved by the time the expense was paid (including what was spent). */
  fundedCents: Cents;
  spentCents: Cents;
  closedOn: ISODate;
}

export interface Goal extends BaseRecord {
  name: string;
  /** 'sinking_fund' and 'other' come from earlier versions (version 9 moves them to 'custom'). */
  goalType: GoalType | 'sinking_fund' | 'other';
  targetCents: Cents;
  /** Money in the goal now. */
  savedCents: Cents;
  /** What was already saved when the goal was set up (not counted as a contribution). */
  startingCents?: Cents;
  status?: GoalStatus;
  completedAt?: ISODate | null;
  /** Planned amount to set aside each month (reserved in safe-to-spend). Kept in step with the contribution plan. */
  monthlyContributionCents?: Cents | null;
  /** The contribution plan: this much, this often. */
  contributionCents?: Cents | null;
  contributionFrequency?: ContributionFrequency | null;
  /** The paycheck it is funded from. */
  incomeSourceId?: string | null;
  targetDate?: ISODate | null;
  priority: 'high' | 'medium' | 'low';
  /** Your own order (lower first). */
  sortOrder?: number;
  /** The real account the money is kept in. Several goals can share one account. */
  accountId?: string | null;
  color?: string | null;
  icon?: string | null;
  /** A sinking fund: saving for a known expense on a known date (the target date). */
  sinkingFund?: boolean;
  /** The expense comes back every year: after it is paid the fund starts its next round. */
  repeatsYearly?: boolean;
  /** The bill this fund pays, if any. */
  billId?: string | null;
  /** Spent on what the goal was for in this round; counts as progress, not as a setback. */
  spentCents?: Cents;
  /** Which round a repeating fund is on (1 = first). */
  cycle?: number;
  cycles?: GoalCycle[];
  /** Emergency funds: a fixed amount, or a number of months of essential costs. */
  emergencyBasis?: 'fixed' | 'months' | null;
  emergencyMonths?: number | null;
  essentials?: EssentialSelection | null;
}

/** A milestone for one goal (goalId) or for all savings together (goalId null). Kept once reached. */
export interface GoalMilestone extends BaseRecord {
  goalId: string | null;
  kind: 'percent' | 'amount' | 'completed';
  label: string;
  percentBps?: number | null;
  amountCents?: Cents | null;
  enabled: boolean;
  achievedAt?: ISODate | null;
  celebratedAt?: string | null;
}

export type ChallengeKind = 'envelopes' | 'weeks52' | 'monthly' | 'no_spend' | 'round_up' | 'custom';
export type ChallengeFrequency = 'any' | 'daily' | 'weekly' | 'biweekly' | 'monthly';

/**
 * A savings challenge. Its slots (envelopes, weeks, months, days) each have an amount:
 * the starting amount plus the increment for each slot after the first. Picking a slot never
 * records money; a contribution is recorded only when you say so.
 */
export interface SavingsChallenge extends BaseRecord {
  name: string;
  kind: ChallengeKind;
  /** Where its money goes (optional). */
  goalId?: string | null;
  status: 'active' | 'paused' | 'completed';
  startDate: ISODate;
  frequency: ChallengeFrequency;
  /** Number of envelopes, weeks, months or days. 0 = open-ended (round-ups). */
  slotCount: number;
  startCents: Cents;
  incrementCents: Cents;
  /** Round-ups: round each purchase up to this (100 = the next dollar). */
  roundToCents?: Cents | null;
  pausedAt?: ISODate | null;
  completedAt?: ISODate | null;
}

/** A slot done in a challenge (or a round-up batch, slot null). */
export interface ChallengeEntry extends BaseRecord {
  challengeId: string;
  slot: number | null;
  date: ISODate;
  amountCents: Cents;
  /** The goal contribution recorded with it (none when it was only marked done). */
  contributionId?: string | null;
  /** Round-ups: the purchases it covered. */
  transactionIds?: string[];
}

/** How savings come out of each paycheck in the Paycheck Planner: a percentage or a fixed amount. */
export interface SavingsRule extends BaseRecord {
  goalId: string;
  kind: 'percent' | 'fixed';
  percentBps?: number | null;
  amountCents?: Cents | null;
  /** Only paychecks from this income (null = every paycheck). */
  incomeSourceId?: string | null;
  enabled: boolean;
  sortOrder: number;
}

// ---------------------------------------------------------------- Phase 10: financial calendar

/** Every kind of event the calendar shows. Most are generated from other records and never stored as events. */
export type CalendarEventType =
  | 'payday' | 'bill' | 'subscription' | 'debt' | 'installment' | 'savings' | 'sinking' | 'trial' | 'cancel_deadline'
  | 'promo' | 'goal' | 'routine' | 'task' | 'custom';

/** A custom financial event you add yourself (the only events stored as events). */
export interface CustomCalendarEvent extends BaseRecord {
  title: string;
  /** The first (or only) date. */
  date: ISODate;
  frequency: Frequency;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  /** Last date it repeats on (inclusive). */
  endDate?: ISODate | null;
  /** Money in, money out, or no money. */
  direction: 'in' | 'out' | 'none';
  amountCents?: Cents | null;
  accountId?: string | null;
  categoryId?: string | null;
  color?: string | null;
  /** Days before to remind; null uses the setting for custom events. */
  reminderOffsets?: number[] | null;
  /** Count the amount in the cash-flow projection (as planned spending or expected income). */
  inForecast?: boolean;
  /** Something to do, which can be ticked off or moved to another day. */
  isTask?: boolean;
}

/**
 * What you did with one generated calendar event: ticked off, moved (tasks only), snoozed, its own
 * reminder days or a note. Keyed by the event's stable key, so it never copies the financial record.
 */
export interface CalendarEventState extends BaseRecord {
  eventKey: string;
  eventType: CalendarEventType;
  /** The event's date when this was saved. */
  eventDate: ISODate;
  completedAt?: string | null;
  /** A task moved to another day. Never changes a bill, subscription or debt due date. */
  postponedTo?: ISODate | null;
  /** Reminders for this event are quiet until this date and time (ISO). */
  snoozedUntil?: string | null;
  /** Reminders for this event turned off or set to their own days. */
  remindersOff?: boolean;
  reminderOffsets?: number[] | null;
  /** The reminder for this occurrence was dismissed. */
  dismissedAt?: string | null;
}

export type FinancialRoutineKind = 'daily' | 'weekly' | 'payday' | 'monthly' | 'quarterly' | 'annual' | 'custom';
export interface RoutineStep { id: string; label: string }

/** A repeating checklist: daily, weekly, on payday, monthly or on your own schedule. */
export interface FinancialRoutine extends BaseRecord {
  name: string;
  kind: FinancialRoutineKind;
  steps: RoutineStep[];
  /** Weekly: 0 = Sunday … 6 = Saturday. */
  weekday?: number | null;
  /** Monthly: day of the month (29–31 become the last day in shorter months). */
  monthDay?: number | null;
  /** Payday: one income, or every payday when empty. */
  incomeSourceId?: string | null;
  /** First date (and the anchor for a custom schedule). */
  startDate: ISODate;
  frequency?: Frequency | null;
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  status: 'active' | 'paused' | 'disabled';
  /** Paused: picks up again on this date (none = until resumed). */
  pausedUntil?: ISODate | null;
  reminderOffsets?: number[] | null;
  sortOrder: number;
  color?: string | null;
  /** Preferred time to do it ("HH:MM", empty = no preference). Reminders use it. */
  preferredTime?: string | null;
  /** About how long it takes, in minutes. */
  durationMinutes?: number | null;
  /** Remind me: false turns its reminders off without changing anything else. */
  remindersOn?: boolean | null;
  /** The template it was made from, if any. */
  templateId?: string | null;
}

/** One time a routine is due, with your progress. Moving it keeps the ticks. */
export interface RoutineRun extends BaseRecord {
  routineId: string;
  /** The date the schedule gave. */
  scheduledDate: ISODate;
  /** The date it is due (moved, or the scheduled date). */
  dueDate: ISODate;
  done: string[];
  completedAt?: string | null;
  skipped?: boolean;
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
// ---------------------------------------------------------------- reports (version 11)

/** What a money-in entry is, so reports never count a refund, a reimbursement or a loan as earned income. */
export type IncomeNature = 'earned' | 'reimbursement' | 'borrowed' | 'gift' | 'other';

export type ReviewStepId = 'reconcile' | 'income' | 'spending' | 'bills' | 'debts' | 'savings' | 'wins' | 'improve' | 'budget';

/** Figures frozen when a monthly review is finished, so the record stays as it was. */
export interface ReviewSummary {
  incomeCents: Cents;
  spendingCents: Cents;
  savedCents: Cents;
  debtRepaidCents: Cents;
  netWorthCents: Cents | null;
  overBudgetCount: number;
}

export interface MonthlyReview extends BaseRecord {
  /** "YYYY-MM": the month being reviewed (one review per month). */
  month: string;
  /** The step to resume at. */
  step: number;
  done: ReviewStepId[];
  /** Short notes per step. */
  stepNotes: Partial<Record<ReviewStepId, string>>;
  accomplishments: string[];
  /** One area to work on next month. */
  improvement: string;
  /** Personal reflections. */
  reflection: string;
  startedAt: string;
  completedAt: string | null;
  summary: ReviewSummary | null;
}

export type InsightConfidence = 'verified' | 'possible';
export type InsightStatus = 'new' | 'seen' | 'dismissed' | 'confirmed';

/** What you did with an insight (the insight itself is worked out from the records each time). */
export interface InsightState extends BaseRecord {
  insightKey: string;
  kind: string;
  title: string;
  confidence: InsightConfidence;
  status: InsightStatus;
  firstSeen: ISODate;
  lastSeen: ISODate;
}

/** Month-end figures kept for history (the ledger stays the source; this keeps what estimates said at the time). */
export interface ReportSnapshot extends BaseRecord {
  month: string;
  takenAt: string;
  netWorthCents: Cents;
  assetsCents: Cents;
  liabilitiesCents: Cents;
  liquidCents: Cents;
  retirementCents: Cents;
  investmentCents: Cents;
  incomeCents: Cents;
  spendingCents: Cents;
  savedCents: Cents;
  debtBalanceCents: Cents;
  /** Estimated payoff month per debt at the time ("YYYY-MM", or null with no estimate). */
  payoffEstimates: Record<string, string | null>;
  debtFreeMonth: string | null;
  budgets: Array<{ categoryId: string; budgetedCents: Cents; actualCents: Cents }>;
  staleAccounts: number;
  unknownAccounts: number;
}

/** A saved report layout. */
export interface ReportView extends BaseRecord {
  name: string;
  config: Record<string, unknown>;
}

export type HabitId = 'logging' | 'weekly_review' | 'payday_planning' | 'budget_prep' | 'savings' | 'debt_recording' | 'subscription_review';

/** A habit marked as done by hand for one period (most habits are worked out from the records). */
export interface HabitEntry extends BaseRecord {
  habit: HabitId;
  /** The week ("YYYY-MM-DD" start) or month ("YYYY-MM") it counts for. */
  periodKey: string;
  date: ISODate;
}


// ---------------------------------------------------------------- automation and support (version 12)

export type AutomationKey =
  | 'bill_generation' | 'subscription_renewals' | 'paycheck_scheduling' | 'allocation_suggestions' | 'savings_schedule' | 'debt_schedule'
  | 'review_routines' | 'payment_reminders' | 'budget_alerts' | 'shortfall_alerts' | 'reconciliation' | 'categorization';

export type AutomationRunStatus = 'success' | 'nothing' | 'failed' | 'skipped' | 'undone';
export type AutomationTrigger = 'open' | 'schedule' | 'manual' | 'catch_up';

/** One automation and its settings. One record per automation (created on first run). */
export interface AutomationRule extends BaseRecord {
  key: AutomationKey;
  enabled: boolean;
  settings: Record<string, number | boolean | string>;
  lastRunAt: string | null;
  lastStatus: AutomationRunStatus | null;
  nextRunAt: string | null;
  /** Failures in a row (reset after a run that works). */
  failureCount: number;
  lastError: string | null;
  /** Another tab is running it until this time (prevents two runs at once). */
  leaseUntil: string | null;
}

export interface RecordRef { table: RecordTableName; id: string }

/** What one run did, so it can be read later and, where it changed records, undone. */
export interface AutomationRun extends BaseRecord {
  automationKey: AutomationKey;
  trigger: AutomationTrigger;
  startedAt: string;
  finishedAt: string;
  status: AutomationRunStatus;
  /** Plain-language summary of what happened. */
  summary: string;
  /** Records it made (due dates, reminders): never payments, income or transfers. */
  created: RecordRef[];
  /** Records it changed, with their earlier values (used to undo). */
  changed: Array<{ table: RecordTableName; before: Record<string, unknown> }>;
  notifications: number;
  error: string | null;
  /** Retry number (1 = first try). */
  attempt: number;
  /** The device's time zone when it ran. */
  timeZone: string;
}

export type NotificationKind =
  | 'bill' | 'payday' | 'subscription' | 'trial' | 'debt' | 'savings' | 'routine' | 'custom'
  | 'allocation' | 'budget' | 'shortfall' | 'reconcile' | 'categorize' | 'system';
export type NotificationCategory = 'action' | 'upcoming' | 'review' | 'info';
export type NotificationStatus = 'open' | 'completed' | 'dismissed';

/** One message in the inbox. The dedupe key means the same message is never created twice. */
export interface AppNotification extends BaseRecord {
  dedupeKey: string;
  kind: NotificationKind;
  category: NotificationCategory;
  status: NotificationStatus;
  title: string;
  body: string;
  /** Page to open (in the app). */
  href: string | null;
  /** The date it is about (a due date, a payday). */
  eventDate: ISODate | null;
  source: RecordRef | null;
  automationKey: AutomationKey | null;
  /** Hidden until this time. */
  snoozedUntil: string | null;
  resolvedAt: string | null;
  /** When a device notification was shown for it (only while Steady is open). */
  deliveredAt: string | null;
}

export type ScheduledReminderStatus = 'pending' | 'delivered' | 'cancelled' | 'replaced';

/** A reminder planned for a time. When the time comes it becomes an inbox message (once). */
export interface ScheduledReminder extends BaseRecord {
  dedupeKey: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  eventKey: string;
  eventDate: ISODate;
  /** Days before the event (0 = on the day; negative = a repeat while overdue). */
  offsetDays: number;
  /** When it should show, as an instant. */
  fireAt: string;
  status: ScheduledReminderStatus;
  source: RecordRef | null;
  notificationId: string | null;
  /** Why it was cancelled or replaced, in plain words. */
  reason: string | null;
}

/** A reusable routine. */
export interface RoutineTemplate extends BaseRecord {
  name: string;
  kind: FinancialRoutineKind;
  steps: string[];
  preferredTime: string;
  durationMinutes: number | null;
  reminderOffsets: number[] | null;
}

/** One tick, untick or skip of a routine step: the checklist history. */
export interface ChecklistLog extends BaseRecord {
  routineId: string;
  scheduledDate: ISODate;
  stepId: string;
  stepLabel: string;
  action: 'done' | 'undone' | 'skipped' | 'later';
  at: string;
}

export type PriorityStatus = 'active' | 'dismissed' | 'snoozed';

/** What you did with a suggested priority (the priority itself is worked out from the records). */
export interface PriorityState extends BaseRecord {
  priorityKey: string;
  title: string;
  rule: string;
  status: PriorityStatus;
  snoozedUntil: ISODate | null;
  /** Your own order (lower first); null = the suggested order. */
  rank: number | null;
  lastSeen: ISODate;
}

export type ResetMode = 'quick' | 'full';
export type ResetStepId = 'balances' | 'obligations' | 'transactions' | 'payments' | 'funds' | 'allocations' | 'next';

/** A financial reset in progress or finished. Nothing in it changes other records by itself. */
export interface ResetSession extends BaseRecord {
  mode: ResetMode;
  step: number;
  done: ResetStepId[];
  skipped: ResetStepId[];
  /** Days since the last activity when it started. */
  gapDays: number;
  startedAt: string;
  completedAt: string | null;
  stepNotes: Partial<Record<ResetStepId, string>>;
  /** The priority chosen at the end. */
  nextPriority: string;
}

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
  debtRateChanges: DebtRateChange;
  debtInstallments: DebtInstallment;
  debtBalances: DebtBalance;
  debtStrategies: DebtStrategy;
  debtSimulations: DebtSimulation;
  debtMilestones: DebtMilestone;
  goalMilestones: GoalMilestone;
  savingsChallenges: SavingsChallenge;
  challengeEntries: ChallengeEntry;
  savingsRules: SavingsRule;
  calendarEvents: CustomCalendarEvent;
  calendarEventStates: CalendarEventState;
  financialRoutines: FinancialRoutine;
  routineRuns: RoutineRun;
  monthlyReviews: MonthlyReview;
  insightStates: InsightState;
  reportSnapshots: ReportSnapshot;
  reportViews: ReportView;
  habitEntries: HabitEntry;
  automations: AutomationRule;
  automationRuns: AutomationRun;
  notifications: AppNotification;
  scheduledReminders: ScheduledReminder;
  routineTemplates: RoutineTemplate;
  checklistLogs: ChecklistLog;
  priorityStates: PriorityState;
  resetSessions: ResetSession;
}

export type RecordTableName = keyof RecordTables;
export type AnyRecord = RecordTables[RecordTableName];

/** Input for creating a record: system fields are filled in automatically. */
export type NewRecord<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<Pick<BaseRecord, 'notes' | 'isDemo' | 'id'>>;
