import { pruneActivity } from '../db/activity';
import { dailySnapshotIfDue } from '../db/backup';
import { db } from '../db/database';
import { getSettings, updateSettings } from '../db/settings';
import { buildAgenda } from '../lib/agenda';
import { today } from '../lib/dates';
import { takeDailySnapshots } from '../finance/accounts';

/** Quiet housekeeping when the app opens. Failures here never block the app. */
export async function runStartupTasks(): Promise<void> {
  try {
    await dailySnapshotIfDue();
    await takeDailySnapshots();
    await pruneActivity();
  } catch (error) {
    console.warn('Startup housekeeping skipped:', error);
  }
}

const NOTIFIED_KEY = 'steady.lastNotified';

/** At most one device notification per day, only if turned on and something needs attention. */
export async function maybeNotify(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const settings = await getSettings();
  if (!settings.reminders.enabled || !settings.reminders.browserNotifications) return;
  const todayDate = today();
  if (localStorage.getItem(NOTIFIED_KEY) === todayDate) return;
  const [bills, debts, reminders] = await Promise.all([db.bills.toArray(), db.debts.toArray(), db.reminders.toArray()]);
  const needs = buildAgenda({ bills, debts, reminders }, todayDate, settings.reminders.dueSoonDays, settings.reminders.dueSoonDays).filter(
    (i) => i.required && i.status !== 'upcoming',
  );
  if (needs.length === 0) return;
  localStorage.setItem(NOTIFIED_KEY, todayDate);
  new Notification('Steady', { body: `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} your attention. Open the Dashboard to see.`, tag: 'steady-daily' });
}

export { updateSettings };
