import type { AppSettings } from '../db/settings';
import { addDays, daysBetween, type ISODate } from '../lib/dates';
import { sumCents, type Cents } from '../lib/money';
import type { FinanceData } from './data';
import { coveredKeys } from './recurring';
import { chargeAmount, subscriptionEvents, type SubscriptionEvent } from './subscriptions';

/**
 * Subscription reminders: renewals, free trials ending, and last days to cancel. They can be shown
 * as one combined summary (the default) or one notice per subscription.
 */

export interface SubscriptionReminderSummary {
  items: SubscriptionEvent[];
  /** Total of the renewal charges in the list. */
  totalCents: Cents;
  text: string;
}

const MAX_DAYS = 30;

export function subscriptionReminderSummary(data: Pick<FinanceData, 'subscriptions' | 'bills'>, settings: Pick<AppSettings, 'reminders' | 'subscriptions'>, today: ISODate): SubscriptionReminderSummary {
  const prefs = settings.subscriptions;
  if (!settings.reminders.enabled) return { items: [], totalCents: 0, text: '' };
  const events = subscriptionEvents(data.subscriptions, today, addDays(today, MAX_DAYS), coveredKeys(data.bills));
  const items = events.filter((e) => {
    const days = daysBetween(today, e.date);
    if (e.kind === 'renewal' || e.kind === 'annual') {
      if (!prefs.remindRenewals) return false;
      const own = e.sub.reminderDaysBefore;
      return days <= Math.min(MAX_DAYS, Math.max(0, own == null ? prefs.renewalDays : own));
    }
    if (e.kind === 'trial') return days <= prefs.trialDays;
    if (e.kind === 'deadline') return days <= prefs.deadlineDays;
    if (e.kind === 'ends') return days <= prefs.renewalDays;
    return false;
  });
  const totalCents = sumCents(items.filter((i) => i.kind === 'renewal' || i.kind === 'annual').map((i) => chargeAmount(i.sub)));
  return { items, totalCents, text: summaryText(items) };
}

function summaryText(items: SubscriptionEvent[]): string {
  if (items.length === 0) return '';
  const renewals = items.filter((i) => i.kind === 'renewal' || i.kind === 'annual').length;
  const trials = items.filter((i) => i.kind === 'trial').length;
  const deadlines = items.filter((i) => i.kind === 'deadline').length;
  const parts: string[] = [];
  if (renewals) parts.push(`${renewals} ${renewals === 1 ? 'subscription renews' : 'subscriptions renew'} soon`);
  if (trials) parts.push(`${trials} free ${trials === 1 ? 'trial ends' : 'trials end'}`);
  if (deadlines) parts.push(`${deadlines} ${deadlines === 1 ? 'cancellation deadline' : 'cancellation deadlines'}`);
  const ends = items.length - renewals - trials - deadlines;
  if (ends) parts.push(`${ends} ending`);
  return `${parts.join(', ')}.`;
}

/** One line per subscription, for people who prefer separate notices. */
export function individualNotices(summary: SubscriptionReminderSummary, today: ISODate): string[] {
  return summary.items.map((e) => {
    const days = daysBetween(today, e.date);
    const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
    return `${e.label} ${when}.`;
  });
}
