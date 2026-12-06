import { beforeEach, expect, it } from 'vitest';
import { db } from '../db/database';
import { resetDb } from '../test/resetDb';
import { enableDemoMode, disableDemoMode } from './demoMode';
import { computeOverview } from '../finance/overview';
import { computeSafeToSpend } from '../finance/safeToSpend';
import { monthKeyOf } from '../finance/period';
import { today } from '../lib/dates';
import { currentBalance } from '../finance/ledger';
import { spendingTrend } from '../finance/charts';
import { loadFinanceData } from '../finance/data';

beforeEach(resetDb);

const load = loadFinanceData;

it('demo data fills every dashboard section without shifting the entered balances, and is fully removable', async () => {
  await enableDemoMode();
  const data = await load();
  const checking = data.accounts.find((a) => a.name === 'Sample Checking')!;
  expect(currentBalance(checking, data.transactions)).toBe(184_250);
  expect(data.transactions.some((t) => t.linkedTable === 'incomeSources')).toBe(true);
  expect(data.transactions.some((t) => t.kind === 'transfer' && t.transferAccountId)).toBe(true);
  expect(data.debtPayments).toHaveLength(6);
  expect(data.debtInstallments).toHaveLength(4);
  expect(data.goalContributions).toHaveLength(4);
  expect(data.savingsChallenges).toHaveLength(1);
  expect(data.challengeEntries).toHaveLength(3);
  expect(data.savingsRules).toHaveLength(1);
  expect(data.financialRoutines).toHaveLength(2);
  expect(data.routineRuns).toHaveLength(1);
  expect(data.calendarEvents).toHaveLength(2);
  const overview = computeOverview(data, monthKeyOf(today()));
  expect(overview.availableCash).toBe(184_250);
  expect(computeSafeToSpend(data, today()).status).not.toBe('empty');
  expect(spendingTrend(data, monthKeyOf(today())).filter((p) => p.amount > 0).length).toBeGreaterThanOrEqual(5);
  await disableDemoMode();
  for (const table of ['transactions', 'billPayments', 'debtPayments', 'debtInstallments', 'debtStrategies', 'debtMilestones', 'goalContributions', 'goals', 'goalMilestones', 'savingsChallenges', 'challengeEntries', 'savingsRules', 'financialRoutines', 'routineRuns', 'calendarEvents', 'accounts']) expect(await db.table(table).count()).toBe(0);
});
