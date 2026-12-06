import type { DebtEntryKind, DebtType } from '../db/types';

/** Debt kinds and what applies to each. Pure, shared by forms, views and calculations. */
export const DEBT_TYPE_LABELS: Record<DebtType, string> = {
  credit_card: 'Credit card', line_of_credit: 'Line of credit', personal: 'Personal loan', auto: 'Car loan', student_loan: 'Student loan', mortgage: 'Mortgage',
  affirm: 'Affirm', afterpay: 'Afterpay', klarna: 'Klarna', installment: 'Other payment plan', medical: 'Medical', other: 'Custom',
};

export const REVOLVING_TYPES: ReadonlySet<string> = new Set(['credit_card', 'line_of_credit']);
export const BNPL_TYPES: ReadonlySet<string> = new Set(['affirm', 'afterpay', 'klarna', 'installment']);
export const LOAN_TYPES: ReadonlySet<string> = new Set(['personal', 'auto', 'student_loan', 'mortgage']);

export const isRevolving = (t: unknown) => REVOLVING_TYPES.has(String(t));
export const isBnpl = (t: unknown) => BNPL_TYPES.has(String(t));
export const isLoan = (t: unknown) => LOAN_TYPES.has(String(t));
/** Installment debts: a fixed payment and a known end (loans and payment plans). */
export const isInstallment = (t: unknown) => isLoan(t) || isBnpl(t);

export const ENTRY_LABELS: Record<DebtEntryKind, string> = {
  minimum: 'Minimum payment', extra: 'Extra payment', principal: 'Principal-only payment', interest_payment: 'Interest payment',
  fee: 'Fee', interest_charge: 'Interest charged', charge: 'New charge', refund: 'Refund', adjustment: 'Balance adjustment',
};
export const PAYMENT_KINDS: ReadonlySet<DebtEntryKind> = new Set(['minimum', 'extra', 'principal', 'interest_payment']);
/** Entries that add to what you owe. */
export const RAISING_KINDS: ReadonlySet<DebtEntryKind> = new Set(['fee', 'interest_charge', 'charge']);
