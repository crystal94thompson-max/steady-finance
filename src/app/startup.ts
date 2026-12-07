import { pruneActivity } from '../db/activity';
import { dailySnapshotIfDue } from '../db/backup';
import { getSettings, updateSettings } from '../db/settings';
import { today } from '../lib/dates';
import { takeDailySnapshots } from '../finance/accounts';
import { billReminderSummary } from '../finance/billReminders';
import { ensureBillOccurrences } from '../finance/bills';
import { loadFinanceData } from '../finance/data';
import { calendarNotification } from '../finance/calendarPriorities';
import { ensureSubscriptionPrices } from '../finance/subscriptionActions';
import { refreshSnapshots } from '../finance/reports/reportActions';
import { individualNotices, subscriptionReminderSummary } from '../finance/subscriptionReminders';

/** Quiet housekeeping when the app opens. Failures here never block the app. */
export async function runStartupTasks(): Promise<void> {
  try {
    await syncBills();
    await syncSubscriptions();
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

const NOTIFIED_KEY = 'steady.lastNotified';

/**
 * At most one round of device notifications per day, only if turned on. By default this is a
 * single summary of upcoming bills and subscriptions (never one alert per bill). People who
 * prefer it can get one notice per subscription instead. Nothing is ever paid or canceled.
 */
export async function maybeNotify(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const settings = await getSettings();
  if (!settings.reminders.enabled || !settings.reminders.browserNotifications) return;
  const todayDate = today();
  if (localStorage.getItem(NOTIFIED_KEY) === todayDate) return;
  const data = await loadFinanceData();
  const billsSnoozed = !!settings.bills.summarySnoozedUntil && settings.bills.summarySnoozedUntil > todayDate;
  const subsSnoozed = !!settings.subscriptions.summarySnoozedUntil && settings.subscriptions.summarySnoozedUntil > todayDate;
  const bills = billsSnoozed ? { items: [], text: '' } : billReminderSummary(data, settings, todayDate);
  const subs = subsSnoozed ? { items: [], text: '', totalCents: 0 } : subscriptionReminderSummary(data, settings, todayDate);
  const reminders = data.reminders.filter((r) => !r.archived && !r.done && r.isRequired && r.dueDate <= todayDate).length;
  if (bills.items.length === 0 && subs.items.length === 0 && reminders === 0) return;
  localStorage.setItem(NOTIFIED_KEY, todayDate);
  const reminderText = reminders ? `${reminders} ${reminders === 1 ? 'reminder' : 'reminders'} for today.` : '';
  if (settings.subscriptions.notifyStyle === 'individual' && subs.items.length > 0) {
    individualNotices(subs, todayDate).forEach((body, i) => new Notification('Steady', { body, tag: `steady-sub-${i}` }));
    const rest = [bills.text, reminderText].filter(Boolean);
    if (rest.length) new Notification('Steady', { body: `${rest.join(' ')} Open Bills to see them together.`, tag: 'steady-daily' });
    return;
  }
  const parts = [bills.text, subs.text, reminderText].filter(Boolean);
  new Notification('Steady', { body: `${parts.join(' ')} Open Steady to see them together.`, tag: 'steady-daily' });
}

/**
 * One calendar notification a day at most, outside quiet hours, and only while Steady is open in a
 * browser tab (it is checked when the app opens and every 15 minutes while it stays open).
 */
export async function maybeNotifyCalendar(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const settings = await getSettings();
  const todayDate = today();
  const body = calendarNotification(await loadFinanceData(), settings, todayDate);
  if (!body) return;
  await updateSettings({ calendar: { reminders: { lastNotified: todayDate } } });
  new Notification('Steady calendar', { body, tag: 'steady-calendar' });
}

/** Bring bill due dates up to date when the app opens (also kept in sync while it is open). */
export async function syncBills(): Promise<void> {
  try {
    await ensureBillOccurrences(today());
  } catch (error) {
    console.warn('Bill schedule sync skipped:', error);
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
