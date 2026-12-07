import { pruneActivity } from '../db/activity';
import { dailySnapshotIfDue } from '../db/backup';
import { getSettings, updateSettings } from '../db/settings';
import { today } from '../lib/dates';
import { takeDailySnapshots } from '../finance/accounts';
import { ensureBillOccurrences } from '../finance/bills';
import { releaseUnusedLimits } from '../finance/paycheckActions';
import { ensureSubscriptionPrices } from '../finance/subscriptionActions';
import { deliverDeviceNotifications, runAutomations } from '../finance/automation/engine';
import { refreshSnapshots } from '../finance/reports/reportActions';

/** Quiet housekeeping when the app opens. Failures here never block the app. */
export async function runStartupTasks(): Promise<void> {
  try {
    await syncBills();
    await syncSubscriptions();
    await releaseLimits();
    await dailySnapshotIfDue();
    await takeDailySnapshots();
    await reportSnapshots();
    await pruneActivity();
  } catch (error) {
    console.warn('Startup housekeeping skipped:', error);
  }
}

/** Month-end report figures: last month's kept once, this month's refreshed. */
async function reportSnapshots(): Promise<void> {
  const settings = await getSettings();
  await refreshSnapshots({ today: today(), weekStartsOn: settings.weekStartsOn, warnAtBps: settings.spending.warnAtBps });
}

/**
 * Automations: due dates, reminders and messages. Runs when Steady opens and every few minutes
 * while it stays open. Reminders cannot arrive while Steady is closed; anything missed in the
 * meantime is caught up once (never one message per missed day). Nothing is ever paid,
 * confirmed, cancelled or moved.
 */
export async function runAutomationCycle(trigger: 'open' | 'schedule' = 'schedule'): Promise<void> {
  try {
    await runAutomations({ trigger });
    await deliverDeviceNotifications();
  } catch (error) {
    console.warn('Automations skipped this time:', error);
  }
}

/** Bring bill due dates up to date when the app opens (also kept in sync while it is open). */
export async function syncBills(): Promise<void> {
  try {
    await ensureBillOccurrences(today());
  } catch (error) {
    console.warn('Bill schedule sync skipped:', error);
  }
}

/** Hand back what monthly subscription limits did not use once their month is over. */
export async function releaseLimits(): Promise<void> {
  try {
    await releaseUnusedLimits(today());
  } catch (error) {
    console.warn('Monthly limit release skipped:', error);
  }
}

/** Keep subscription price history up to date (also kept in sync while the app is open). */
export async function syncSubscriptions(): Promise<void> {
  try {
    await ensureSubscriptionPrices(today());
  } catch (error) {
    console.warn('Subscription price sync skipped:', error);
  }
}

export { updateSettings };
