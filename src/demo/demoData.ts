import { addDays, addMonths, type ISODate } from '../lib/dates';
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
    job: createId(),
    rent: createId(),
    cardDebt: createId(),
    emergency: createId(),
  };
  const d = (offset: number) => addDays(todayDate, offset);
  const demo = { isDemo: 1 as const };
  const now = new Date().toISOString();
  // Earlier months of everyday spending, so the trend chart has something to show.
  const history = [-1, -2, -3, -4, -5].flatMap((m, i) => {
    const day = addMonths(todayDate, m);
    return [
      { ...demo, date: day, description: 'Sample grocery store', amountCents: 38_000 + i * 2_150, kind: 'expense' as const, accountId: ids.checking, categoryId: ids.groceries, status: 'cleared' as const },
      { ...demo, date: addDays(day, -4), description: 'Sample cinema', amountCents: 4_200 + i * 900, kind: 'expense' as const, accountId: ids.card, categoryId: ids.fun, status: 'cleared' as const },
    ];
  });

  return {
    accounts: [
      { ...demo, id: ids.checking, name: 'Sample Checking', type: 'checking', institution: 'Example Bank', balanceCents: 184_250, balanceAsOf: todayDate, balanceUpdatedAt: now, includeInNetWorth: true },
      { ...demo, id: ids.savings, name: 'Sample Savings', type: 'savings', institution: 'Example Bank', balanceCents: 420_000, balanceAsOf: todayDate, balanceUpdatedAt: now, includeInNetWorth: true },
      { ...demo, id: ids.card, name: 'Sample Credit Card', type: 'credit_card', institution: 'Example Card Co.', balanceCents: 61_520, balanceAsOf: todayDate, balanceUpdatedAt: now, includeInNetWorth: true },
    ],
    categories: [
      { ...demo, id: ids.groceries, name: 'Groceries', kind: 'expense', monthlyBudgetCents: 45_000, isEssential: true },
      { ...demo, id: ids.housing, name: 'Housing', kind: 'expense', monthlyBudgetCents: null, isEssential: true },
      { ...demo, id: ids.utilities, name: 'Utilities', kind: 'expense', monthlyBudgetCents: 20_000, isEssential: true },
      { ...demo, id: ids.fun, name: 'Fun money', kind: 'expense', monthlyBudgetCents: 10_000, isEssential: false },
      { ...demo, id: ids.salary, name: 'Paycheck', kind: 'income', monthlyBudgetCents: null },
    ],
    transactions: [
      { ...demo, date: d(-1), description: 'Sample grocery store', amountCents: 6_412, kind: 'expense', accountId: ids.checking, categoryId: ids.groceries, status: 'cleared' },
      { ...demo, date: d(-3), description: 'Sample coffee shop', amountCents: 575, kind: 'expense', accountId: ids.card, categoryId: ids.fun, status: 'cleared' },
      { ...demo, date: d(-5), description: 'Sample Job', amountCents: 165_000, kind: 'income', accountId: ids.checking, categoryId: ids.salary, status: 'cleared', linkedTable: 'incomeSources', linkedId: ids.job, linkedDate: d(-5) },
      { ...demo, date: d(-8), description: 'Sample card payment', amountCents: 20_000, kind: 'transfer', accountId: ids.checking, transferAccountId: ids.card, categoryId: null, status: 'cleared' },
      ...history,
      { ...demo, date: d(0), description: 'Sample pharmacy', amountCents: 1_899, kind: 'expense', accountId: ids.card, categoryId: null, status: 'pending' },
    ],
    bills: [
      { ...demo, id: ids.rent, name: 'Sample Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: d(6), accountId: ids.checking, categoryId: ids.housing, autopay: false, isEssential: true, reminderDaysBefore: 3, website: '' },
      { ...demo, name: 'Sample Electric', amountCents: 8_400, isVariableAmount: true, frequency: 'monthly', dueDate: d(2), accountId: ids.checking, categoryId: ids.utilities, autopay: true, isEssential: true, reminderDaysBefore: 2, website: '' },
      { ...demo, name: 'Sample Phone', amountCents: 4_500, isVariableAmount: false, frequency: 'monthly', dueDate: d(-1), accountId: ids.card, categoryId: ids.utilities, autopay: false, isEssential: true, reminderDaysBefore: 2, website: '' },
    ],
    subscriptions: [
      { ...demo, name: 'Sample Video Streaming', amountCents: 1_549, frequency: 'monthly', nextRenewalDate: d(9), status: 'active', stillUseful: 'yes', accountId: ids.card, categoryId: ids.fun, cancelHowTo: '' },
      { ...demo, name: 'Sample Cloud Storage', amountCents: 2_999, frequency: 'yearly', nextRenewalDate: d(40), status: 'active', stillUseful: 'unsure', accountId: ids.card, categoryId: null, cancelHowTo: '' },
      { ...demo, name: 'Sample Fitness App', amountCents: 999, frequency: 'monthly', nextRenewalDate: d(4), status: 'trial', trialEndsOn: d(4), stillUseful: 'unsure', accountId: ids.card, categoryId: ids.fun, cancelHowTo: 'Settings → Account → Cancel' },
    ],
    billPayments: [
      { ...demo, billId: ids.rent, dueDate: addMonths(d(6), -1), paidDate: addMonths(d(4), -1), amountCents: 120_000, accountId: null, transactionId: null },
    ],
    incomeSources: [{ ...demo, id: ids.job, name: 'Sample Job', amountCents: 165_000, isVariableAmount: false, frequency: 'biweekly', nextPayDate: d(9), accountId: ids.checking }],
    debts: [
      { ...demo, id: ids.cardDebt, name: 'Sample Credit Card', debtType: 'credit_card', lender: 'Example Card Co.', originalBalanceCents: 120_000, balanceCents: 61_520, aprBps: 2_299, minimumPaymentCents: 3_500, nextDueDate: d(12), accountId: ids.card },
      { ...demo, name: 'Sample Student Loan', debtType: 'student_loan', lender: 'Example Servicer', originalBalanceCents: 1_200_000, balanceCents: 845_000, aprBps: 499, minimumPaymentCents: 11_200, nextDueDate: d(20), accountId: null },
    ],
    goals: [
      { ...demo, id: ids.emergency, name: 'Sample Emergency Fund', goalType: 'emergency', targetCents: 300_000, savedCents: 120_000, monthlyContributionCents: 20_000, targetDate: d(180), priority: 'high', accountId: ids.savings },
      { ...demo, name: 'Sample Holiday Gifts', goalType: 'sinking_fund', targetCents: 40_000, savedCents: 25_000, monthlyContributionCents: 7_500, targetDate: d(60), priority: 'medium', accountId: ids.savings },
    ],
    debtPayments: [
      { ...demo, debtId: ids.cardDebt, date: addMonths(d(12), -1), dueDate: addMonths(d(12), -1), amountCents: 5_000, accountId: null, transactionId: null },
    ],
    goalContributions: [
      { ...demo, goalId: ids.emergency, date: d(-4), amountCents: 10_000, accountId: null, transactionId: null },
    ],
    reminders: [
      { ...demo, title: 'Sample: review subscriptions', dueDate: d(1), frequency: 'monthly', isRequired: false, done: false },
      { ...demo, title: 'Sample: pay phone bill', dueDate: d(-1), frequency: 'once', isRequired: true, done: false },
    ],
  };
}
