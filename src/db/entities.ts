import { FREQUENCIES, FREQUENCY_LABELS } from '../lib/recurrence';
import type { RecordTableName } from './types';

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

export const FREQUENCY_OPTIONS = FREQUENCIES.map((value) => ({ value, label: FREQUENCY_LABELS[value] }));

export const ACCOUNT_TYPE_OPTIONS = opts({
  checking: 'Checking',
  savings: 'Savings',
  cash: 'Cash',
  credit_card: 'Credit card',
  loan: 'Loan',
  line_of_credit: 'Line of credit',
  investment: 'Investment',
  other: 'Other',
});

const notesField: FieldDef = { key: 'notes', label: 'Notes', type: 'textarea', searchable: true };

export const ENTITIES: Record<RecordTableName, EntityDef> = {
  accounts: {
    table: 'accounts',
    singular: 'account',
    plural: 'accounts',
    titleField: 'name',
    defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Account name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Everyday checking' },
      { key: 'type', label: 'Type', type: 'select', required: true, options: ACCOUNT_TYPE_OPTIONS, defaultValue: 'checking', column: true, filterable: true },
      { key: 'balanceCents', label: 'Current balance', shortLabel: 'Balance', type: 'money', required: true, help: 'What your bank shows now. For credit cards and loans, enter the amount owed. Entries you add afterwards adjust it automatically.' },
      { key: 'institution', label: 'Bank or provider', shortLabel: 'Bank', type: 'text', column: true, searchable: true, primary: true },
      { key: 'balanceAsOf', label: 'Balance checked on', type: 'date' },
      { key: 'includeInNetWorth', label: 'Include in net worth', type: 'boolean', defaultValue: true },
      notesField,
    ],
  },
  categories: {
    table: 'categories',
    singular: 'category',
    plural: 'categories',
    titleField: 'name',
    defaultSort: { field: 'name', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Category name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Groceries' },
      { key: 'kind', label: 'Used for', type: 'select', required: true, options: opts({ expense: 'Spending', income: 'Income', transfer: 'Transfers' }), defaultValue: 'expense', column: true, filterable: true },
      { key: 'monthlyBudgetCents', label: 'Monthly budget', shortLabel: 'Budget', type: 'money', column: true, primary: true, help: 'Optional. Leave blank for no limit.' },
      { key: 'isEssential', label: 'Essential (needed every month)', shortLabel: 'Essential', type: 'boolean', defaultValue: false, primary: true, column: true, filterable: true, help: 'The rest of an essential budget is set aside in safe-to-spend.' },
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
      if (v.kind === 'transfer') {
        if (!v.accountId) errors.accountId = 'Choose the account the money leaves.';
        if (v.transferAccountId && v.transferAccountId === v.accountId) errors.transferAccountId = 'Choose a different account to move money to.';
      } else if (v.transferAccountId) {
        errors.transferAccountId = 'Only transfers have a “to” account. Change the type to Transfer or clear this.';
      }
      return errors;
    },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'description', label: 'Description', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Grocery store' },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0, help: 'Enter a positive amount.' },
      { key: 'kind', label: 'Type', type: 'select', required: true, options: opts({ expense: 'Money out', income: 'Money in', transfer: 'Transfer' }), defaultValue: 'expense', column: true, filterable: true },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories', column: true, filterable: true, primary: true },
      { key: 'accountId', label: 'Account', type: 'reference', ref: 'accounts', column: true, filterable: true, help: 'For a transfer or card payment, the account the money leaves.' },
      { key: 'transferAccountId', label: 'To account (transfers only)', type: 'reference', ref: 'accounts', help: 'For a transfer or credit card payment: where the money goes.' },
      { key: 'status', label: 'Status', type: 'select', options: opts({ cleared: 'Cleared', pending: 'Pending' }), defaultValue: 'cleared', filterable: true, help: 'Pending means it has not left the account yet.' },
      notesField,
    ],
  },
  bills: {
    table: 'bills',
    singular: 'bill',
    plural: 'bills',
    titleField: 'name',
    defaultSort: { field: 'dueDate', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Bill name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Rent' },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'dueDate', label: 'Next due date', shortLabel: 'Next due', type: 'date', required: true, column: true },
      { key: 'frequency', label: 'How often', type: 'select', required: true, options: FREQUENCY_OPTIONS, defaultValue: 'monthly', column: true, filterable: true },
      { key: 'autopay', label: 'Paid automatically (autopay)', shortLabel: 'Autopay', type: 'boolean', defaultValue: false, primary: true, column: true, filterable: true },
      { key: 'isEssential', label: 'Essential (must be paid)', type: 'boolean', defaultValue: true, primary: true, filterable: true },
      { key: 'isVariableAmount', label: 'Amount changes each time', type: 'boolean', defaultValue: false },
      { key: 'accountId', label: 'Paid from account', type: 'reference', ref: 'accounts', filterable: true },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories' },
      { key: 'reminderDaysBefore', label: 'Remind me (days before)', type: 'integer', min: 0, max: 60 },
      { key: 'website', label: 'Website or how to pay', type: 'text', searchable: true },
      notesField,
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
      notesField,
    ],
  },
  debtPayments: {
    table: 'debtPayments',
    singular: 'debt payment',
    plural: 'debt payments',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'debtId', label: 'Debt', type: 'reference', ref: 'debts', required: true, column: true, filterable: true },
      { key: 'date', label: 'Paid on', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'amountCents', label: 'Amount paid', type: 'money', required: true, column: true, min: 0 },
      { key: 'dueDate', label: 'Payment due date covered', shortLabel: 'For due date', type: 'date', column: true, help: 'Leave blank for an extra payment.' },
      { key: 'accountId', label: 'Paid from account', type: 'reference', ref: 'accounts' },
      { key: 'transactionId', label: 'Transaction', type: 'reference', ref: 'transactions', hidden: true },
      notesField,
    ],
  },
  goalContributions: {
    table: 'goalContributions',
    singular: 'savings contribution',
    plural: 'savings contributions',
    titleField: 'date',
    defaultSort: { field: 'date', direction: 'desc' },
    fields: [
      { key: 'goalId', label: 'Goal', type: 'reference', ref: 'goals', required: true, column: true, filterable: true },
      { key: 'date', label: 'Date', type: 'date', required: true, column: true, defaultValue: '@today' },
      { key: 'amountCents', label: 'Amount', type: 'money', required: true, column: true, min: 0 },
      { key: 'accountId', label: 'Moved from account', type: 'reference', ref: 'accounts' },
      { key: 'transactionId', label: 'Transaction', type: 'reference', ref: 'transactions', hidden: true },
      notesField,
    ],
  },
  subscriptions: {
    table: 'subscriptions',
    singular: 'subscription',
    plural: 'subscriptions',
    titleField: 'name',
    defaultSort: { field: 'nextRenewalDate', direction: 'asc' },
    fields: [
      { key: 'name', label: 'Service name', type: 'text', required: true, column: true, searchable: true, placeholder: 'e.g. Music streaming' },
      { key: 'amountCents', label: 'Price', type: 'money', required: true, column: true, min: 0 },
      { key: 'frequency', label: 'Billed', type: 'select', required: true, options: FREQUENCY_OPTIONS, defaultValue: 'monthly', column: true, filterable: true },
      { key: 'nextRenewalDate', label: 'Next renewal', type: 'date', required: true, column: true },
      { key: 'status', label: 'Status', type: 'select', required: true, options: opts({ active: 'Active', trial: 'Free trial', paused: 'Paused', cancelled: 'Cancelled' }), defaultValue: 'active', column: true, filterable: true },
      { key: 'stillUseful', label: 'Still useful to me?', type: 'select', options: opts({ yes: 'Yes', unsure: 'Not sure', no: 'No' }), filterable: true, primary: true },
      { key: 'trialEndsOn', label: 'Free trial ends', type: 'date' },
      { key: 'accountId', label: 'Charged to account', type: 'reference', ref: 'accounts', filterable: true },
      { key: 'categoryId', label: 'Category', type: 'reference', ref: 'categories' },
      { key: 'cancelHowTo', label: 'How to cancel', type: 'textarea', searchable: true },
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
      { key: 'amountCents', label: 'Take-home amount', shortLabel: 'Amount', type: 'money', required: true, column: true, min: 0, help: 'The amount that lands in your account.' },
      { key: 'frequency', label: 'How often', type: 'select', required: true, options: FREQUENCY_OPTIONS, defaultValue: 'biweekly', column: true, filterable: true },
      { key: 'nextPayDate', label: 'Next payday', type: 'date', required: true, column: true },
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
      { key: 'debtType', label: 'Type', type: 'select', required: true, options: opts({ credit_card: 'Credit card', student_loan: 'Student loan', auto: 'Car loan', medical: 'Medical', personal: 'Personal loan', mortgage: 'Mortgage', other: 'Other' }), defaultValue: 'credit_card', column: true, filterable: true },
      { key: 'balanceCents', label: 'Amount owed', type: 'money', required: true, column: true, min: 0 },
      { key: 'minimumPaymentCents', label: 'Minimum payment', shortLabel: 'Minimum', type: 'money', required: true, column: true, min: 0 },
      { key: 'aprBps', label: 'Interest rate (APR %)', shortLabel: 'APR', type: 'percent', column: true, primary: true, min: 0, max: 100 },
      { key: 'nextDueDate', label: 'Next payment due', shortLabel: 'Next due', type: 'date', column: true, primary: true },
      { key: 'originalBalanceCents', label: 'Starting balance', type: 'money', min: 0, help: 'What you owed when you started tracking. Used to show payoff progress.' },
      { key: 'lender', label: 'Lender', type: 'text', searchable: true },
      { key: 'accountId', label: 'Linked account', type: 'reference', ref: 'accounts' },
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
      { key: 'goalType', label: 'Type', type: 'select', required: true, options: opts({ emergency: 'Emergency fund', sinking_fund: 'Planned expense', purchase: 'Purchase', other: 'Other' }), defaultValue: 'other', column: true, filterable: true },
      { key: 'priority', label: 'Priority', type: 'select', required: true, options: opts({ high: 'High', medium: 'Medium', low: 'Low' }), defaultValue: 'medium', filterable: true },
      { key: 'targetDate', label: 'Target date', type: 'date', column: true, primary: true },
      { key: 'monthlyContributionCents', label: 'Plan to save each month', shortLabel: 'Monthly plan', type: 'money', min: 0, primary: true, help: 'This amount is set aside before safe-to-spend is worked out.' },
      { key: 'accountId', label: 'Saved in account', type: 'reference', ref: 'accounts' },
      notesField,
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
