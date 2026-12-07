import { DEBT_TYPE_LABELS, ENTRY_LABELS, isBnpl, isInstallment, isLoan, isRevolving } from '../finance/debtTypes';
import { FREQUENCIES, FREQUENCY_LABELS } from '../lib/recurrence';
import type { RecordTableName } from './types';
import { ACCOUNT_COLORS, ACCOUNT_ICONS, ACCOUNT_TYPE_ORDER, ACCOUNT_TYPES, fieldApplies, PURPOSE_LABELS, type AccountDetailField } from '../finance/accountTypes';

/**
 * Entity definitions are the single source of truth for every record type.
 * Forms, tables, validation, search, filters and CSV import/export are all
 * generated from these, so a new field or a new module is added in one place.
 */
export type FieldType = 'text' | 'textarea' | 'money' | 'date' | 'select' | 'boolean' | 'percent' | 'integer' | 'reference';

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Shown under the input. Short, plain language. */
  help?: string;
  placeholder?: string;
  options?: FieldOption[];
  /** For type "reference": which table the id points to. */
  ref?: RecordTableName;
  defaultValue?: unknown;
  min?: number;
  max?: number;
  /** Show as a column in record lists. */
  column?: boolean;
  /** Shorter header for tables (defaults to label). */
  shortLabel?: string;
  /** Include in the free-text search. */
  searchable?: boolean;
  /** Offer as a filter drop-down (select / boolean / reference fields). */
  filterable?: boolean;
  /** Optional fields default to the collapsed "More details" area; set true to keep it in the main area. */
  primary?: boolean;
  /** Not editable in the generic form (managed by a specialised screen). */
  hidden?: boolean;
  /** Only relevant when this returns true (e.g. credit limit for credit cards). Otherwise hidden, not validated, and stored empty. */
  when?: (values: Record<string, unknown>) => boolean;
  /** Other CSV column names that mean this field. */
  aliases?: string[];
  /** A blank date becomes today (used where a date is always needed but rarely changed). */
  blankIsToday?: boolean;
}

export interface EntityDef {
  table: RecordTableName;
  singular: string;
  plural: string;
  /** Field used as the record's display name. */
  titleField: string;
  fields: FieldDef[];
  defaultSort: { field: string; direction: 'asc' | 'desc' };
  /** Rules that involve more than one field. Returns field key -> message. */
  validate?: (values: Record<string, unknown>) => Record<string, string>;
}

const opts = (pairs: Record<string, string>): FieldOption[] => Object.entries(pairs).map(([value, label]) => ({ value, label }));

/** Every schedule, including custom (bills). */
export const ALL_FREQUENCY_OPTIONS = FREQUENCIES.map((value) => ({ value, label: FREQUENCY_LABELS[value] }));
/** Schedules for subscriptions, income and reminders (no custom interval). */
export const FREQUENCY_OPTIONS = ALL_FREQUENCY_OPTIONS.filter((o) => o.value !== 'custom');
export const SUBSCRIPTION_STATUS_OPTIONS = opts({
  active: 'Active', trial: 'Free trial', paused: 'Paused', considering: 'Thinking about canceling', cancel_scheduled: 'Cancellation scheduled', cancelled: 'Canceled', expired: 'Ended',
});
export const IMPORTANCE_OPTIONS = opts({ essential: 'Essential', frequent: 'Used often', occasional: 'Used sometimes', rare: 'Rarely used' });
export const USAGE_OPTIONS = opts({ daily: 'Most days', weekly: 'Every week', monthly: 'A few times a month', rarely: 'Rarely', not_lately: 'Not lately' });
export const ANSWER_OPTIONS = opts({ yes: 'Yes', no: 'No', unsure: 'Not sure' });
export const DECISION_OPTIONS = opts({ keep: 'Keep it', downgrade: 'Move to a cheaper plan', pause: 'Pause it', cancel: 'Cancel it', undecided: 'Decide later' });
export const WEEKEND_RULE_OPTIONS = opts({ none: 'Keep the date', before: 'Move to the Friday before', after: 'Move to the Monday after' });
export const PAYCHECK_SPLIT_OPTIONS = opts({ '1': 'All from one paycheck', '2': 'Split across 2 paychecks', '3': 'Split across 3 paychecks', '4': 'Split across 4 paychecks' });

export const ACCOUNT_TYPE_OPTIONS: FieldOption[] = ACCOUNT_TYPE_ORDER.map((value) => ({ value, label: ACCOUNT_TYPES[value].label }));
const applies = (field: AccountDetailField) => (v: Record<string, unknown>) => fieldApplies(v.type as string, field);

export const TRANSACTION_KIND_OPTIONS = opts({
  expense: 'Money out (purchase)',
  income: 'Money in',
  transfer: 'Transfer or repayment',
  refund: 'Refund',
  interest: 'Interest or fee charged',
  adjustment: 'Balance adjustment',
});

export const BUDGET_PERIOD_OPTIONS = opts({ weekly: 'Weekly', paycheck: 'Each paycheck', monthly: 'Monthly', custom: 'Custom' });
export const NECESSITY_OPTIONS = opts({ essential: 'Essential', discretionary: 'Discretionary' });
export const PLANNED_OPTIONS = opts({ planned: 'Planned', unplanned: 'Unplanned' });
export const CATEGORY_COLOR_OPTIONS = opts({ blue: 'Blue', green: 'Green', purple: 'Purple', ochre: 'Ochre', blush: 'Blush', sage: 'Sage', slate: 'Slate', charcoal: 'Charcoal' });
export const PRIORITY_OPTIONS = opts({ high: 'High', medium: 'Medium', low: 'Low' });
export const INCOME_TYPE_OPTIONS = opts({
  employment: 'Regular job', military: 'Military pay', bonus: 'Bonus', additional: 'Additional job', household: 'Household contribution', reimbursement: 'Reimbursement', other: 'Other income',
});
/** Pay schedules: everything except "custom" uses its own wording; irregular income is a separate switch. */
export const INCOME_FREQUENCY_OPTIONS = ALL_FREQUENCY_OPTIONS;
export const ALLOCATION_GROUP_OPTIONS = opts({
  bills: 'Bills', debts: 'Debt payments', essentials: 'Essential living costs', savings: 'Savings and goals', discretionary: 'Personal and flexible spending',
  extra_debt: 'Extra debt repayment', buffer: 'Financial buffer', other: 'Other',
});
export const ENVELOPE_PURPOSE_OPTIONS = opts({
  groceries: 'Groceries', transportation: 'Transportation', household: 'Household', personal: 'Personal spending', buffer: 'Financial buffer',
  extra_debt: 'Extra debt repayment', sinking: 'Sinking fund', other: 'Other',
});
export const ENVELOPE_TARGET_OPTIONS = opts({ paycheck: 'Each paycheck', month: 'Each month', total: 'A total to build up' });

export const DEBT_TYPE_OPTIONS = opts(DEBT_TYPE_LABELS);
export const DEBT_STATUS_OPTIONS = opts({ active: 'Paying it down', paused: 'Paused', paid_off: 'Paid off', closed: 'Closed' });
export const DEBT_ENTRY_OPTIONS = opts(ENTRY_LABELS);
export const REPAYMENT_METHOD_OPTIONS = opts({ snowball: 'Smallest balance first (snowball)', avalanche: 'Highest interest first (avalanche)', custom: 'My own order', minimum: 'Minimum payments only', target: 'Debt-free by a date' });
export const PAYMENT_FREQUENCY_OPTIONS = opts({ monthly: 'Monthly', biweekly: 'Every two weeks', weekly: 'Weekly' });

export const GOAL_TYPE_LABELS: Record<string, string> = {
  emergency: 'Emergency fund', vacation: 'Vacation', vehicle: 'Vehicle maintenance', education: 'Education', home: 'Home purchase', medical: 'Medical expenses',
  holiday: 'Holiday spending', gifts: 'Gifts', annual_bills: 'Annual bills', retirement: 'Retirement', purchase: 'Large purchase', custom: 'Custom',
};
const GOAL_TYPE_OPTIONS = [...opts(GOAL_TYPE_LABELS), { value: 'sinking_fund', label: 'Planned expense (earlier version)' }, { value: 'other', label: 'Other (earlier version)' }];
export const CONTRIBUTION_FREQUENCY_LABELS: Record<string, string> = {
  per_paycheck: 'Each paycheck', weekly: 'Weekly', biweekly: 'Every two weeks', semimonthly: 'Twice a month', monthly: 'Monthly', quarterly: 'Every three months', yearly: 'Yearly',
};
const CONTRIBUTION_FREQUENCY_OPTIONS = opts(CONTRIBUTION_FREQUENCY_LABELS);
export const GOAL_ENTRY_LABELS: Record<string, string> = {
  regular: 'Regular contribution', additional: 'Extra contribution', automatic: 'Automatic transfer', bonus: 'Bonus or windfall', challenge: 'Savings challenge',
  withdrawal: 'Withdrawal', expense: 'Spent on what it was for', reallocation_in: 'Moved in from another goal', reallocation_out: 'Moved to another goal',
};
const GOAL_ENTRY_OPTIONS = opts(GOAL_ENTRY_LABELS);
export const CHALLENGE_KIND_LABELS: Record<string, string> = {
  envelopes: 'Envelope challenge', weeks52: '52-week challenge', monthly: 'Monthly challenge', no_spend: 'No-spend savings', round_up: 'Round-ups', custom: 'Custom challenge',
};
const CHALLENGE_KIND_OPTIONS = opts(CHALLENGE_KIND_LABELS);

const notesField: FieldDef = { key: 'notes', label: 'Notes', type: 'textarea', searchable: true };

export const ENTITIES: Record<RecordTableName, EntityDef> = {
  accounts: {
    table: 'accounts',
    singular: 'account',
    plural: 'accounts',
    titleField: 'name',
    defaultSort: { field: 'name', direction: 'asc' },
    validate: (v) => {
      const errors: Record<string, string> = {};
      if (typeof v.creditLimitCents === 'number' && v.creditLimitCents < 0) errors.creditLimitCents = 'Enter the limit as a positive amount.';
      if (typeof v.minimumPaymentCents === 'number' && v.minimumPaymentCents < 0) errors.minimumPaymentCents = 'Enter a positive amount.';
      if (v.purpose === 'goal' && !v.goalId) errors.goalId = 'Choose the goal, or pick a different purpose.';
      return errors;
    },
    fields: [
      { key: 'name', label: 'Account nickname', shortLabel: 'Account', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Everyday checking', aliases: ['Account name', 'Name'] },
      { key: 'type', label: 'Account type', shortLabel: 'Type', type: 'select', required: true, options: ACCOUNT_TYPE_OPTIONS, defaultValue: 'checking', column: true, filterable: true, aliases: ['Type'] },
      { key: 'customIsLiability', label: 'This is money I owe', type: 'boolean', defaultValue: false, primary: true, when: applies('customIsLiability'), help: 'Turn on for a debt, so its balance counts as owed.' },
      { key: 'openingBalanceCents', label: 'Starting balance', type: 'money', primary: true, aliases: ['Current balance', 'Balance', 'Opening balance'], help: 'The balance on the start date. For a new account, use today’s balance. For cards and loans, enter what you owe. Leave blank to finish later.' },
      { key: 'openingDate', label: 'Start date', type: 'date', defaultValue: '@today', blankIsToday: true, primary: true, help: 'Entries dated on or after this day change the balance.' },
      { key: 'institution', label: 'Financial institution', shortLabel: 'Institution', type: 'text', column: true, searchable: true, primary: true, when: applies('institution'), aliases: ['Bank or provider', 'Bank'] },
      { key: 'creditLimitCents', label: 'Credit limit', type: 'money', primary: true, when: applies('creditLimitCents') },
      { key: 'minimumPaymentCents', label: 'Minimum payment', type: 'money', primary: true, when: applies('minimumPaymentCents') },
      { key: 'paymentDueDate', label: 'Next payment due', type: 'date', primary: true, when: applies('paymentDueDate') },
      { key: 'aprBps', label: 'Interest rate (%)', type: 'percent', min: 0, max: 100, when: applies('aprBps'), help: 'APR for cards and loans, APY for savings. Optional.' },
      { key: 'purpose', label: 'What this account is for', shortLabel: 'Purpose', type: 'select', options: opts(PURPOSE_LABELS), filterable: true },
      { key: 'goalId', label: 'Savings goal', type: 'reference', ref: 'goals', when: (v) => v.purpose === 'goal' },
      { key: 'groupId', label: 'Group', type: 'reference', ref: 'accountGroups', filterable: true, help: 'Optional. Groups are made on the Accounts page.' },
      { key: 'excludeFromAvailable', label: 'Leave out of “available to spend”', type: 'boolean', defaultValue: false, when: applies('excludeFromAvailable'), help: 'For example, an account kept only for bills.' },
      { key: 'includeInNetWorth', label: 'Include in net worth', type: 'boolean', defaultValue: true },
      { key: 'hideBalance', label: 'Hide this balance until I choose to show it', type: 'boolean', defaultValue: false },
      { key: 'icon', label: 'Icon', type: 'select', options: opts(ACCOUNT_ICONS) },
      { key: 'color', label: 'Colour', type: 'select', options: opts(ACCOUNT_COLORS) },
      { key: 'balanceAsOf', label: 'Balance last confirmed', type: 'date', hidden: true },
      { key: 'sortOrder', label: 'Order', type: 'integer', hidden: true },
      { key: 'draft', label: 'Setup not finished', type: 'boolean', hidden: true, defaultValue: false },
      notesField,
    ],
  },
  accountGroups: {
    table: 'accountGroups',
    singular: 'account group',
    plural: 'account groups',
    titleField: 'name',
    defaultSort: { field: 'sortOrder', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Group name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Household' },
      { key: 'sortOrder', label: 'Order', type: 'integer', hidden: true, defaultValue: 0 },
    ],
  },
  reconciliations: {
    table: 'reconciliations',
    singular: 'reconciliation',
    plural: 'reconciliations',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'accountId', label: 'Account', type: 'reference', ref: 'accounts', required: true, column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true },
      { key: 'statementBalanceCents', label: 'Balance at the bank', type: 'money', required: true, column: true },
      { key: 'ledgerBalanceCents', label: 'Balance in Steady', type: 'money', required: true, column: true },
      { key: 'adjustmentCents', label: 'Adjustment', type: 'money', required: true, column: true },
      { key: 'adjustmentTransactionId', label: 'Adjustment entry', type: 'reference', ref: 'transactions', hidden: true },
      notesField,
    ],
  },
  balanceSnapshots: {
    table: 'balanceSnapshots',
    singular: 'balance snapshot',
    plural: 'balance snapshots',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'accountId', label: 'Account', type: 'reference', ref: 'accounts', required: true, column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true },
      { key: 'balanceCents', label: 'Balance', type: 'money', required: true, column: true },
      { key: 'source', label: 'Recorded because', type: 'select', required: true, options: opts({ opening: 'Account added', reconcile: 'Balance checked', daily: 'Daily record', archive: 'Account archived', migration: 'App update' }), column: true },
    ],
  },
  categories: {
    table: 'categories',
    singular: 'category',
    plural: 'categories',
    titleField: 'name',
    defaultSort: { field: 'name', direction: 'asc' },
    validate: (v) => {
      const errors: Record<string, string> = {};
      if (v.budgetPeriod === 'custom' && v.budgetCents && !v.budgetEveryDays) errors.budgetEveryDays = 'Enter how many days each budget period lasts.';
      return errors;
    },
    fields: [
      { key: 'name', label: 'Category name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Groceries' },
      { key: 'kind', label: 'Used for', type: 'select', required: true, options: opts({ expense: 'Spending', income: 'Income', transfer: 'Transfers' }), defaultValue: 'expense', column: true, filterable: true },
      { key: 'parentId', label: 'Sits under', type: 'reference', ref: 'categories', aliases: ['Parent category'], help: 'Optional. Makes this a subcategory. Budgets are set on the main category.' },
      { key: 'budgetCents', label: 'Budget', type: 'money', column: true, primary: true, min: 0, aliases: ['Monthly budget'], help: 'Optional. Leave blank for no budget.' },
      { key: 'budgetPeriod', label: 'Budget period', shortLabel: 'Period', type: 'select', options: BUDGET_PERIOD_OPTIONS, defaultValue: 'monthly', primary: true, column: true },
      { key: 'budgetEveryDays', label: 'Each period lasts (days)', type: 'integer', min: 1, max: 366, primary: true, when: (v) => v.budgetPeriod === 'custom' },
      { key: 'budgetStart', label: 'First period starts', type: 'date', primary: true, blankIsToday: true, when: (v) => v.budgetPeriod === 'custom' },
      { key: 'budgetIncomeSourceId', label: 'Paycheck', type: 'reference', ref: 'incomeSources', primary: true, when: (v) => v.budgetPeriod === 'paycheck', help: 'Each period runs from one payday to the next.' },
      { key: 'rollover', label: 'Carry unused budget forward', shortLabel: 'Rollover', type: 'boolean', defaultValue: false, primary: true },
      { key: 'warnAtBps', label: 'Let me know at (% used)', type: 'percent', min: 1, max: 100, help: 'Optional. Leave blank to use the setting for all budgets.' },
      { key: 'isEssential', label: 'Essential (needed every month)', shortLabel: 'Essential', type: 'boolean', defaultValue: false, primary: true, column: true, filterable: true, help: 'The rest of an essential budget is set aside in safe-to-spend.' },
      { key: 'color', label: 'Colour', type: 'select', options: CATEGORY_COLOR_OPTIONS },
      { key: 'sortOrder', label: 'Order', type: 'integer', hidden: true },
      { key: 'monthlyBudgetCents', label: 'Monthly budget (earlier versions)', type: 'money', hidden: true },
      notesField,
    ],
  },
  transactions: {
    table: 'transactions',
    singular: 'transaction',
    plural: 'transactions',
    titleField: 'description',
    defaultSort: { field: 'date', direction: 'desc' },
    validate: (v) => {
      const errors: Record<string, string> = {};
      if (typeof v.amountCents === 'number') {
        if (v.kind === 'adjustment' && v.amountCents === 0) errors.amountCents = 'An adjustment needs an amount that is not zero.';
        if (v.kind !== 'adjustment' && v.amountCents <= 0) errors.amountCents = 'Enter an amount greater than zero. The type sets the direction.';
        if (typeof v.interestCents === 'number' && (v.interestCents < 0 || v.interestCents > v.amountCents)) errors.interestCents = 'Interest must be between zero and the payment amount.';
      }
      if (v.kind === 'transfer') {
        if (!v.accountId) errors.accountId = 'Choose the account the money leaves.';
        if (v.transferAccountId && v.transferAccountId === v.accountId) errors.transferAccountId = 'Choose a different account to move money to.';
      }
      if (['refund', 'interest', 'adjustment'].includes(String(v.kind)) && !v.accountId) errors.accountId = 'Choose the account this belongs to.';
      return errors;
    },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'description', label: 'Merchant or name', shortLabel: 'Merchant', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Grocery store', aliases: ['Description', 'Merchant', 'Payee', 'Name'] },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, help: 'Enter a positive amount. For a balance adjustment, use a minus sign to lower the balance.' },
      { key: 'kind', label: 'Type', type: 'select', required: true, options: TRANSACTION_KIND_OPTIONS, defaultValue: 'expense', column: true, filterable: true },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories', column: true, filterable: true, primary: true },
      { key: 'subcategoryId', label: 'Subcategory', type: 'reference', ref: 'categories' },
      { key: 'accountId', label: 'Account', type: 'reference', ref: 'accounts', column: true, filterable: true, primary: true, help: 'For a card purchase, choose the card. For a transfer, the account the money leaves.' },
      { key: 'transferAccountId', label: 'To account', type: 'reference', ref: 'accounts', when: (v) => v.kind === 'transfer', primary: true, help: 'Where the money goes. Paying a credit card or loan? Choose it here. Leave blank if it goes to an account you do not track.' },
      { key: 'status', label: 'Status', type: 'select', options: opts({ cleared: 'Cleared', pending: 'Pending' }), defaultValue: 'cleared', filterable: true, help: 'Pending means it has not left the account yet.' },
      { key: 'necessity', label: 'Essential or discretionary', type: 'select', options: NECESSITY_OPTIONS, filterable: true },
      { key: 'planned', label: 'Planned or unplanned', type: 'select', options: PLANNED_OPTIONS, filterable: true },
      { key: 'interestCents', label: 'Of which interest and fees', type: 'money', min: 0, when: (v) => v.linkedTable === 'debts' || v.kind === 'transfer', help: 'For a loan or card payment: the part that is interest. The rest pays down what you owe and is not counted as spending.' },
      { key: 'tags', label: 'Tags', type: 'text', hidden: true },
      { key: 'attachments', label: 'Receipts', type: 'text', hidden: true },
      { key: 'linkedTable', label: 'Paid for', type: 'text', hidden: true },
      { key: 'linkedId', label: 'Paid for (id)', type: 'text', hidden: true },
      { key: 'splitGroupId', label: 'Split', type: 'text', hidden: true },
      { key: 'refundOfId', label: 'Refund of', type: 'reference', ref: 'transactions', hidden: true },
      { key: 'importBatchId', label: 'Import', type: 'text', hidden: true },
      { key: 'needsReview', label: 'Needs review', type: 'boolean', hidden: true },
      notesField,
    ],
  },
  bills: {
    table: 'bills',
    singular: 'bill',
    plural: 'bills',
    titleField: 'name',
    defaultSort: { field: 'dueDate', direction: 'asc' },
    validate: (v) => {
      const errors: Record<string, string> = {};
      if (v.frequency === 'custom' && !v.customEvery) errors.customEvery = 'Enter how many days, weeks or months apart.';
      if (v.endDate && v.dueDate && String(v.endDate) < String(v.dueDate)) errors.endDate = 'The last due date must be on or after the first one.';
      return errors;
    },
    fields: [
      { key: 'name', label: 'Bill name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Rent' },
      { key: 'amountCents', label: 'Expected amount', shortLabel: 'Amount', type: 'money', required: true, column: true, min: 0, aliases: ['Amount'], help: 'For a bill that changes, use a typical amount. You can enter the actual amount each time.' },
      { key: 'dueDate', label: 'Next due date', shortLabel: 'First due', type: 'date', required: true, column: true, aliases: ['Due date'], help: 'Later dates follow the schedule from here.' },
      { key: 'frequency', label: 'How often', type: 'select', required: true, options: ALL_FREQUENCY_OPTIONS, defaultValue: 'monthly', column: true, filterable: true },
      { key: 'customEvery', label: 'Repeats every', type: 'integer', min: 1, max: 365, primary: true, when: (v) => v.frequency === 'custom' },
      { key: 'customUnit', label: 'Unit', type: 'select', options: opts({ days: 'Days', weeks: 'Weeks', months: 'Months' }), defaultValue: 'months', primary: true, when: (v) => v.frequency === 'custom' },
      { key: 'autopay', label: 'Autopay is set up', shortLabel: 'Autopay', type: 'boolean', defaultValue: false, primary: true, column: true, filterable: true, help: 'Steady still asks you to confirm each payment went through.' },
      { key: 'accountId', label: 'Paid from account', type: 'reference', ref: 'accounts', filterable: true, primary: true },
      { key: 'isVariableAmount', label: 'Amount changes each time', type: 'boolean', defaultValue: false },
      { key: 'isEssential', label: 'Essential (must be paid)', type: 'boolean', defaultValue: true, filterable: true },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories', filterable: true },
      { key: 'incomeSourceId', label: 'Paid from paycheck', type: 'reference', ref: 'incomeSources', filterable: true, help: 'Money is set aside from this paycheck before the bill is due.' },
      { key: 'paycheckSplit', label: 'Set aside from', type: 'select', options: PAYCHECK_SPLIT_OPTIONS, defaultValue: '1', when: (v) => Boolean(v.incomeSourceId), help: 'Splitting sets aside an equal share from each paycheck before the due date.' },
      { key: 'weekendRule', label: 'If it falls on a weekend', type: 'select', options: WEEKEND_RULE_OPTIONS, defaultValue: 'none' },
      { key: 'endDate', label: 'Last due date', type: 'date', help: 'Optional, for bills that stop, like a loan.' },
      { key: 'reminderDaysBefore', label: 'Remind me (days before)', type: 'integer', min: 0, max: 60 },
      { key: 'remindersEnabled', label: 'Include in reminders', type: 'boolean', defaultValue: true },
      { key: 'status', label: 'Status', type: 'select', options: opts({ active: 'Active', paused: 'Paused' }), defaultValue: 'active', filterable: true, help: 'A paused bill keeps its history; no new due dates are added.' },
      { key: 'website', label: 'Website or how to pay', type: 'text', searchable: true },
      { key: 'coversTable', label: 'Same payment as', type: 'text', hidden: true },
      { key: 'coversId', label: 'Same payment as (id)', type: 'text', hidden: true },
      { key: 'attachments', label: 'Attachments', type: 'text', hidden: true },
      notesField,
    ],
  },
  billOccurrences: {
    table: 'billOccurrences',
    singular: 'bill due date',
    plural: 'bill due dates',
    titleField: 'dueDate',
    defaultSort: { field: 'dueDate', direction: 'asc' },
    fields: [
      { key: 'billId', label: 'Bill', type: 'reference', ref: 'bills', required: true, column: true, filterable: true },
      { key: 'dueDate', label: 'Due', type: 'date', required: true, column: true },
      { key: 'amountDueCents', label: 'Amount due', type: 'money', required: true, column: true },
      { key: 'skipped', label: 'Skipped', type: 'boolean', defaultValue: false, column: true },
      { key: 'paymentScheduledFor', label: 'Payment scheduled for', type: 'date' },
      { key: 'scheduledDate', label: 'Scheduled date', type: 'date', hidden: true },
      { key: 'amountIsActual', label: 'Actual amount', type: 'boolean', hidden: true },
      { key: 'carriedToMonth', label: 'Carried to month', type: 'text', hidden: true },
      { key: 'reminderDismissed', label: 'Reminder dismissed', type: 'boolean', hidden: true },
      { key: 'snoozedUntil', label: 'Snoozed until', type: 'date', hidden: true },
      { key: 'manual', label: 'Changed by hand', type: 'boolean', hidden: true },
      notesField,
    ],
  },
  billChecklists: {
    table: 'billChecklists',
    singular: 'monthly bill checklist',
    plural: 'monthly bill checklists',
    titleField: 'month',
    defaultSort: { field: 'month', direction: 'desc' },
    fields: [
      { key: 'month', label: 'Month', type: 'text', required: true, column: true },
      { key: 'occurrenceIds', label: 'Items', type: 'text', hidden: true },
    ],
  },
  billPayments: {
    table: 'billPayments',
    singular: 'bill payment',
    plural: 'bill payments',
    titleField: 'paidDate',
    defaultSort: { field: 'paidDate', direction: 'desc' },
    fields: [
      { key: 'billId', label: 'Bill', type: 'reference', ref: 'bills', required: true, column: true, filterable: true },
      { key: 'dueDate', label: 'Was due', type: 'date', required: true, column: true },
      { key: 'paidDate', label: 'Paid on', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'amountCents', label: 'Amount paid', type: 'money', required: true, column: true, min: 0 },
      { key: 'accountId', label: 'Paid from account', type: 'reference', ref: 'accounts' },
      { key: 'transactionId', label: 'Transaction', type: 'reference', ref: 'transactions', hidden: true },
      { key: 'occurrenceId', label: 'Due date it counts toward', type: 'reference', ref: 'billOccurrences', hidden: true },
      { key: 'createdTransaction', label: 'Created its transaction', type: 'boolean', hidden: true },
      notesField,
    ],
  },
  debtPayments: {
    table: 'debtPayments',
    singular: 'debt entry',
    plural: 'debt payments and charges',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', required: true, column: true, filterable: true },
      { key: 'kind', label: 'What it was', type: 'select', options: DEBT_ENTRY_OPTIONS, defaultValue: 'extra', column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'dueDate', label: 'Payment due date covered', shortLabel: 'For due date', type: 'date', column: true, help: 'Leave blank for an extra payment.' },
      { key: 'accountId', label: 'Paid from account', type: 'reference', ref: 'accounts' },
      { key: 'principalCents', label: 'Principal part', type: 'money', min: 0 },
      { key: 'interestCents', label: 'Interest part', type: 'money', min: 0 },
      { key: 'feeCents', label: 'Fee part', type: 'money', min: 0 },
      { key: 'effectCents', label: 'Change to what is owed', type: 'money', hidden: true },
      { key: 'transactionId', label: 'Transaction', type: 'reference', ref: 'transactions', hidden: true },
      { key: 'installmentId', label: 'Installment', type: 'reference', ref: 'debtInstallments', hidden: true },
      { key: 'reconciledAt', label: 'Checked', type: 'text', hidden: true },
      notesField,
    ],
  },
  goalContributions: {
    table: 'goalContributions',
    singular: 'savings entry',
    plural: 'savings entries',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'goalId', label: 'Goal', type: 'reference', ref: 'goals', required: true, column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'kind', label: 'What happened', type: 'select', options: GOAL_ENTRY_OPTIONS, defaultValue: 'regular', column: true, filterable: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'effectCents', label: 'Change to the goal', type: 'money', hidden: true },
      { key: 'method', label: 'How', type: 'select', options: opts({ transfer: 'Moved between accounts', linked: 'Already in your accounts', assigned: 'Assigned (no money moved)' }), defaultValue: 'assigned' },
      { key: 'accountId', label: 'Other account', type: 'reference', ref: 'accounts' },
      { key: 'transactionId', label: 'Transaction', type: 'reference', ref: 'transactions', hidden: true },
      { key: 'createdTransaction', label: 'Created its transaction', type: 'boolean', hidden: true },
      { key: 'reallocationId', label: 'Move between goals', type: 'text', hidden: true },
      { key: 'cycle', label: 'Round', type: 'integer', hidden: true },
      { key: 'challengeId', label: 'Challenge', type: 'reference', ref: 'savingsChallenges', hidden: true },
      { key: 'challengeEntryId', label: 'Challenge entry', type: 'reference', ref: 'challengeEntries', hidden: true },
      { key: 'allocationId', label: 'Paycheck allocation', type: 'reference', ref: 'paycheckAllocations', hidden: true },
      notesField,
    ],
  },
  subscriptions: {
    table: 'subscriptions',
    singular: 'subscription',
    plural: 'subscriptions',
    titleField: 'name',
    defaultSort: { field: 'nextRenewalDate', direction: 'asc' },
    validate: (v) => {
      const errors: Record<string, string> = {};
      if (v.frequency === 'custom' && !v.customEvery) errors.customEvery = 'Enter how many days, weeks or months apart.';
      if (typeof v.feesCents === 'number' && v.feesCents < 0) errors.feesCents = 'Enter a positive amount, or leave it blank.';
      if (v.status === 'trial' && !v.trialEndsOn && !v.nextRenewalDate) errors.trialEndsOn = 'Add the date the free trial ends.';
      return errors;
    },
    fields: [
      { key: 'name', label: 'Service name', shortLabel: 'Service', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Music streaming', aliases: ['Name'] },
      { key: 'amountCents', label: 'Price', type: 'money', required: true, column: true, min: 0, aliases: ['Amount', 'Billing amount'], help: 'The price before taxes and fees.' },
      { key: 'frequency', label: 'Billed', type: 'select', required: true, options: ALL_FREQUENCY_OPTIONS.filter((o) => o.value !== 'once'), defaultValue: 'monthly', column: true, filterable: true, aliases: ['Billing frequency'] },
      { key: 'customEvery', label: 'Repeats every', type: 'integer', min: 1, max: 365, primary: true, when: (v) => v.frequency === 'custom' },
      { key: 'customUnit', label: 'Unit', type: 'select', options: opts({ days: 'Days', weeks: 'Weeks', months: 'Months' }), defaultValue: 'months', primary: true, when: (v) => v.frequency === 'custom' },
      { key: 'nextRenewalDate', label: 'Next renewal', type: 'date', column: true, aliases: ['Renewal date', 'Next charge'], help: 'Leave blank if you do not know it yet: nothing is scheduled until it is filled in.' },
      { key: 'status', label: 'Status', type: 'select', required: true, options: SUBSCRIPTION_STATUS_OPTIONS, defaultValue: 'active', column: true, filterable: true },
      { key: 'feesCents', label: 'Taxes and fees', type: 'money', min: 0, primary: true, help: 'Added to each charge. Leave blank if none.' },
      { key: 'budgetCapCents', label: 'Monthly spending limit', shortLabel: 'Limit', type: 'money', min: 0, primary: true, help: 'For a service billed by use: the most it may cost in a month. It is budgeted at this limit, and what is not used goes back at month end.' },
      { key: 'reservePerPaycheckCents', label: 'Set aside from each paycheck', type: 'money', min: 0, primary: true, when: (v) => Number(v.budgetCapCents) > 0, help: 'Toward the monthly limit (never more than the limit in a month).' },
      { key: 'accountId', label: 'Charged to account', shortLabel: 'Account', type: 'reference', ref: 'accounts', filterable: true, primary: true, aliases: ['Payment account'] },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories', filterable: true, primary: true },
      { key: 'importance', label: 'How much it matters', shortLabel: 'Importance', type: 'select', options: IMPORTANCE_OPTIONS, filterable: true, primary: true },
      { key: 'plan', label: 'Plan', type: 'text', searchable: true, placeholder: 'e.g. Family plan' },
      { key: 'autoRenew', label: 'Renews automatically', type: 'boolean', defaultValue: true, help: 'Turn off if it ends unless you renew it yourself.' },
      { key: 'trialEndsOn', label: 'Free trial ends', type: 'date', when: (v) => v.status === 'trial' || Boolean(v.trialEndsOn) },
      { key: 'startDate', label: 'Started on', type: 'date', aliases: ['Original start date'] },
      { key: 'usage', label: 'How often I use it', type: 'select', options: USAGE_OPTIONS },
      { key: 'website', label: 'Account website', type: 'text', searchable: true, placeholder: 'e.g. https://example.com/account' },
      { key: 'icon', label: 'Icon (a letter or emoji)', type: 'text', placeholder: 'e.g. 🎵' },
      { key: 'reminderDaysBefore', label: 'Remind me (days before renewal)', type: 'integer', min: 0, max: 60 },
      { key: 'cancelDeadline', label: 'Cancel by', type: 'date', help: 'The last day to cancel without another charge or a fee.' },
      { key: 'cancelFeeCents', label: 'Cancellation fee', type: 'money', min: 0 },
      { key: 'cancelHowTo', label: 'How to cancel', type: 'textarea', searchable: true },
      { key: 'lastChargeDate', label: 'Last expected charge', type: 'date', when: (v) => v.status === 'cancel_scheduled' || v.status === 'cancelled' || Boolean(v.lastChargeDate) },
      { key: 'cancelConfirmation', label: 'Cancellation confirmation number', type: 'text', when: (v) => v.status === 'cancel_scheduled' || v.status === 'cancelled' || Boolean(v.cancelConfirmation) },
      { key: 'cancelRequestedOn', label: 'Cancellation requested on', type: 'date', hidden: true },
      { key: 'cancelledOn', label: 'Canceled on', type: 'date', hidden: true },
      { key: 'stillUseful', label: 'Still useful (earlier version)', type: 'text', hidden: true },
      notesField,
    ],
  },
  subscriptionPrices: {
    table: 'subscriptionPrices',
    singular: 'subscription price',
    plural: 'subscription prices',
    titleField: 'effectiveDate',
    defaultSort: { field: 'effectiveDate', direction: 'desc' },
    fields: [
      { key: 'subscriptionId', label: 'Subscription', type: 'reference', ref: 'subscriptions', required: true, column: true, filterable: true },
      { key: 'effectiveDate', label: 'From', type: 'date', required: true, column: true },
      { key: 'amountCents', label: 'Price per charge', type: 'money', required: true, column: true, min: 0 },
      { key: 'source', label: 'Recorded from', type: 'select', options: opts({ setup: 'Setup', edit: 'An edit', charge: 'A charge', manual: 'Entered by hand' }), defaultValue: 'manual', column: true },
      notesField,
    ],
  },
  subscriptionReviews: {
    table: 'subscriptionReviews',
    singular: 'subscription review',
    plural: 'subscription reviews',
    titleField: 'month',
    defaultSort: { field: 'month', direction: 'desc' },
    fields: [
      { key: 'subscriptionId', label: 'Subscription', type: 'reference', ref: 'subscriptions', required: true, column: true, filterable: true },
      { key: 'month', label: 'Month', type: 'text', required: true, column: true },
      { key: 'reviewedOn', label: 'Reviewed on', type: 'date', required: true, defaultValue: '@today' },
      { key: 'usedRecently', label: 'Used it recently', type: 'select', options: ANSWER_OPTIONS },
      { key: 'meaningfulValue', label: 'Gives real value', type: 'select', options: ANSWER_OPTIONS },
      { key: 'overlaps', label: 'Another one does the same', type: 'select', options: ANSWER_OPTIONS },
      { key: 'cheaperPlanFits', label: 'A cheaper plan would do', type: 'select', options: ANSWER_OPTIONS },
      { key: 'decision', label: 'Decision', type: 'select', options: DECISION_OPTIONS, column: true },
      { key: 'importance', label: 'How much it matters', type: 'select', options: IMPORTANCE_OPTIONS },
      notesField,
    ],
  },
  incomeSources: {
    table: 'incomeSources',
    singular: 'income source',
    plural: 'income sources',
    titleField: 'name',
    defaultSort: { field: 'nextPayDate', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Income name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Main job' },
      { key: 'incomeType', label: 'Kind of income', shortLabel: 'Kind', type: 'select', options: INCOME_TYPE_OPTIONS, defaultValue: 'employment', primary: true, column: true, filterable: true },
      { key: 'amountCents', label: 'Take-home amount', shortLabel: 'Amount', type: 'money', required: true, column: true, min: 0, help: 'The amount that lands in your account. For irregular income, a typical amount (or 0).' },
      { key: 'irregular', label: 'No fixed schedule', type: 'boolean', defaultValue: false, primary: true, help: 'Turn on for irregular income. You add each expected payment yourself; nothing is assumed.' },
      { key: 'frequency', label: 'How often', type: 'select', required: true, options: INCOME_FREQUENCY_OPTIONS, defaultValue: 'biweekly', column: true, filterable: true, when: (v) => !v.irregular },
      { key: 'customEvery', label: 'Repeats every', type: 'integer', min: 1, max: 365, primary: true, when: (v) => !v.irregular && v.frequency === 'custom' },
      { key: 'customUnit', label: 'Unit', type: 'select', options: opts({ days: 'Days', weeks: 'Weeks', months: 'Months' }), defaultValue: 'weeks', primary: true, when: (v) => !v.irregular && v.frequency === 'custom' },
      { key: 'nextPayDate', label: 'Next payday', type: 'date', required: true, column: true, when: (v) => !v.irregular },
      { key: 'templateId', label: 'Allocation template', type: 'reference', ref: 'allocationTemplates', help: 'Suggested each payday. You can change it every time.' },
      { key: 'isVariableAmount', label: 'Amount changes each time', type: 'boolean', defaultValue: false },
      { key: 'accountId', label: 'Deposited to account', type: 'reference', ref: 'accounts', filterable: true },
      notesField,
    ],
  },
  paycheckPlans: {
    table: 'paycheckPlans',
    singular: 'paycheck plan',
    plural: 'paycheck plans',
    titleField: 'payDate',
    defaultSort: { field: 'payDate', direction: 'desc' },
    fields: [
      { key: 'payDate', label: 'Payday', type: 'date', required: true, column: true },
      { key: 'incomeSourceId', label: 'Income', type: 'reference', ref: 'incomeSources', column: true },
      { key: 'amountCents', label: 'Amount received', type: 'money', required: true, column: true, min: 0 },
      { key: 'status', label: 'Status', type: 'select', options: opts({ draft: 'Planning', done: 'Done' }), defaultValue: 'draft', column: true, filterable: true },
      { key: 'allocations', label: 'Allocations', type: 'text', hidden: true, defaultValue: [] },
      notesField,
    ],
  },
  debts: {
    table: 'debts',
    singular: 'debt',
    plural: 'debts',
    titleField: 'name',
    defaultSort: { field: 'balanceCents', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Debt name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Store card' },
      { key: 'debtType', label: 'Type', type: 'select', required: true, options: DEBT_TYPE_OPTIONS, defaultValue: 'credit_card', column: true, filterable: true },
      { key: 'lender', label: 'Bank, lender or service', type: 'text', searchable: true, primary: true },
      { key: 'merchant', label: 'Bought from', type: 'text', searchable: true, primary: true, when: (v) => isBnpl(v.debtType) },
      { key: 'balanceCents', label: 'Amount owed now', type: 'money', required: true, column: true, min: 0, help: 'As your statement or app shows it, interest included.' },
      { key: 'originalBalanceCents', label: 'Starting balance', type: 'money', min: 0, primary: true, help: 'What you owed at the start (the purchase amount for a payment plan). Used for progress.' },
      { key: 'principalCents', label: 'Principal balance', type: 'money', min: 0, when: (v) => isLoan(v.debtType), help: 'Optional. The part of the balance that is principal, if your statement shows it.' },
      { key: 'aprBps', label: 'Interest rate (APR %)', shortLabel: 'APR', type: 'percent', column: true, primary: true, min: 0, max: 100 },
      { key: 'minimumPaymentCents', label: 'Minimum payment', shortLabel: 'Minimum', type: 'money', required: true, column: true, min: 0, help: 'For a payment plan, one installment.' },
      { key: 'scheduledPaymentCents', label: 'Amount you plan to pay', type: 'money', min: 0, when: (v) => !isBnpl(v.debtType), help: 'Optional. If you usually pay more than the minimum.' },
      { key: 'nextDueDate', label: 'Next payment due', shortLabel: 'Next due', type: 'date', column: true, primary: true },
      { key: 'creditLimitCents', label: 'Credit limit', type: 'money', min: 0, primary: true, when: (v) => isRevolving(v.debtType) },
      { key: 'termMonths', label: 'Loan term (months)', type: 'integer', min: 1, max: 600, when: (v) => isLoan(v.debtType) },
      { key: 'originationDate', label: 'Start date', type: 'date', when: (v) => isInstallment(v.debtType), help: 'When the loan or purchase started.' },
      { key: 'promoAprBps', label: 'Promotional rate (APR %)', type: 'percent', min: 0, max: 100, when: (v) => !isBnpl(v.debtType) },
      { key: 'promoEndDate', label: 'Promotional rate ends', type: 'date', when: (v) => !isBnpl(v.debtType) },
      { key: 'autopay', label: 'Paid automatically', type: 'boolean', defaultValue: false },
      { key: 'incomeSourceId', label: 'Paid from paycheck', type: 'reference', ref: 'incomeSources' },
      { key: 'paymentAccountId', label: 'Payments come from', type: 'reference', ref: 'accounts' },
      { key: 'accountId', label: 'Tracked as account', type: 'reference', ref: 'accounts', help: 'If this card or loan is also an account in Steady, its balance comes from that account, so it is never counted twice.' },
      { key: 'balanceAsOf', label: 'Balance last updated', type: 'date', blankIsToday: true },
      { key: 'status', label: 'Status', type: 'select', options: DEBT_STATUS_OPTIONS, defaultValue: 'active', filterable: true },
      { key: 'repaymentStatus', label: 'Repayment', type: 'select', options: opts({ repaying: 'Being repaid', deferred: 'Deferred (no payments due yet)' }), primary: true, when: (v) => v.debtType === 'student_loan' || Boolean(v.repaymentStatus), help: 'Deferred loans are left out of payments and payoff estimates until repayment starts.' },
      { key: 'repaymentStartDate', label: 'Repayment expected to start', type: 'date', primary: true, when: (v) => v.repaymentStatus === 'deferred' },
      { key: 'priorityOrder', label: 'Order', type: 'integer', hidden: true },
      notesField,
    ],
  },
  debtRateChanges: {
    table: 'debtRateChanges', singular: 'rate change', plural: 'rate changes', titleField: 'date', defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', required: true, column: true, filterable: true },
      { key: 'date', label: 'From', type: 'date', required: true, column: true },
      { key: 'aprBps', label: 'Rate (APR %)', type: 'percent', required: true, column: true, min: 0, max: 100 },
      { key: 'kind', label: 'Kind', type: 'select', options: opts({ standard: 'Standard rate', promo_start: 'Promotional rate starts', promo_end: 'Promotional rate ends', change: 'Rate changed' }), defaultValue: 'change', column: true },
      notesField,
    ],
  },
  debtInstallments: {
    table: 'debtInstallments', singular: 'installment', plural: 'installments', titleField: 'dueDate', defaultSort: { field: 'dueDate', direction: 'asc' },
    fields: [
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', required: true, column: true, filterable: true },
      { key: 'seq', label: 'Number', type: 'integer', required: true, column: true, min: 1 },
      { key: 'dueDate', label: 'Due', type: 'date', required: true, column: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'interestCents', label: 'Interest in it', type: 'money', min: 0, defaultValue: 0 },
      notesField,
    ],
  },
  debtBalances: {
    table: 'debtBalances', singular: 'balance record', plural: 'balance history', titleField: 'date', defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', required: true, column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true },
      { key: 'balanceCents', label: 'Balance', type: 'money', required: true, column: true },
      { key: 'creditLimitCents', label: 'Credit limit', type: 'money' },
      { key: 'source', label: 'From', type: 'select', options: opts({ opening: 'Start', entry: 'An entry', update: 'Balance update', reconcile: 'Statement check', migration: 'Earlier version' }), defaultValue: 'update', column: true },
      notesField,
    ],
  },
  debtStrategies: {
    table: 'debtStrategies', singular: 'repayment plan', plural: 'repayment plans', titleField: 'name', defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'method', label: 'Method', type: 'select', required: true, options: REPAYMENT_METHOD_OPTIONS, defaultValue: 'avalanche', column: true },
      { key: 'extraCents', label: 'Extra each payment', type: 'money', required: true, min: 0, defaultValue: 0, column: true },
      { key: 'frequency', label: 'How often', type: 'select', options: PAYMENT_FREQUENCY_OPTIONS, defaultValue: 'monthly' },
      { key: 'customOrder', label: 'Order', type: 'text', hidden: true },
      { key: 'targetDate', label: 'Debt-free by', type: 'date' },
      { key: 'active', label: 'This is my plan', type: 'boolean', defaultValue: false, column: true },
      notesField,
    ],
  },
  debtSimulations: {
    table: 'debtSimulations', singular: 'what-if', plural: 'what-ifs', titleField: 'name', defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'method', label: 'Method', type: 'select', required: true, options: REPAYMENT_METHOD_OPTIONS, defaultValue: 'avalanche', column: true },
      { key: 'extraCents', label: 'Extra each payment', type: 'money', required: true, min: 0, defaultValue: 0, column: true },
      { key: 'frequency', label: 'How often', type: 'select', options: PAYMENT_FREQUENCY_OPTIONS, defaultValue: 'monthly' },
      { key: 'customOrder', label: 'Order', type: 'text', hidden: true },
      { key: 'targetDate', label: 'Debt-free by', type: 'date' },
      { key: 'lumpSums', label: 'One-time payments', type: 'text', hidden: true },
      { key: 'rateOverrides', label: 'Rates', type: 'text', hidden: true },
      notesField,
    ],
  },
  debtMilestones: {
    table: 'debtMilestones', singular: 'milestone', plural: 'milestones', titleField: 'label', defaultSort: { field: 'label', direction: 'asc' },
    fields: [
      { key: 'label', label: 'Milestone', type: 'text', required: true, column: true },
      { key: 'kind', label: 'Kind', type: 'select', required: true, options: opts({ repaid_amount: 'An amount repaid', percent: 'A share of debt eliminated', debt_paid: 'A debt paid off', debt_free: 'Debt-free', custom_amount: 'My own amount' }), defaultValue: 'repaid_amount', column: true },
      { key: 'amountCents', label: 'Amount repaid', type: 'money', min: 0, when: (v) => v.kind === 'repaid_amount' || v.kind === 'custom_amount' },
      { key: 'percentBps', label: 'Share eliminated (%)', type: 'percent', min: 0, max: 100, when: (v) => v.kind === 'percent' },
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', when: (v) => v.kind === 'debt_paid' },
      { key: 'enabled', label: 'On', type: 'boolean', defaultValue: true },
      { key: 'achievedAt', label: 'Reached on', type: 'date', hidden: true, column: true },
      { key: 'celebratedAt', label: 'Seen', type: 'text', hidden: true },
      notesField,
    ],
  },
  goals: {
    table: 'goals',
    singular: 'goal',
    plural: 'goals',
    titleField: 'name',
    defaultSort: { field: 'targetDate', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Goal name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Emergency fund' },
      { key: 'targetCents', label: 'Target amount', shortLabel: 'Target', type: 'money', required: true, column: true, min: 0 },
      { key: 'savedCents', label: 'Saved so far', shortLabel: 'Saved', type: 'money', required: true, column: true, min: 0, defaultValue: 0 },
      { key: 'startingCents', label: 'Starting balance', type: 'money', min: 0, hidden: true },
      { key: 'goalType', label: 'Type', type: 'select', required: true, options: GOAL_TYPE_OPTIONS, defaultValue: 'custom', column: true, filterable: true },
      { key: 'status', label: 'Status', type: 'select', options: opts({ active: 'Active', paused: 'Paused', completed: 'Reached' }), defaultValue: 'active', filterable: true },
      { key: 'priority', label: 'Priority', type: 'select', required: true, options: opts({ high: 'High', medium: 'Medium', low: 'Low' }), defaultValue: 'medium', filterable: true },
      { key: 'targetDate', label: 'Target date', type: 'date', column: true, primary: true },
      { key: 'contributionCents', label: 'Plan to add', type: 'money', min: 0, primary: true },
      { key: 'contributionFrequency', label: 'How often', type: 'select', options: CONTRIBUTION_FREQUENCY_OPTIONS, defaultValue: 'monthly' },
      { key: 'monthlyContributionCents', label: 'Plan to save each month', shortLabel: 'Monthly plan', type: 'money', min: 0, help: 'This amount is set aside before safe-to-spend is worked out.' },
      { key: 'incomeSourceId', label: 'Funded from paycheck', type: 'reference', ref: 'incomeSources' },
      { key: 'accountId', label: 'Saved in account', type: 'reference', ref: 'accounts' },
      { key: 'sinkingFund', label: 'Saving for a planned expense', type: 'boolean', defaultValue: false },
      { key: 'repeatsYearly', label: 'The expense comes back every year', type: 'boolean', defaultValue: false, when: (v) => Boolean(v.sinkingFund) },
      { key: 'billId', label: 'Bill it pays', type: 'reference', ref: 'bills', when: (v) => Boolean(v.sinkingFund) },
      { key: 'sortOrder', label: 'Order', type: 'integer', hidden: true },
      { key: 'color', label: 'Colour', type: 'text', hidden: true },
      { key: 'icon', label: 'Icon', type: 'text', hidden: true },
      { key: 'completedAt', label: 'Reached on', type: 'date', hidden: true },
      { key: 'spentCents', label: 'Spent on it this round', type: 'money', hidden: true },
      { key: 'cycle', label: 'Round', type: 'integer', hidden: true },
      { key: 'cycles', label: 'Earlier rounds', type: 'text', hidden: true },
      { key: 'emergencyBasis', label: 'Target based on', type: 'text', hidden: true },
      { key: 'emergencyMonths', label: 'Months of essential costs', type: 'integer', hidden: true },
      { key: 'essentials', label: 'Essential costs counted', type: 'text', hidden: true },
      notesField,
    ],
  },
  goalMilestones: {
    table: 'goalMilestones', singular: 'savings milestone', plural: 'savings milestones', titleField: 'label', defaultSort: { field: 'label', direction: 'asc' },
    fields: [
      { key: 'label', label: 'Milestone', type: 'text', required: true, column: true },
      { key: 'goalId', label: 'Goal', type: 'reference', ref: 'goals', column: true, help: 'Leave empty for all savings together.' },
      { key: 'kind', label: 'Kind', type: 'select', required: true, options: opts({ percent: 'A share of the target', amount: 'An amount saved', completed: 'Goal reached' }), defaultValue: 'percent', column: true },
      { key: 'percentBps', label: 'Share of the target (%)', type: 'percent', min: 0, max: 100, when: (v) => v.kind === 'percent' },
      { key: 'amountCents', label: 'Amount saved', type: 'money', min: 0, when: (v) => v.kind === 'amount' },
      { key: 'enabled', label: 'On', type: 'boolean', defaultValue: true },
      { key: 'achievedAt', label: 'Reached on', type: 'date', hidden: true, column: true },
      { key: 'celebratedAt', label: 'Seen', type: 'text', hidden: true },
      notesField,
    ],
  },
  savingsChallenges: {
    table: 'savingsChallenges', singular: 'savings challenge', plural: 'savings challenges', titleField: 'name', defaultSort: { field: 'startDate', direction: 'desc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'kind', label: 'Kind', type: 'select', required: true, options: CHALLENGE_KIND_OPTIONS, defaultValue: 'envelopes', column: true },
      { key: 'goalId', label: 'Savings goal', type: 'reference', ref: 'goals' },
      { key: 'status', label: 'Status', type: 'select', options: opts({ active: 'Active', paused: 'Paused', completed: 'Finished' }), defaultValue: 'active', column: true },
      { key: 'startDate', label: 'Start date', type: 'date', required: true, defaultValue: '@today', column: true },
      { key: 'frequency', label: 'How often', type: 'select', options: opts({ any: 'Whenever you like', daily: 'Daily', weekly: 'Weekly', biweekly: 'Every two weeks', monthly: 'Monthly' }), defaultValue: 'any' },
      { key: 'slotCount', label: 'Number of envelopes, weeks or days', type: 'integer', defaultValue: 0 },
      { key: 'startCents', label: 'Starting amount', type: 'money', min: 0, defaultValue: 0 },
      { key: 'incrementCents', label: 'Increase each time', type: 'money', min: 0, defaultValue: 0 },
      { key: 'roundToCents', label: 'Round up to', type: 'money', min: 0 },
      { key: 'pausedAt', label: 'Paused on', type: 'date', hidden: true },
      { key: 'completedAt', label: 'Finished on', type: 'date', hidden: true },
      notesField,
    ],
  },
  challengeEntries: {
    table: 'challengeEntries', singular: 'challenge entry', plural: 'challenge entries', titleField: 'date', defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'challengeId', label: 'Challenge', type: 'reference', ref: 'savingsChallenges', required: true, column: true },
      { key: 'slot', label: 'Envelope, week or day', type: 'integer', column: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, min: 0, column: true },
      { key: 'contributionId', label: 'Contribution', type: 'reference', ref: 'goalContributions', hidden: true },
      { key: 'transactionIds', label: 'Purchases', type: 'text', hidden: true },
      notesField,
    ],
  },
  savingsRules: {
    table: 'savingsRules', singular: 'savings rule', plural: 'savings rules', titleField: 'goalId', defaultSort: { field: 'sortOrder', direction: 'asc' },
    fields: [
      { key: 'goalId', label: 'Goal', type: 'reference', ref: 'goals', required: true, column: true },
      { key: 'kind', label: 'Kind', type: 'select', required: true, options: opts({ percent: 'A percentage of each paycheck', fixed: 'A fixed amount from each paycheck' }), defaultValue: 'fixed', column: true },
      { key: 'percentBps', label: 'Percentage', type: 'percent', min: 0, max: 100, when: (v) => v.kind === 'percent' },
      { key: 'amountCents', label: 'Amount', type: 'money', min: 0, when: (v) => v.kind === 'fixed' },
      { key: 'incomeSourceId', label: 'Only from this income', type: 'reference', ref: 'incomeSources' },
      { key: 'enabled', label: 'On', type: 'boolean', defaultValue: true, column: true },
      { key: 'sortOrder', label: 'Order', type: 'integer', defaultValue: 0, hidden: true },
      notesField,
    ],
  },
  calendarEvents: {
    table: 'calendarEvents', singular: 'calendar event', plural: 'calendar events', titleField: 'title', defaultSort: { field: 'date', direction: 'asc' },
    fields: [
      { key: 'title', label: 'Event', type: 'text', required: true, column: true, searchable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, defaultValue: '@today', column: true },
      { key: 'frequency', label: 'Repeats', type: 'select', required: true, options: ALL_FREQUENCY_OPTIONS, defaultValue: 'once', column: true },
      { key: 'customEvery', label: 'Every', type: 'integer', min: 1, when: (v) => v.frequency === 'custom' },
      { key: 'customUnit', label: 'Unit', type: 'select', options: opts({ days: 'Days', weeks: 'Weeks', months: 'Months' }), when: (v) => v.frequency === 'custom' },
      { key: 'endDate', label: 'Last date', type: 'date', when: (v) => v.frequency !== 'once' },
      { key: 'direction', label: 'Money', type: 'select', options: opts({ none: 'No money', out: 'Money out', in: 'Money in' }), defaultValue: 'none', column: true },
      { key: 'amountCents', label: 'Amount', type: 'money', min: 0, when: (v) => v.direction !== 'none', column: true },
      { key: 'accountId', label: 'Account', type: 'reference', ref: 'accounts' },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories' },
      { key: 'color', label: 'Colour', type: 'select', options: CATEGORY_COLOR_OPTIONS },
      { key: 'inForecast', label: 'Count it in the cash-flow projection', type: 'boolean', defaultValue: false },
      { key: 'isTask', label: 'Something to do (can be ticked off)', type: 'boolean', defaultValue: false },
      { key: 'reminderOffsets', label: 'Reminder days', type: 'text', hidden: true },
      notesField,
    ],
  },
  calendarEventStates: {
    table: 'calendarEventStates', singular: 'calendar event note', plural: 'calendar event notes', titleField: 'eventKey', defaultSort: { field: 'eventDate', direction: 'desc' },
    fields: [
      { key: 'eventKey', label: 'Event', type: 'text', required: true, column: true },
      { key: 'eventType', label: 'Kind', type: 'text', required: true, column: true },
      { key: 'eventDate', label: 'Date', type: 'date', required: true, column: true },
      { key: 'completedAt', label: 'Done', type: 'text', hidden: true },
      { key: 'postponedTo', label: 'Moved to', type: 'date', column: true },
      { key: 'snoozedUntil', label: 'Snoozed until', type: 'text', hidden: true },
      { key: 'remindersOff', label: 'Reminders off', type: 'boolean', defaultValue: false },
      { key: 'reminderOffsets', label: 'Reminder days', type: 'text', hidden: true },
      { key: 'dismissedAt', label: 'Dismissed', type: 'text', hidden: true },
      notesField,
    ],
  },
  financialRoutines: {
    table: 'financialRoutines', singular: 'routine', plural: 'routines', titleField: 'name', defaultSort: { field: 'sortOrder', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Routine', type: 'text', required: true, column: true },
      { key: 'kind', label: 'When', type: 'select', required: true, options: opts({ daily: 'Every day', weekly: 'Every week', payday: 'On payday', monthly: 'Every month', custom: 'Your own schedule' }), defaultValue: 'weekly', column: true },
      { key: 'weekday', label: 'Day of the week', type: 'select', options: opts({ 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' }), when: (v) => v.kind === 'weekly' },
      { key: 'monthDay', label: 'Day of the month', type: 'integer', min: 1, max: 31, when: (v) => v.kind === 'monthly' },
      { key: 'incomeSourceId', label: 'Payday of', type: 'reference', ref: 'incomeSources', when: (v) => v.kind === 'payday' },
      { key: 'startDate', label: 'Starting', type: 'date', required: true, defaultValue: '@today' },
      { key: 'frequency', label: 'Repeats', type: 'select', options: ALL_FREQUENCY_OPTIONS, when: (v) => v.kind === 'custom' },
      { key: 'status', label: 'Status', type: 'select', options: opts({ active: 'On', paused: 'Paused', disabled: 'Off' }), defaultValue: 'active', column: true },
      { key: 'pausedUntil', label: 'Paused until', type: 'date', when: (v) => v.status === 'paused' },
      { key: 'steps', label: 'Steps', type: 'text', hidden: true },
      { key: 'sortOrder', label: 'Order', type: 'integer', defaultValue: 0, hidden: true },
      notesField,
    ],
  },
  routineRuns: {
    table: 'routineRuns', singular: 'routine run', plural: 'routine runs', titleField: 'scheduledDate', defaultSort: { field: 'scheduledDate', direction: 'desc' },
    fields: [
      { key: 'routineId', label: 'Routine', type: 'reference', ref: 'financialRoutines', required: true, column: true },
      { key: 'scheduledDate', label: 'Scheduled', type: 'date', required: true, column: true },
      { key: 'dueDate', label: 'Due', type: 'date', required: true, column: true },
      { key: 'done', label: 'Steps done', type: 'text', hidden: true },
      { key: 'completedAt', label: 'Finished', type: 'text', hidden: true },
      { key: 'skipped', label: 'Skipped', type: 'boolean', defaultValue: false },
      notesField,
    ],
  },
  monthlyReviews: {
    table: 'monthlyReviews', singular: 'monthly review', plural: 'monthly reviews', titleField: 'month', defaultSort: { field: 'month', direction: 'desc' },
    fields: [
      { key: 'month', label: 'Month', type: 'text', required: true, column: true },
      { key: 'step', label: 'Step', type: 'integer', hidden: true },
      { key: 'done', label: 'Steps done', type: 'text', hidden: true },
      { key: 'stepNotes', label: 'Step notes', type: 'text', hidden: true },
      { key: 'accomplishments', label: 'Accomplishments', type: 'text', hidden: true },
      { key: 'improvement', label: 'Area to work on', type: 'text', column: true },
      { key: 'reflection', label: 'Reflections', type: 'textarea' },
      { key: 'startedAt', label: 'Started', type: 'text', hidden: true },
      { key: 'completedAt', label: 'Finished', type: 'text', hidden: true },
      { key: 'summary', label: 'Summary', type: 'text', hidden: true },
    ],
  },
  insightStates: {
    table: 'insightStates', singular: 'insight', plural: 'insights', titleField: 'title', defaultSort: { field: 'lastSeen', direction: 'desc' },
    fields: [
      { key: 'insightKey', label: 'Key', type: 'text', required: true, hidden: true },
      { key: 'kind', label: 'Kind', type: 'text', column: true },
      { key: 'title', label: 'Insight', type: 'text', required: true, column: true },
      { key: 'confidence', label: 'Confidence', type: 'text', column: true },
      { key: 'status', label: 'Status', type: 'text', column: true },
      { key: 'firstSeen', label: 'First seen', type: 'date', column: true },
      { key: 'lastSeen', label: 'Last seen', type: 'date' },
    ],
  },
  reportSnapshots: {
    table: 'reportSnapshots', singular: 'month-end snapshot', plural: 'month-end snapshots', titleField: 'month', defaultSort: { field: 'month', direction: 'desc' },
    fields: [
      { key: 'month', label: 'Month', type: 'text', required: true, column: true },
      { key: 'takenAt', label: 'Taken', type: 'text', hidden: true },
      { key: 'netWorthCents', label: 'Net worth', type: 'money', column: true },
      { key: 'assetsCents', label: 'Assets', type: 'money' },
      { key: 'liabilitiesCents', label: 'Liabilities', type: 'money' },
      { key: 'liquidCents', label: 'Liquid', type: 'money', hidden: true },
      { key: 'retirementCents', label: 'Retirement', type: 'money', hidden: true },
      { key: 'investmentCents', label: 'Investments', type: 'money', hidden: true },
      { key: 'incomeCents', label: 'Income', type: 'money', column: true },
      { key: 'spendingCents', label: 'Spending', type: 'money', column: true },
      { key: 'savedCents', label: 'Saved', type: 'money' },
      { key: 'debtBalanceCents', label: 'Debt', type: 'money' },
      { key: 'payoffEstimates', label: 'Payoff estimates', type: 'text', hidden: true },
      { key: 'debtFreeMonth', label: 'Debt-free estimate', type: 'text', hidden: true },
      { key: 'budgets', label: 'Budgets', type: 'text', hidden: true },
      { key: 'staleAccounts', label: 'Outdated balances', type: 'integer', hidden: true },
      { key: 'unknownAccounts', label: 'Missing balances', type: 'integer', hidden: true },
    ],
  },
  reportViews: {
    table: 'reportViews', singular: 'saved report', plural: 'saved reports', titleField: 'name', defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'config', label: 'Layout', type: 'text', hidden: true },
    ],
  },
  habitEntries: {
    table: 'habitEntries', singular: 'habit entry', plural: 'habit entries', titleField: 'periodKey', defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'habit', label: 'Habit', type: 'text', required: true, column: true },
      { key: 'periodKey', label: 'Period', type: 'text', required: true, column: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true },
    ],
  },
  automations: {
    table: 'automations', singular: 'automation', plural: 'automations', titleField: 'key', defaultSort: { field: 'key', direction: 'asc' },
    fields: [
      { key: 'key', label: 'Automation', type: 'text', required: true, column: true },
      { key: 'enabled', label: 'On', type: 'boolean', column: true },
      { key: 'settings', label: 'Settings', type: 'text', hidden: true },
      { key: 'lastRunAt', label: 'Last run', type: 'text', column: true, hidden: true },
      { key: 'lastStatus', label: 'Last result', type: 'text', column: true, hidden: true },
      { key: 'nextRunAt', label: 'Next run', type: 'text', hidden: true },
      { key: 'failureCount', label: 'Failures in a row', type: 'integer', hidden: true },
      { key: 'lastError', label: 'Last error', type: 'text', hidden: true },
      { key: 'leaseUntil', label: 'Running until', type: 'text', hidden: true },
    ],
  },
  automationRuns: {
    table: 'automationRuns', singular: 'automation run', plural: 'automation history', titleField: 'summary', defaultSort: { field: 'startedAt', direction: 'desc' },
    fields: [
      { key: 'automationKey', label: 'Automation', type: 'text', required: true, column: true },
      { key: 'startedAt', label: 'Started', type: 'text', required: true, column: true },
      { key: 'finishedAt', label: 'Finished', type: 'text', hidden: true },
      { key: 'trigger', label: 'Why it ran', type: 'text', column: true },
      { key: 'status', label: 'Result', type: 'text', column: true },
      { key: 'summary', label: 'What happened', type: 'text', column: true },
      { key: 'created', label: 'Records made', type: 'text', hidden: true },
      { key: 'changed', label: 'Records changed', type: 'text', hidden: true },
      { key: 'notifications', label: 'Messages', type: 'integer', hidden: true },
      { key: 'error', label: 'Error', type: 'text', hidden: true },
      { key: 'attempt', label: 'Try', type: 'integer', hidden: true },
      { key: 'timeZone', label: 'Time zone', type: 'text', hidden: true },
    ],
  },
  notifications: {
    table: 'notifications', singular: 'message', plural: 'messages', titleField: 'title', defaultSort: { field: 'eventDate', direction: 'desc' },
    fields: [
      { key: 'title', label: 'Message', type: 'text', required: true, column: true },
      { key: 'body', label: 'Details', type: 'textarea' },
      { key: 'category', label: 'Group', type: 'text', column: true },
      { key: 'status', label: 'Status', type: 'text', column: true },
      { key: 'kind', label: 'About', type: 'text', hidden: true },
      { key: 'dedupeKey', label: 'Key', type: 'text', hidden: true },
      { key: 'href', label: 'Link', type: 'text', hidden: true },
      { key: 'eventDate', label: 'Date', type: 'date', column: true },
      { key: 'source', label: 'Record', type: 'text', hidden: true },
      { key: 'automationKey', label: 'Automation', type: 'text', hidden: true },
      { key: 'snoozedUntil', label: 'Snoozed until', type: 'text', hidden: true },
      { key: 'resolvedAt', label: 'Resolved', type: 'text', hidden: true },
      { key: 'deliveredAt', label: 'Device notice', type: 'text', hidden: true },
    ],
  },
  scheduledReminders: {
    table: 'scheduledReminders', singular: 'planned reminder', plural: 'planned reminders', titleField: 'title', defaultSort: { field: 'fireAt', direction: 'asc' },
    fields: [
      { key: 'title', label: 'Reminder', type: 'text', required: true, column: true },
      { key: 'fireAt', label: 'Shows at', type: 'text', column: true },
      { key: 'status', label: 'Status', type: 'text', column: true },
      { key: 'eventDate', label: 'Date', type: 'date', column: true },
      { key: 'body', label: 'Details', type: 'text', hidden: true },
      { key: 'kind', label: 'About', type: 'text', hidden: true },
      { key: 'dedupeKey', label: 'Key', type: 'text', hidden: true },
      { key: 'eventKey', label: 'Event', type: 'text', hidden: true },
      { key: 'offsetDays', label: 'Days before', type: 'integer', hidden: true },
      { key: 'href', label: 'Link', type: 'text', hidden: true },
      { key: 'source', label: 'Record', type: 'text', hidden: true },
      { key: 'notificationId', label: 'Message', type: 'text', hidden: true },
      { key: 'reason', label: 'Reason', type: 'text', hidden: true },
    ],
  },
  routineTemplates: {
    table: 'routineTemplates', singular: 'routine template', plural: 'routine templates', titleField: 'name', defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'kind', label: 'How often', type: 'text', column: true },
      { key: 'steps', label: 'Steps', type: 'text', hidden: true },
      { key: 'preferredTime', label: 'Preferred time', type: 'text' },
      { key: 'durationMinutes', label: 'Minutes', type: 'integer' },
      { key: 'reminderOffsets', label: 'Reminder days', type: 'text', hidden: true },
    ],
  },
  checklistLogs: {
    table: 'checklistLogs', singular: 'checklist entry', plural: 'checklist history', titleField: 'stepLabel', defaultSort: { field: 'at', direction: 'desc' },
    fields: [
      { key: 'stepLabel', label: 'Step', type: 'text', required: true, column: true },
      { key: 'action', label: 'What', type: 'text', column: true },
      { key: 'at', label: 'When', type: 'text', column: true },
      { key: 'routineId', label: 'Routine', type: 'text', hidden: true },
      { key: 'scheduledDate', label: 'For', type: 'date', hidden: true },
      { key: 'stepId', label: 'Step id', type: 'text', hidden: true },
    ],
  },
  priorityStates: {
    table: 'priorityStates', singular: 'priority', plural: 'priorities', titleField: 'title', defaultSort: { field: 'lastSeen', direction: 'desc' },
    fields: [
      { key: 'title', label: 'Priority', type: 'text', required: true, column: true },
      { key: 'status', label: 'Status', type: 'text', column: true },
      { key: 'priorityKey', label: 'Key', type: 'text', hidden: true },
      { key: 'rule', label: 'Rule', type: 'text', hidden: true },
      { key: 'snoozedUntil', label: 'Snoozed until', type: 'date', hidden: true },
      { key: 'rank', label: 'Your order', type: 'integer', hidden: true },
      { key: 'lastSeen', label: 'Last seen', type: 'date', column: true },
    ],
  },
  resetSessions: {
    table: 'resetSessions', singular: 'financial reset', plural: 'financial resets', titleField: 'startedAt', defaultSort: { field: 'startedAt', direction: 'desc' },
    fields: [
      { key: 'mode', label: 'Kind', type: 'text', column: true },
      { key: 'startedAt', label: 'Started', type: 'text', required: true, column: true },
      { key: 'completedAt', label: 'Finished', type: 'text', column: true },
      { key: 'step', label: 'Step', type: 'integer', hidden: true },
      { key: 'done', label: 'Done', type: 'text', hidden: true },
      { key: 'skipped', label: 'Skipped', type: 'text', hidden: true },
      { key: 'gapDays', label: 'Days away', type: 'integer', hidden: true },
      { key: 'stepNotes', label: 'Notes', type: 'text', hidden: true },
      { key: 'nextPriority', label: 'Next priority', type: 'text' },
    ],
  },
  reminders: {
    table: 'reminders',
    singular: 'reminder',
    plural: 'reminders',
    titleField: 'title',
    defaultSort: { field: 'dueDate', direction: 'asc' },
    fields: [
      { key: 'title', label: 'Reminder', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Check credit card statement' },
      { key: 'dueDate', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'frequency', label: 'Repeats', type: 'select', required: true, options: FREQUENCY_OPTIONS, defaultValue: 'once', column: true },
      { key: 'isRequired', label: 'This is a required action', shortLabel: 'Required', type: 'boolean', defaultValue: false, primary: true, column: true, filterable: true },
      { key: 'done', label: 'Done', type: 'boolean', defaultValue: false, column: true, filterable: true },
      { key: 'linkedTable', label: 'About', type: 'text', hidden: true },
      { key: 'linkedId', label: 'About (id)', type: 'text', hidden: true },
      notesField,
    ],
  },
  budgetAdjustments: {
    table: 'budgetAdjustments',
    singular: 'budget change',
    plural: 'budget changes',
    titleField: 'reason',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'periodDate', label: 'Budget period starting', type: 'date', required: true, column: true },
      { key: 'fromCategoryId', label: 'Moved from', type: 'reference', ref: 'categories', column: true },
      { key: 'toCategoryId', label: 'Moved to', type: 'reference', ref: 'categories', column: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'reason', label: 'Reason', type: 'text', searchable: true },
    ],
  },
  purchaseIdeas: {
    table: 'purchaseIdeas',
    singular: 'purchase to think about',
    plural: 'purchases to think about',
    titleField: 'item',
    defaultSort: { field: 'waitStartedAt', direction: 'desc' },
    fields: [
      { key: 'item', label: 'Item', type: 'text', required: true, column: true, searchable: true },
      { key: 'priceCents', label: 'Price', type: 'money', required: true, column: true, min: 0 },
      { key: 'reason', label: 'Why I want it', type: 'textarea', searchable: true },
      { key: 'priority', label: 'Priority', type: 'select', options: PRIORITY_OPTIONS },
      { key: 'waitHours', label: 'Waiting period (hours)', type: 'integer', required: true, min: 0, defaultValue: 48 },
      { key: 'waitStartedAt', label: 'Wait started', type: 'text', hidden: true },
      { key: 'intendedDate', label: 'Thinking of buying on', type: 'date' },
      { key: 'link', label: 'Link', type: 'text' },
      { key: 'goalId', label: 'Related savings goal', type: 'reference', ref: 'goals' },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories' },
      { key: 'answers', label: 'Reflection', type: 'text', hidden: true },
      { key: 'status', label: 'Status', type: 'select', required: true, options: opts({ waiting: 'Waiting', bought: 'Bought', skipped: 'Decided not to' }), defaultValue: 'waiting', column: true },
      { key: 'decidedOn', label: 'Decided on', type: 'date' },
      { key: 'transactionId', label: 'Purchase', type: 'reference', ref: 'transactions', hidden: true },
      notesField,
    ],
  },
  spendingChallenges: {
    table: 'spendingChallenges',
    singular: 'no-spend challenge',
    plural: 'no-spend challenges',
    titleField: 'name',
    defaultSort: { field: 'startDate', direction: 'desc' },
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, column: true },
      { key: 'startDate', label: 'Starts', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'endDate', label: 'Ends', type: 'date', required: true, column: true },
      { key: 'categoryIds', label: 'Categories that count', type: 'text', hidden: true, defaultValue: [] },
      { key: 'allowedCategoryIds', label: 'Allowed essentials', type: 'text', hidden: true, defaultValue: [] },
    ],
  },
  categoryRules: {
    table: 'categoryRules',
    singular: 'categorization rule',
    plural: 'categorization rules',
    titleField: 'match',
    defaultSort: { field: 'match', direction: 'asc' },
    fields: [
      { key: 'match', label: 'When the merchant', type: 'text', required: true, column: true, searchable: true },
      { key: 'matchType', label: 'Match', type: 'select', required: true, options: opts({ contains: 'Contains', equals: 'Is exactly' }), defaultValue: 'contains', column: true },
      { key: 'categoryId', label: 'Use category', type: 'reference', ref: 'categories', required: true, column: true },
      { key: 'subcategoryId', label: 'Subcategory', type: 'reference', ref: 'categories' },
      { key: 'necessity', label: 'Essential or discretionary', type: 'select', options: NECESSITY_OPTIONS },
      { key: 'enabled', label: 'On', type: 'boolean', defaultValue: true, column: true },
    ],
  },
  paychecks: {
    table: 'paychecks',
    singular: 'paycheck',
    plural: 'paychecks',
    titleField: 'expectedDate',
    defaultSort: { field: 'expectedDate', direction: 'desc' },
    fields: [
      { key: 'incomeSourceId', label: 'Income', type: 'reference', ref: 'incomeSources', column: true, filterable: true },
      { key: 'name', label: 'Name (one-off income)', type: 'text', searchable: true, when: (v) => !v.incomeSourceId },
      { key: 'expectedDate', label: 'Expected date', type: 'date', required: true, column: true },
      { key: 'expectedCents', label: 'Expected amount', type: 'money', min: 0, column: true, help: 'Blank = the usual amount for this income.' },
      { key: 'actualDate', label: 'Date received', type: 'date', column: true, hidden: true },
      { key: 'actualCents', label: 'Amount received', type: 'money', min: 0, column: true, hidden: true },
      { key: 'accountId', label: 'Deposited to', type: 'reference', ref: 'accounts' },
      { key: 'transactionId', label: 'Income entry', type: 'text', hidden: true },
      { key: 'finalizedAt', label: 'Finished', type: 'text', hidden: true },
      { key: 'reconciledAt', label: 'Reconciled', type: 'text', hidden: true },
      { key: 'routine', label: 'Routine progress', type: 'text', hidden: true },
      { key: 'skipped', label: 'Did not come', type: 'boolean', defaultValue: false },
      notesField,
    ],
  },
  paycheckAllocations: {
    table: 'paycheckAllocations',
    singular: 'allocation',
    plural: 'allocations',
    titleField: 'label',
    defaultSort: { field: 'dueDate', direction: 'asc' },
    fields: [
      { key: 'paycheckId', label: 'Paycheck', type: 'reference', ref: 'paychecks', required: true, column: true },
      { key: 'label', label: 'For', type: 'text', required: true, column: true, searchable: true },
      { key: 'group', label: 'Group', type: 'select', options: ALLOCATION_GROUP_OPTIONS, defaultValue: 'other', column: true, filterable: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, min: 0, column: true },
      { key: 'targetType', label: 'Kind', type: 'text', hidden: true },
      { key: 'targetId', label: 'Target', type: 'text', hidden: true },
      { key: 'dueKey', label: 'Due date key', type: 'text', hidden: true },
      { key: 'dueDate', label: 'Due', type: 'date', column: true },
      { key: 'source', label: 'How it was made', type: 'text', hidden: true },
      { key: 'settledAt', label: 'Done', type: 'text', hidden: true },
    ],
  },
  envelopes: {
    table: 'envelopes',
    singular: 'envelope',
    plural: 'envelopes',
    titleField: 'name',
    defaultSort: { field: 'sortOrder', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Envelope name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Groceries' },
      { key: 'purpose', label: 'What it is for', type: 'select', options: ENVELOPE_PURPOSE_OPTIONS, defaultValue: 'other', primary: true, column: true, filterable: true },
      { key: 'essential', label: 'Essential', type: 'boolean', defaultValue: false, primary: true, help: 'Essential envelopes are funded before flexible spending.' },
      { key: 'targetCents', label: 'Target', type: 'money', min: 0, primary: true, column: true, help: 'Optional.' },
      { key: 'targetPer', label: 'Target is for', type: 'select', options: ENVELOPE_TARGET_OPTIONS, defaultValue: 'month', primary: true },
      { key: 'categoryIds', label: 'Spending categories', type: 'text', hidden: true },
      { key: 'debtId', label: 'Debt it pays down', type: 'reference', ref: 'debts', when: (v) => v.purpose === 'extra_debt', help: 'Extra payments to this debt come out of the envelope.' },
      { key: 'accountId', label: 'Kept in account', type: 'reference', ref: 'accounts', help: 'For your information only. No balance or entry is created.' },
      { key: 'color', label: 'Colour', type: 'select', options: CATEGORY_COLOR_OPTIONS },
      { key: 'sortOrder', label: 'Order', type: 'integer', hidden: true },
      { key: 'startDate', label: 'Counts spending from', type: 'date', blankIsToday: true, help: 'Spending in its categories from this date on comes out of the envelope.' },
      notesField,
    ],
  },
  allocationAdjustments: {
    table: 'allocationAdjustments',
    singular: 'envelope move',
    plural: 'envelope moves',
    titleField: 'reason',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'fromEnvelopeId', label: 'From envelope', type: 'reference', ref: 'envelopes', required: true, column: true },
      { key: 'toEnvelopeId', label: 'To envelope', type: 'reference', ref: 'envelopes', required: true, column: true },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, min: 0, column: true },
      { key: 'reason', label: 'Reason', type: 'text', searchable: true },
    ],
  },
  allocationTemplates: {
    table: 'allocationTemplates',
    singular: 'allocation template',
    plural: 'allocation templates',
    titleField: 'name',
    defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Template name', type: 'text', required: true, column: true, searchable: true },
      { key: 'incomeSourceId', label: 'For income', type: 'reference', ref: 'incomeSources', column: true },
      { key: 'lines', label: 'Lines', type: 'text', hidden: true },
      notesField,
    ],
  },
};

export function getEntity(table: RecordTableName): EntityDef {
  return ENTITIES[table];
}

/** Every reference field in the app that points at `table` (used to protect links when deleting). */
export function referencesTo(table: RecordTableName): Array<{ table: RecordTableName; field: string }> {
  const result: Array<{ table: RecordTableName; field: string }> = [];
  for (const entity of Object.values(ENTITIES)) {
    for (const field of entity.fields) {
      if (field.type === 'reference' && field.ref === table) result.push({ table: entity.table, field: field.key });
    }
  }
  return result;
}
