import { addDays, addMonths, type ISODate } from '../lib/dates';
import { createId } from '../lib/ids';
import type { Account, NewRecord, RecordTables, Transaction } from '../db/types';
import { transactionEffect } from '../finance/ledger';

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
    retirement: createId(),
    loanAccount: createId(),
    household: createId(),
    electric: createId(),
    studentLoan: createId(),
    streaming: createId(),
    music: createId(),
    cloud: createId(),
    dining: createId(),
    coffee: createId(),
    sideJob: createId(),
    paycheck: createId(),
    holiday: createId(),
    vacation: createId(),
    challenge: createId(),
    challengeEntries: [createId(), createId(), createId()],
    challengeContributions: [createId(), createId(), createId()],
    groceriesEnvelope: createId(),
    bufferEnvelope: createId(),
    bnpl: createId(),
    medical: createId(),
    weeklyRoutine: createId(),
    routineSteps: [createId(), createId(), createId()],
  };
  const d = (offset: number) => addDays(todayDate, offset);
  const demo = { isDemo: 1 as const };
  // Earlier months of everyday spending, so the trend chart has something to show.
  const history = [-1, -2, -3, -4, -5].flatMap((m, i) => {
    const day = addMonths(todayDate, m);
    return [
      { ...demo, date: day, description: 'Sample grocery store', amountCents: 38_000 + i * 2_150, kind: 'expense' as const, accountId: ids.checking, categoryId: ids.groceries, status: 'cleared' as const },
      { ...demo, date: addDays(day, -4), description: 'Sample cinema', amountCents: 4_200 + i * 900, kind: 'expense' as const, accountId: ids.card, categoryId: ids.fun, status: 'cleared' as const },
      { ...demo, date: addDays(day, -10), description: 'Sample Job', amountCents: 165_000, kind: 'income' as const, accountId: ids.checking, categoryId: ids.salary, status: 'cleared' as const },
      { ...demo, date: addDays(day, -2), description: 'Sample rent', amountCents: 120_000, kind: 'expense' as const, accountId: ids.checking, categoryId: ids.housing, status: 'cleared' as const },
      { ...demo, date: addDays(day, -6), description: 'Sample move to savings', amountCents: 20_000, kind: 'transfer' as const, accountId: ids.checking, transferAccountId: ids.savings, categoryId: null, status: 'cleared' as const },
      { ...demo, date: addDays(day, -8), description: 'Sample card payment', amountCents: 9_000, kind: 'transfer' as const, accountId: ids.checking, transferAccountId: ids.card, categoryId: null, status: 'cleared' as const },
      { ...demo, date: addDays(day, -12), description: 'Sample retirement contribution', amountCents: 15_000, kind: 'transfer' as const, accountId: ids.checking, transferAccountId: ids.retirement, categoryId: null, status: 'cleared' as const },
      { ...demo, date: addDays(day, -14), description: 'Sample loan payment', amountCents: 11_200, kind: 'transfer' as const, accountId: ids.checking, transferAccountId: ids.loanAccount, categoryId: null, status: 'cleared' as const },
    ];
  });
  const openingDate = addMonths(todayDate, -6);
  const recent = [
    { ...demo, date: d(-1), description: 'Sample grocery store', amountCents: 6_412, kind: 'expense' as const, accountId: ids.checking, categoryId: ids.groceries, status: 'cleared' as const },
    { ...demo, date: d(-3), description: 'Sample coffee shop', amountCents: 575, kind: 'expense' as const, accountId: ids.card, categoryId: ids.fun, subcategoryId: ids.coffee, status: 'cleared' as const, necessity: 'discretionary' as const, planned: 'unplanned' as const, tags: ['treat'] },
    { ...demo, date: d(-1), description: 'Sample noodle bar', amountCents: 2_350, kind: 'expense' as const, accountId: ids.card, categoryId: ids.dining, status: 'cleared' as const, necessity: 'discretionary' as const, planned: 'planned' as const },
    { ...demo, date: d(-4), description: 'Sample corner shop (imported)', amountCents: 1_240, kind: 'expense' as const, accountId: ids.checking, categoryId: null, status: 'cleared' as const, needsReview: true, importBatchId: 'sample-import' },
    { ...demo, date: d(-2), description: 'Sample refund: returned shoes', amountCents: 3_500, kind: 'refund' as const, accountId: ids.card, categoryId: ids.fun, status: 'cleared' as const },
    { ...demo, date: d(-6), description: 'Sample interest charge', amountCents: 1_160, kind: 'interest' as const, accountId: ids.card, categoryId: null, status: 'cleared' as const },
    // Money in that is not income: shown apart in Reports.
    { ...demo, date: d(-3), description: 'Sample work travel reimbursement', amountCents: 4_200, kind: 'income' as const, incomeType: 'reimbursement' as const, accountId: ids.checking, categoryId: null, status: 'cleared' as const },
    { ...demo, date: d(-5), description: 'Sample Job', amountCents: 165_000, kind: 'income' as const, accountId: ids.checking, categoryId: ids.salary, status: 'cleared' as const, linkedTable: 'incomeSources' as const, linkedId: ids.job, linkedDate: d(-5) },
    { ...demo, date: d(-8), description: 'Sample card payment', amountCents: 20_000, kind: 'transfer' as const, accountId: ids.checking, transferAccountId: ids.card, categoryId: null, status: 'cleared' as const },
    ...history,
    // Earlier subscription charges, linked to their subscriptions (the streaming price went up two months ago).
    ...[-3, -2, -1].map((m) => ({ ...demo, date: addMonths(d(9), m), description: 'Sample Video Streaming', amountCents: m === -3 ? 1_399 : 1_549, kind: 'expense' as const, accountId: ids.card, categoryId: ids.fun, status: 'cleared' as const, linkedTable: 'subscriptions' as const, linkedId: ids.streaming, linkedDate: addMonths(d(9), m) })),
    ...[-4, -3].map((m) => ({ ...demo, date: addMonths(d(15), m), description: 'Sample Music', amountCents: 1_099, kind: 'expense' as const, accountId: ids.card, categoryId: ids.fun, status: 'cleared' as const, linkedTable: 'subscriptions' as const, linkedId: ids.music, linkedDate: addMonths(d(15), m) })),
    { ...demo, date: d(0), description: 'Sample pharmacy', amountCents: 1_899, kind: 'expense' as const, accountId: ids.card, categoryId: null, status: 'pending' as const },
  ];
  // Each account starts six months ago with whatever opening balance makes today's balance the round figure below.
  const opening = (account: { id: string; type: Account['type'] }, today: number) => {
    const probe = { ...account, openingBalanceCents: 0, openingDate } as Account;
    const moved = recent.filter((t) => t.status === 'cleared' && t.date >= openingDate).reduce((sum, t) => sum + transactionEffect({ archived: 0, transferAccountId: null, ...t } as Transaction, probe), 0);
    return { openingBalanceCents: today - moved, openingDate, balanceAsOf: todayDate, includeInNetWorth: true, draft: false };
  };

  return {
    accountGroups: [{ ...demo, id: ids.household, name: 'Household', sortOrder: 0 }],
    accounts: [
      { ...demo, id: ids.checking, name: 'Sample Checking', type: 'checking', institution: 'Example Bank', purpose: 'spending', groupId: ids.household, sortOrder: 0, icon: 'bank', color: 'blue', ...opening({ id: ids.checking, type: 'checking' }, 184_250) },
      { ...demo, id: ids.savings, name: 'Sample Savings', type: 'savings', institution: 'Example Bank', purpose: 'emergency', aprBps: 410, sortOrder: 1, icon: 'piggy', color: 'green', ...opening({ id: ids.savings, type: 'savings' }, 420_000) },
      { ...demo, id: ids.card, name: 'Sample Credit Card', type: 'credit_card', institution: 'Example Card Co.', purpose: 'spending', creditLimitCents: 300_000, aprBps: 2_299, minimumPaymentCents: 3_500, paymentDueDate: d(12), sortOrder: 2, icon: 'card', color: 'purple', ...opening({ id: ids.card, type: 'credit_card' }, 61_520) },
      { ...demo, id: ids.retirement, name: 'Sample Retirement', type: 'retirement', institution: 'Example Pensions', purpose: 'long_term', sortOrder: 3, icon: 'sprout', color: 'ochre', ...opening({ id: ids.retirement, type: 'retirement' }, 1_284_000) },
      { ...demo, id: ids.loanAccount, name: 'Sample Student Loan', type: 'student_loan', institution: 'Example Servicer', purpose: 'debt', aprBps: 499, minimumPaymentCents: 11_200, paymentDueDate: d(20), sortOrder: 4, icon: 'school', color: 'slate', ...opening({ id: ids.loanAccount, type: 'student_loan' }, 845_000) },
    ],
    categories: [
      { ...demo, id: ids.groceries, name: 'Groceries', kind: 'expense', budgetCents: 45_000, budgetPeriod: 'monthly', rollover: true, isEssential: true, color: 'green', sortOrder: 0 },
      { ...demo, id: ids.housing, name: 'Housing', kind: 'expense', budgetCents: null, budgetPeriod: 'monthly', isEssential: true, color: 'blue', sortOrder: 1 },
      { ...demo, id: ids.utilities, name: 'Utilities', kind: 'expense', budgetCents: 20_000, budgetPeriod: 'monthly', isEssential: true, color: 'slate', sortOrder: 2 },
      { ...demo, id: ids.dining, name: 'Dining out', kind: 'expense', budgetCents: 4_000, budgetPeriod: 'weekly', isEssential: false, color: 'ochre', sortOrder: 3 },
      { ...demo, id: ids.fun, name: 'Fun money', kind: 'expense', budgetCents: 10_000, budgetPeriod: 'monthly', isEssential: false, color: 'blush', sortOrder: 4 },
      { ...demo, id: ids.coffee, name: 'Coffee', kind: 'expense', parentId: ids.fun, isEssential: false, color: 'ochre', sortOrder: 0 },
      { ...demo, id: ids.salary, name: 'Paycheck', kind: 'income', budgetCents: null },
    ],
    transactions: recent,
    bills: [
      // The due date is the first one on the schedule; later ones follow from it.
      { ...demo, id: ids.rent, name: 'Sample Rent', amountCents: 120_000, isVariableAmount: false, frequency: 'monthly', dueDate: addMonths(d(6), -3), accountId: ids.checking, categoryId: ids.housing, autopay: false, isEssential: true, reminderDaysBefore: 5, website: '', incomeSourceId: ids.job, paycheckSplit: '2' },
      { ...demo, id: ids.electric, name: 'Sample Electric', amountCents: 8_400, isVariableAmount: true, frequency: 'monthly', dueDate: addMonths(d(2), -3), accountId: ids.checking, categoryId: ids.utilities, autopay: true, isEssential: true, reminderDaysBefore: 2, website: 'https://example.com/pay' },
      { ...demo, name: 'Sample Phone', amountCents: 4_500, isVariableAmount: false, frequency: 'monthly', dueDate: d(-1), accountId: ids.card, categoryId: ids.utilities, autopay: false, isEssential: true, reminderDaysBefore: 2, website: '' },
      { ...demo, name: 'Sample Internet', amountCents: 6_000, isVariableAmount: false, frequency: 'every4weeks', dueDate: d(11), accountId: ids.checking, categoryId: ids.utilities, autopay: true, isEssential: true, weekendRule: 'after', website: '' },
      { ...demo, name: 'Sample Car Insurance', amountCents: 32_000, isVariableAmount: false, frequency: 'quarterly', dueDate: d(24), accountId: ids.checking, categoryId: null, autopay: false, isEssential: true, website: '' },
      { ...demo, name: 'Sample Student Loan', amountCents: 11_200, isVariableAmount: false, frequency: 'monthly', dueDate: d(20), accountId: ids.checking, categoryId: null, autopay: false, isEssential: true, coversTable: 'debts', coversId: ids.studentLoan, website: '' },
    ],
    // Earlier due dates that were already paid, so history and averages have something to show.
    billOccurrences: [
      ...[-3, -2, -1].map((m) => ({ ...demo, id: `${ids.rent}-${m}`, billId: ids.rent, scheduledDate: addMonths(d(6), m), dueDate: addMonths(d(6), m), amountDueCents: 120_000 })),
      ...[[-3, 7_900], [-2, 8_650], [-1, 9_300]].map(([m, amount]) => ({ ...demo, id: `${ids.electric}-${m}`, billId: ids.electric, scheduledDate: addMonths(d(2), m), dueDate: addMonths(d(2), m), amountDueCents: amount, amountIsActual: true })),
    ],
    subscriptions: [
      { ...demo, id: ids.streaming, name: 'Sample Video Streaming', plan: 'Standard', amountCents: 1_399, feesCents: 150, frequency: 'monthly', nextRenewalDate: d(9), startDate: addMonths(d(9), -14), status: 'active', autoRenew: true, importance: 'frequent', usage: 'weekly', icon: '🎬', accountId: ids.card, categoryId: ids.fun, website: 'https://example.com/account', cancelHowTo: '' },
      { ...demo, id: ids.cloud, name: 'Sample Cloud Storage', plan: '200 GB', amountCents: 2_999, frequency: 'yearly', nextRenewalDate: d(40), startDate: addMonths(d(40), -24), status: 'considering', autoRenew: true, importance: 'occasional', icon: '☁️', accountId: ids.card, categoryId: null, cancelFeeCents: 0, cancelHowTo: '' },
      { ...demo, name: 'Sample Fitness App', plan: 'Premium', amountCents: 999, frequency: 'monthly', nextRenewalDate: d(4), status: 'trial', trialEndsOn: d(4), cancelDeadline: d(3), autoRenew: true, importance: 'occasional', icon: '🏃', accountId: ids.card, categoryId: ids.fun, cancelHowTo: 'Settings → Account → Cancel' },
      { ...demo, name: 'Sample Newspaper', amountCents: 400, frequency: 'custom', customEvery: 2, customUnit: 'weeks', nextRenewalDate: d(6), status: 'paused', autoRenew: true, importance: 'rare', icon: '📰', accountId: ids.checking, categoryId: null, cancelHowTo: '' },
      { ...demo, id: ids.music, name: 'Sample Music', amountCents: 1_099, frequency: 'monthly', nextRenewalDate: addMonths(d(15), -2), status: 'cancelled', autoRenew: false, cancelledOn: addMonths(d(15), -2), cancelConfirmation: 'SAMPLE-1234', importance: 'occasional', icon: '🎵', accountId: ids.card, categoryId: ids.fun, cancelHowTo: '' },
    ],
    subscriptionPrices: [
      { ...demo, subscriptionId: ids.streaming, effectiveDate: addMonths(d(9), -14), amountCents: 1_299, source: 'setup' },
      { ...demo, subscriptionId: ids.streaming, effectiveDate: addMonths(d(9), -8), amountCents: 1_399, source: 'edit' },
      { ...demo, subscriptionId: ids.streaming, effectiveDate: addMonths(d(9), -2), amountCents: 1_549, source: 'charge' },
    ],
    billPayments: [
      ...[-3, -2, -1].map((m) => ({ ...demo, billId: ids.rent, occurrenceId: `${ids.rent}-${m}`, dueDate: addMonths(d(6), m), paidDate: addMonths(d(4), m), amountCents: 120_000, accountId: null, transactionId: null, createdTransaction: false })),
      ...[[-3, 7_900], [-2, 8_650], [-1, 9_300]].map(([m, amount]) => ({ ...demo, billId: ids.electric, occurrenceId: `${ids.electric}-${m}`, dueDate: addMonths(d(2), m), paidDate: addMonths(d(2), m), amountCents: amount, accountId: null, transactionId: null, createdTransaction: false })),
    ],
    incomeSources: [
      { ...demo, id: ids.job, name: 'Sample Job', incomeType: 'employment', amountCents: 165_000, isVariableAmount: false, frequency: 'biweekly', irregular: false, nextPayDate: d(9), accountId: ids.checking },
      { ...demo, id: ids.sideJob, name: 'Sample Side Job', incomeType: 'additional', amountCents: 30_000, isVariableAmount: true, frequency: 'once', irregular: true, nextPayDate: d(16), accountId: ids.checking },
    ],
    // The paycheck that arrived 5 days ago (its income entry is above), with part of it planned.
    paychecks: [
      { ...demo, id: ids.paycheck, incomeSourceId: ids.job, expectedDate: d(-5), expectedCents: null, accountId: ids.checking, transactionId: null, finalizedAt: null, reconciledAt: null, routine: { step: 3, done: ['confirm', 'review', 'bills'] }, skipped: false },
      { ...demo, incomeSourceId: ids.sideJob, name: '', expectedDate: d(16), expectedCents: 30_000, accountId: ids.checking, transactionId: null, finalizedAt: null, reconciledAt: null, routine: null, skipped: false },
    ],
    paycheckAllocations: [
      { ...demo, paycheckId: ids.paycheck, group: 'bills', targetType: 'bill', targetId: ids.rent, dueKey: `bill:${ids.rent}:${d(6)}`, dueDate: d(6), label: 'Sample Rent', amountCents: 60_000, source: 'split', settledAt: null },
      { ...demo, paycheckId: ids.paycheck, group: 'essentials', targetType: 'envelope', targetId: ids.groceriesEnvelope, dueKey: null, dueDate: null, label: 'Groceries', amountCents: 20_000, source: 'suggested', settledAt: null },
      { ...demo, paycheckId: ids.paycheck, group: 'savings', targetType: 'goal', targetId: ids.emergency, dueKey: null, dueDate: null, label: 'Sample Emergency Fund', amountCents: 10_000, source: 'suggested', settledAt: d(-4) },
      { ...demo, paycheckId: ids.paycheck, group: 'buffer', targetType: 'envelope', targetId: ids.bufferEnvelope, dueKey: null, dueDate: null, label: 'Sample Buffer', amountCents: 5_000, source: 'manual', settledAt: null },
    ],
    envelopes: [
      { ...demo, id: ids.groceriesEnvelope, name: 'Groceries', purpose: 'groceries', essential: true, targetCents: 45_000, targetPer: 'month', categoryIds: [ids.groceries], debtId: null, accountId: ids.checking, color: 'green', sortOrder: 0, startDate: d(-5) },
      { ...demo, id: ids.bufferEnvelope, name: 'Sample Buffer', purpose: 'buffer', essential: false, targetCents: 50_000, targetPer: 'total', categoryIds: [], debtId: null, accountId: ids.savings, color: null, sortOrder: 1, startDate: d(-5) },
    ],
    allocationTemplates: [
      {
        ...demo, name: 'Sample paycheck plan', incomeSourceId: ids.job, lines: [
          { id: createId(), group: 'bills', targetType: 'none', targetId: null, label: 'Bills due', mode: 'need', amountCents: null, percentBps: null },
          { id: createId(), group: 'debts', targetType: 'none', targetId: null, label: 'Debt payments due', mode: 'need', amountCents: null, percentBps: null },
          { id: createId(), group: 'essentials', targetType: 'envelope', targetId: ids.groceriesEnvelope, label: 'Groceries', mode: 'need', amountCents: null, percentBps: null },
          { id: createId(), group: 'savings', targetType: 'goal', targetId: ids.emergency, label: 'Sample Emergency Fund', mode: 'percent', amountCents: null, percentBps: 500 },
          { id: createId(), group: 'buffer', targetType: 'envelope', targetId: ids.bufferEnvelope, label: 'Sample Buffer', mode: 'rest', amountCents: null, percentBps: null },
        ],
      },
    ],
    debts: [
      { ...demo, id: ids.cardDebt, name: 'Sample Credit Card', debtType: 'credit_card', lender: 'Example Card Co.', originalBalanceCents: 120_000, balanceCents: 61_520, aprBps: 2_299, minimumPaymentCents: 3_500, nextDueDate: d(12), accountId: ids.card, status: 'active', autopay: false, paymentAccountId: ids.checking, incomeSourceId: ids.job, balanceAsOf: d(-3) },
      { ...demo, id: ids.studentLoan, name: 'Sample Student Loan', debtType: 'student_loan', lender: 'Example Servicer', originalBalanceCents: 1_200_000, balanceCents: 845_000, aprBps: 499, minimumPaymentCents: 11_200, nextDueDate: d(20), accountId: ids.loanAccount, status: 'active', autopay: false, termMonths: 120, originationDate: addMonths(todayDate, -40), paymentAccountId: ids.checking, balanceAsOf: d(-10) },
      { ...demo, id: ids.bnpl, name: 'Sample Desk (pay later)', debtType: 'afterpay', lender: 'Afterpay', merchant: 'Example Furniture', originalBalanceCents: 32_000, balanceCents: 24_000, aprBps: null, minimumPaymentCents: 8_000, nextDueDate: d(5), status: 'active', autopay: true, originationDate: d(-9), paymentAccountId: ids.card, balanceAsOf: d(-9) },
      { ...demo, id: ids.medical, name: 'Sample Clinic Bill', debtType: 'medical', lender: 'Example Clinic', originalBalanceCents: 60_000, balanceCents: 45_000, aprBps: 0, minimumPaymentCents: 5_000, nextDueDate: d(16), status: 'active', autopay: false, paymentAccountId: ids.checking, balanceAsOf: d(-20) },
    ],
    debtInstallments: [0, 1, 2, 3].map((i) => ({ ...demo, id: `${ids.bnpl}-i${i + 1}`, debtId: ids.bnpl, seq: i + 1, dueDate: d(-9 + i * 14), amountCents: 8_000, interestCents: 0 })),
    debtRateChanges: [
      { ...demo, debtId: ids.cardDebt, date: addMonths(todayDate, -14), aprBps: 2_299, kind: 'standard' },
      { ...demo, debtId: ids.studentLoan, date: addMonths(todayDate, -40), aprBps: 499, kind: 'standard' },
    ],
    debtBalances: [
      ...[-5, -4, -3, -2, -1].map((m, i) => ({ ...demo, debtId: ids.medical, date: addMonths(todayDate, m), balanceCents: 60_000 - i * 3_000, creditLimitCents: null, source: 'update' as const })),
      { ...demo, debtId: ids.bnpl, date: d(-9), balanceCents: 32_000, creditLimitCents: null, source: 'opening' },
    ],
    debtStrategies: [
      { ...demo, name: 'Sample plan', method: 'avalanche', extraCents: 10_000, frequency: 'monthly', customOrder: [], targetDate: null, active: true },
    ],
    debtMilestones: [
      { ...demo, kind: 'repaid_amount', label: 'First $500 repaid', amountCents: 50_000, percentBps: null, debtId: null, enabled: true, achievedAt: d(-30), celebratedAt: new Date().toISOString() },
      { ...demo, kind: 'repaid_amount', label: 'First $1,000 repaid', amountCents: 100_000, percentBps: null, debtId: null, enabled: true, achievedAt: null, celebratedAt: null },
      { ...demo, kind: 'percent', label: '50% of debt paid off', amountCents: null, percentBps: 5_000, debtId: null, enabled: true, achievedAt: null, celebratedAt: null },
      { ...demo, kind: 'debt_free', label: 'Debt-free', amountCents: null, percentBps: null, debtId: null, enabled: true, achievedAt: null, celebratedAt: null },
    ],
    purchaseIdeas: [
      { ...demo, item: 'Sample headphones', priceCents: 12_900, reason: 'Old pair is wearing out', priority: 'medium', waitHours: 168, waitStartedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), intendedDate: null, link: '', goalId: null, categoryId: ids.fun, answers: { planned: 'yes', canWait: 'yes' }, status: 'waiting' },
    ],
    spendingChallenges: [
      { ...demo, name: 'Sample no-spend week', startDate: d(-4), endDate: d(2), categoryIds: [ids.fun, ids.dining], allowedCategoryIds: [ids.groceries] },
    ],
    goals: [
      // Emergency fund measured in months of essential costs (worked out from the sample bills, debts and categories).
      { ...demo, id: ids.emergency, name: 'Sample Emergency Fund', goalType: 'emergency', targetCents: 300_000, savedCents: 120_000, startingCents: 110_000, contributionCents: 10_000, contributionFrequency: 'per_paycheck', incomeSourceId: ids.job, monthlyContributionCents: 21_667, targetDate: null, priority: 'high', accountId: ids.savings, emergencyBasis: 'months', emergencyMonths: 3, sortOrder: 0, icon: 'shield', color: 'green', status: 'active' },
      // A planned expense that comes back every year: it starts again after it is paid, keeping its history.
      { ...demo, id: ids.holiday, name: 'Sample Holiday Gifts', goalType: 'holiday', sinkingFund: true, repeatsYearly: true, targetCents: 40_000, savedCents: 25_000, monthlyContributionCents: 7_500, contributionCents: 7_500, contributionFrequency: 'monthly', targetDate: d(60), priority: 'medium', accountId: ids.savings, sortOrder: 1, icon: 'sparkle', color: 'purple', status: 'active' },
      { ...demo, id: ids.vacation, name: 'Sample Weekend Trip', goalType: 'vacation', targetCents: 90_000, savedCents: 1_800, startingCents: 0, contributionCents: null, contributionFrequency: 'monthly', monthlyContributionCents: null, targetDate: d(240), priority: 'low', accountId: ids.savings, sortOrder: 2, icon: 'sun', color: 'blue', status: 'active', notes: 'Filled by the sample envelope challenge and the 5% rule.' },
    ],
    goalMilestones: [
      { ...demo, goalId: ids.emergency, kind: 'percent', label: '25% of Sample Emergency Fund', percentBps: 2_500, amountCents: null, enabled: true, achievedAt: d(-40), celebratedAt: new Date().toISOString() },
      { ...demo, goalId: ids.emergency, kind: 'percent', label: '50% of Sample Emergency Fund', percentBps: 5_000, amountCents: null, enabled: true, achievedAt: null, celebratedAt: null },
      { ...demo, goalId: null, kind: 'amount', label: 'First $1,500 saved across goals', percentBps: null, amountCents: 150_000, enabled: true, achievedAt: null, celebratedAt: null },
    ],
    savingsChallenges: [
      { ...demo, id: ids.challenge, name: 'Sample 100 envelopes', kind: 'envelopes', goalId: ids.vacation, status: 'active', startDate: d(-20), frequency: 'any', slotCount: 100, startCents: 200, incrementCents: 200, roundToCents: null, pausedAt: null, completedAt: null },
    ],
    challengeEntries: [3, 12, 30].map((slot, i) => ({ ...demo, id: ids.challengeEntries[i], challengeId: ids.challenge, slot, date: d(-15 + i * 5), amountCents: slot * 200, contributionId: ids.challengeContributions[i], transactionIds: [] })),
    savingsRules: [
      { ...demo, goalId: ids.vacation, kind: 'percent', percentBps: 500, amountCents: null, incomeSourceId: ids.job, enabled: true, sortOrder: 0 },
    ],
    debtPayments: [
      { ...demo, debtId: ids.cardDebt, date: addMonths(d(12), -1), dueDate: addMonths(d(12), -1), amountCents: 5_000, accountId: null, transactionId: null, kind: 'minimum', effectCents: -5_000, principalCents: 3_860, interestCents: 1_140, feeCents: 0, installmentId: null, reconciledAt: null, createdTransaction: false },
      { ...demo, debtId: ids.bnpl, date: d(-9), dueDate: d(-9), amountCents: 8_000, accountId: ids.card, transactionId: null, kind: 'minimum', effectCents: -8_000, principalCents: 8_000, interestCents: 0, feeCents: 0, installmentId: `${ids.bnpl}-i1`, reconciledAt: null, createdTransaction: false, notes: 'Paid at checkout' },
      ...[-4, -3, -2, -1].map((m) => ({ ...demo, debtId: ids.medical, date: addMonths(d(16), m), dueDate: addMonths(d(16), m), amountCents: 3_750, accountId: ids.checking, transactionId: null, kind: 'minimum' as const, effectCents: -3_750, principalCents: null, interestCents: null, feeCents: null, installmentId: null, reconciledAt: null, createdTransaction: false })),
    ],
    goalContributions: [
      // Assigned amounts: money already in Sample Savings, given to a goal. No transfer is created.
      { ...demo, goalId: ids.emergency, date: d(-4), amountCents: 10_000, accountId: null, transactionId: null, kind: 'regular', effectCents: 10_000, method: 'assigned', createdTransaction: false, cycle: 1 },
      ...[3, 12, 30].map((slot, i) => ({ ...demo, id: ids.challengeContributions[i], goalId: ids.vacation, date: d(-15 + i * 5), amountCents: slot * 200, accountId: null, transactionId: null, kind: 'challenge' as const, effectCents: slot * 200, method: 'assigned' as const, createdTransaction: false, cycle: 1, challengeId: ids.challenge, challengeEntryId: ids.challengeEntries[i] })),
    ],
    // Routines with a run already started (one step ticked), and two custom events.
    financialRoutines: [
      {
        ...demo, id: ids.weeklyRoutine, name: 'Sample weekly money review', kind: 'weekly', weekday: new Date(`${d(2)}T12:00:00`).getDay(), monthDay: null, incomeSourceId: null,
        steps: [{ id: ids.routineSteps[0], label: 'Review category spending' }, { id: ids.routineSteps[1], label: 'Reconcile account balances' }, { id: ids.routineSteps[2], label: 'Prepare for upcoming bills' }],
        startDate: d(-30), frequency: null, customEvery: null, customUnit: null, status: 'active', pausedUntil: null, reminderOffsets: null, sortOrder: 0, color: null,
        preferredTime: '18:30', durationMinutes: 15, remindersOn: true,
      },
      {
        ...demo, name: 'Sample payday routine', kind: 'payday', weekday: null, monthDay: null, incomeSourceId: ids.job,
        steps: [{ id: createId(), label: 'Confirm income received' }, { id: createId(), label: 'Complete paycheck allocations' }, { id: createId(), label: 'Review funding priorities' }],
        startDate: d(-30), frequency: null, customEvery: null, customUnit: null, status: 'active', pausedUntil: null, reminderOffsets: null, sortOrder: 1, color: null,
      },
    ],
    // A reusable routine template.
    routineTemplates: [
      { ...demo, name: 'Sample Sunday reset', kind: 'weekly', steps: ['Check account balances', 'Look at bills due this week', 'Add receipts from the week'], preferredTime: '10:00', durationMinutes: 15, reminderOffsets: null },
    ],
    routineRuns: [
      { ...demo, routineId: ids.weeklyRoutine, scheduledDate: d(2), dueDate: d(2), done: [ids.routineSteps[0]], completedAt: null, skipped: false },
    ],
    calendarEvents: [
      { ...demo, title: 'Sample: renew car registration', date: d(18), frequency: 'yearly', customEvery: null, customUnit: null, endDate: null, direction: 'none', amountCents: null, accountId: null, categoryId: null, color: null, reminderOffsets: [7, 1], inForecast: false, isTask: true },
      { ...demo, title: 'Sample: tax refund (estimate)', date: d(27), frequency: 'once', customEvery: null, customUnit: null, endDate: null, direction: 'in', amountCents: 42_000, accountId: ids.checking, categoryId: null, color: null, reminderOffsets: null, inForecast: false, isTask: false, notes: 'Not counted in the cash-flow projection until it arrives.' },
    ],
    // A monthly review started for last month, to show resuming where you left off.
    monthlyReviews: [
      {
        ...demo, month: addMonths(`${todayDate.slice(0, 7)}-01`, -1).slice(0, 7), step: 3, done: ['reconcile', 'income', 'spending'],
        stepNotes: { reconcile: 'Sample note: balances matched the bank.' }, accomplishments: ['Sample: paid every bill on time'], improvement: '', reflection: '',
        startedAt: `${d(-2)}T12:00:00.000Z`, completedAt: null, summary: null,
      },
    ],
    reminders: [
      { ...demo, title: 'Sample: review subscriptions', dueDate: d(1), frequency: 'monthly', isRequired: false, done: false },
      { ...demo, title: 'Sample: pay phone bill', dueDate: d(-1), frequency: 'once', isRequired: true, done: false },
    ],
  };
}
