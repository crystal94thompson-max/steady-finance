import { pruneActivity } from '../db/activity';
import { dailySnapshotIfDue } from '../db/backup';
import { getSettings, updateSettings } from '../db/settings';
import { today } from '../lib/dates';
import { takeDailySnapshots } from '../finance/accounts';
import { billReminderSummary } from '../finance/billReminders';
import { ensureBillOccurrences } from '../finance/bills';
import { loadFinanceData } from '../finance/data';

/** Quiet housekeeping when the app opens. Failures here never block the app. */
export async function runStartupTasks(): Promise<void> {
  try {
    await syncBills();
    await dailySnapshotIfDue();
    await takeDailySnapshots();
    await pruneActivity();
  } catch (error) {
    console.warn('Startup housekeeping skipped:', error);
  }
}

const NOTIFIED_KEY = 'steady.lastNotified';

/**
 * At most one device notification per day, only if turned on: a single summary of upcoming
 * bills (never one alert per bill) plus any required reminders. Nothing is ever paid automatically.
 */
export async function maybeNotify(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const settings = await getSettings();
  if (!settings.reminders.enabled || !settings.reminders.browserNotifications) return;
  const todayDate = today();
  if (localStorage.getItem(NOTIFIED_KEY) === todayDate) return;
  if (settings.bills.summarySnoozedUntil && settings.bills.summarySnoozedUntil > todayDate) return;
  const data = await loadFinanceData();
  const summary = billReminderSummary(data, settings, todayDate);
  const reminders = data.reminders.filter((r) => !r.archived && !r.done && r.isRequired && r.dueDate <= todayDate).length;
  if (summary.items.length === 0 && reminders === 0) return;
  localStorage.setItem(NOTIFIED_KEY, todayDate);
  const parts = [summary.text, reminders ? `${reminders} ${reminders === 1 ? 'reminder' : 'reminders'} for today.` : ''].filter(Boolean);
  new Notification('Steady', { body: `${parts.join(' ')} Open Bills to see them together.`, tag: 'steady-daily' });
}

/** Bring bill due dates up to date when the app opens (also kept in sync while it is open). */
export async function syncBills(): Promise<void> {
  try {
    await ensureBillOccurrences(today());
  } catch (error) {
    console.warn('Bill schedule sync skipped:', error);
  }
}

export { updateSettings };
