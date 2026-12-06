import type { Account, AccountPurpose, AccountType } from '../db/types';

/**
 * Everything the app knows about each account type, in one place: its label, which family it
 * is shown under, whether its balance is money owed, which optional fields apply, how often its
 * balance should be checked, and sensible defaults for a new account.
 */
export type AccountFamily = 'everyday' | 'savings' | 'credit' | 'loans' | 'investments' | 'other';
export type AccountDetailField = 'institution' | 'creditLimitCents' | 'aprBps' | 'minimumPaymentCents' | 'paymentDueDate' | 'excludeFromAvailable' | 'customIsLiability';

export interface AccountTypeInfo {
  label: string;
  /** One-line plain description, used in the setup wizard. */
  description: string;
  family: AccountFamily;
  liability: boolean;
  fields: AccountDetailField[];
  /** A balance not confirmed for this many days is flagged as possibly out of date. */
  staleDays: number;
  icon: string;
  color: string;
  purpose: AccountPurpose;
}

const LIABILITY_FIELDS: AccountDetailField[] = ['institution', 'aprBps', 'minimumPaymentCents', 'paymentDueDate'];

export const ACCOUNT_TYPES: Record<AccountType, AccountTypeInfo> = {
  checking: { label: 'Checking', description: 'An everyday bank account for paying and receiving money.', family: 'everyday', liability: false, fields: ['institution', 'excludeFromAvailable'], staleDays: 14, icon: 'bank', color: 'blue', purpose: 'spending' },
  savings: { label: 'Savings', description: 'Money set aside in a savings account.', family: 'savings', liability: false, fields: ['institution', 'aprBps'], staleDays: 30, icon: 'piggy', color: 'green', purpose: 'savings' },
  cash: { label: 'Cash', description: 'Physical cash, like a wallet or envelope.', family: 'everyday', liability: false, fields: ['excludeFromAvailable'], staleDays: 14, icon: 'cash', color: 'sage', purpose: 'spending' },
  credit_card: { label: 'Credit card', description: 'A card you pay back later. Its balance is what you owe.', family: 'credit', liability: true, fields: ['institution', 'creditLimitCents', ...LIABILITY_FIELDS.slice(1)], staleDays: 14, icon: 'card', color: 'purple', purpose: 'spending' },
  personal_loan: { label: 'Personal loan', description: 'A loan paid back in regular payments.', family: 'loans', liability: true, fields: LIABILITY_FIELDS, staleDays: 45, icon: 'scale', color: 'slate', purpose: 'debt' },
  auto_loan: { label: 'Auto loan', description: 'A loan for a car or other vehicle.', family: 'loans', liability: true, fields: LIABILITY_FIELDS, staleDays: 45, icon: 'car', color: 'slate', purpose: 'debt' },
  student_loan: { label: 'Student loan', description: 'A loan for education.', family: 'loans', liability: true, fields: LIABILITY_FIELDS, staleDays: 45, icon: 'school', color: 'slate', purpose: 'debt' },
  line_of_credit: { label: 'Line of credit', description: 'Credit you can draw on and repay, like an overdraft line.', family: 'credit', liability: true, fields: ['institution', 'creditLimitCents', ...LIABILITY_FIELDS.slice(1)], staleDays: 30, icon: 'card', color: 'purple', purpose: 'debt' },
  retirement: { label: 'Retirement', description: 'A pension or retirement account.', family: 'investments', liability: false, fields: ['institution'], staleDays: 90, icon: 'sprout', color: 'ochre', purpose: 'long_term' },
  investment: { label: 'Investment', description: 'A brokerage or other investment account.', family: 'investments', liability: false, fields: ['institution'], staleDays: 60, icon: 'chart', color: 'ochre', purpose: 'long_term' },
  bnpl: { label: 'Buy now, pay later', description: 'A purchase split into instalments (for example Klarna or Afterpay).', family: 'credit', liability: true, fields: ['institution', 'creditLimitCents', 'minimumPaymentCents', 'paymentDueDate'], staleDays: 30, icon: 'receipt', color: 'blush', purpose: 'debt' },
  custom: { label: 'Custom', description: 'Anything else you want to keep track of.', family: 'other', liability: false, fields: ['institution', 'customIsLiability', 'aprBps'], staleDays: 30, icon: 'wallet', color: 'charcoal', purpose: 'other' },
};

export const ACCOUNT_TYPE_ORDER = Object.keys(ACCOUNT_TYPES) as AccountType[];

export const FAMILY_LABELS: Record<AccountFamily, string> = {
  everyday: 'Everyday money',
  savings: 'Savings',
  credit: 'Credit cards and credit',
  loans: 'Loans',
  investments: 'Investments and retirement',
  other: 'Other accounts',
};
export const FAMILY_ORDER: AccountFamily[] = ['everyday', 'savings', 'credit', 'loans', 'investments', 'other'];

export const PURPOSE_LABELS: Record<AccountPurpose, string> = {
  spending: 'Everyday spending',
  bills: 'Paying bills',
  emergency: 'Emergency savings',
  goal: 'A savings goal',
  savings: 'General savings',
  long_term: 'Long-term (investing or retirement)',
  debt: 'Paying off debt',
  other: 'Something else',
};

/** Icons and colours offered for accounts. Colours are tokens with a readable light and dark pair. */
export const ACCOUNT_ICONS: Record<string, string> = {
  bank: 'Bank', wallet: 'Wallet', cash: 'Cash', card: 'Card', piggy: 'Piggy bank', sprout: 'Sprout', chart: 'Chart',
  car: 'Car', school: 'School', home: 'Home', receipt: 'Receipt', shield: 'Shield', scale: 'Scales', sparkle: 'Sparkle',
};
export const ACCOUNT_COLORS: Record<string, string> = {
  blue: 'Blue', green: 'Green', purple: 'Purple', ochre: 'Ochre', blush: 'Blush', sage: 'Sage', slate: 'Slate', charcoal: 'Charcoal',
};

export function typeInfo(type: string | undefined): AccountTypeInfo {
  return ACCOUNT_TYPES[(type as AccountType) ?? 'custom'] ?? ACCOUNT_TYPES.custom;
}

export function fieldApplies(type: string | undefined, field: AccountDetailField): boolean {
  return typeInfo(type).fields.includes(field);
}

/** Money owed rather than money held. A custom account can be either. */
export function isLiabilityAccount(account: Pick<Account, 'type'> & { customIsLiability?: boolean } | undefined): boolean {
  if (!account) return false;
  if (account.type === 'custom') return Boolean(account.customIsLiability);
  return typeInfo(account.type).liability;
}
