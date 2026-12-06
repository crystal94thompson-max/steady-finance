import { addDays, type ISODate } from '../lib/dates';
import { createId } from '../lib/ids';
import type { NewRecord, RecordTables } from '../db/types';

/**
 * SAMPLE DATA FOR DEMO MODE ONLY.
 * Nothing here is ever written unless the person turns demo mode on in Settings,
 * and every record is tagged isDemo = 1 so it can be removed in one step.
 * To remove demo mode from the codebase entirely, delete the /src/demo folder
 * and the "Demo mode" card in pages/settings/DataSettings.tsx.
 */
export type DemoDataset = { [K in keyof RecordTables]?: Array<NewRecord<RecordTables[K]>> };

export function buildDemoData(todayDate: ISODate): DemoDataset {
  const ids = {
    checking: createId(),
    savings: createId(),
    card: createId(),
    groceries: createId(),
    housing: createId(),
    fun: createId(),
    salary: createId(),
    utilities: createId(),
  };
  const d = (offset: number) => addDays(todayDate, offset);
  const demo = { isDemo: 1 as const };

  return {
    accounts: [
      { ...demo, id: ids.checking, name: 'Sample Checking', type: 'checking', institution: 'Example Bank', balanceCents: 184_250, balanceAsOf: todayDate, includeInNetWorth: true },
      { ...demo, id: ids.savings, name: 'Sample Savings', type: 'savings', institution: 'Example Bank', balanceCents: 420_000, balanceAsOf: todayDate, includeInNetWorth: true },
      { ...demo, id: ids.card, name: 'Sample Credit Card', type: 'credit_card', institution: 'Example Card Co.', balanceCents: 61_520, balanceAsOf: todayDate, includeInNetWorth: true },
    ],
    categories: [
      { ...demo, id: ids.groceries, name: 'Groceries', kind: 'expense', monthlyBudgetCents: 45_000 },
      { ...demo, id: ids.housing, name: 'Housing', kind: 'expense', monthlyBudgetCents: null },
      { ...demo, id: ids.utilities, name: 'Utilities', kind: 'expense', monthlyBudgetCents: 20_000 },
      { ...demo, id: ids.fun, name: 'Fun money', kind: 'expense', monthlyBudgetCents: 10_000 },
      { ...demo, id: ids.salary, name: 'Paycheck', kind: 'income', monthlyBudgetCents: null },
    ],
    transactions: [
      { ...demo, date: d(-1), description: 'Sample grocery store', amountCents: 6_412, kind: 'expense', accountId: ids.checking, categoryId: ids.groceries, status: 'cleared' },
      { ...demo, date: d(-3), description: 'Sample coffee shop', amountCents: 575, kind: 'expense', accountId: ids.card, categoryId: ids.fun, status: 'cleared' },
      { ...demo, date: d(-5), description: 'Sample paycheck', amountCents: 165_000, kind: 'income', accountId: ids.checking, categoryId: ids.salary, status: 'cleared' },
      { ...demo, date: d(0), description: 'Sample pharmacy', amountCents: 1_899, kind: 'expense', accountId: ids.card, categoryId: null, status: 'pending' },
    ],
    bills: [
      { ...demo, name: 'Sample Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: d(6), accountId: ids.checking, categoryId: ids.housing, autopay: false, isEssential: true, reminderDaysBefore: 3, website: '' },
      { ...demo, name: 'Sample Electric', amountCents: 8_400, isVariableAmount: true, frequency: 'monthly', dueDate: d(2), accountId: ids.checking, categoryId: ids.utilities, autopay: true, isEssential: true, reminderDaysBefore: 2, website: '' },
      { ...demo, name: 'Sample Phone', amountCents: 4_500, isVariableAmount: false, frequency: 'monthly', dueDate: d(-1), accountId: ids.card, categoryId: ids.utilities, autopay: false, isEssential: true, reminderDaysBefore: 2, website: '' },
    ],
    subscriptions: [
      { ...demo, name: 'Sample Video Streaming', amountCents: 1_549, frequency: 'monthly', nextRenewalDate: d(9), status: 'active', stillUseful: 'yes', accountId: ids.card, categoryId: ids.fun, cancelHowTo: '' },
      { ...demo, name: 'Sample Cloud Storage', amountCents: 2_999, frequency: 'yearly', nextRenewalDate: d(40), status: 'active', stillUseful: 'unsure', accountId: ids.card, categoryId: null, cancelHowTo: '' },
      { ...demo, name: 'Sample Fitness App', amountCents: 999, frequency: 'monthly', nextRenewalDate: d(4), status: 'trial', trialEndsOn: d(4), stillUseful: 'unsure', accountId: ids.card, categoryId: ids.fun, cancelHowTo: 'Settings → Account → Cancel' },
    ],
    incomeSources: [{ ...demo, name: 'Sample Job', amountCents: 165_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: d(9), accountId: ids.checking }],
    debts: [
      { ...demo, name: 'Sample Credit Card', debtType: 'credit_card', lender: 'Example Card Co.', balanceCents: 61_520, aprBps: 2_299, minimumPaymentCents: 3_500, nextDueDate: d(12), accountId: ids.card },
      { ...demo, name: 'Sample Student Loan', debtType: 'student_loan', lender: 'Example Servicer', balanceCents: 845_000, aprBps: 499, minimumPaymentCents: 11_200, nextDueDate: d(20), accountId: null },
    ],
    goals: [
      { ...demo, name: 'Sample Emergency Fund', goalType: 'emergency', targetCents: 300_000, savedCents: 120_000, targetDate: d(180), priority: 'high', accountId: ids.savings },
      { ...demo, name: 'Sample Holiday Gifts', goalType: 'sinking_fund', targetCents: 40_000, savedCents: 25_000, targetDate: d(60), priority: 'medium', accountId: ids.savings },
    ],
    reminders: [
      { ...demo, title: 'Sample: review subscriptions', dueDate: d(1), frequency: 'monthly', isRequired: false, done: false },
      { ...demo, title: 'Sample: pay phone bill', dueDate: d(-1), frequency: 'once', isRequired: true, done: false },
    ],
  };
}
