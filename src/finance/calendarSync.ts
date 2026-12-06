import { buildIcs, type IcsEvent } from '../lib/ics';
import type { Cents } from '../lib/money';
import { EVENT_TYPE_LABELS, PAYMENT_STATUS_LABELS, type FinancialEvent } from './calendar';

/**
 * Getting calendar events out of Steady. Today there is one way: a downloaded .ics file, which
 * Google Calendar, Apple Calendar and Outlook can import. Steady connects to nothing outside the
 * device. A future connected calendar would be another `CalendarProvider`: it receives the same
 * export events (with the same stable ids, so a second sync updates instead of duplicating).
 */

export interface ExportOptions {
  /** Amounts are left out unless asked for, since calendar apps often sync to other services. */
  includeAmounts: boolean;
  includeCompleted: boolean;
  /** Add alarms from each event's reminder days. */
  includeAlarms: boolean;
  money: (c: Cents) => string;
}

export interface CalendarProvider {
  id: string;
  label: string;
  /** Needs an outside connection (none are available yet). */
  needsConnection: boolean;
  available: boolean;
}

export const CALENDAR_PROVIDERS: CalendarProvider[] = [
  { id: 'ics', label: 'Calendar file (.ics)', needsConnection: false, available: true },
  { id: 'google', label: 'Google Calendar (connected)', needsConnection: true, available: false },
  { id: 'apple', label: 'Apple Calendar (connected)', needsConnection: true, available: false },
];

/** The events in a neutral export shape, with ids that stay the same between exports. */
export function toExportEvents(events: FinancialEvent[], options: ExportOptions): IcsEvent[] {
  return events
    .filter((e) => options.includeCompleted || !e.completed)
    .map((e) => {
      const amount = options.includeAmounts ? (e.actualCents ?? e.expectedCents) : null;
      const lines = [
        EVENT_TYPE_LABELS[e.type],
        e.paymentStatus !== 'none' ? `Status: ${PAYMENT_STATUS_LABELS[e.paymentStatus]}` : '',
        amount != null ? `${e.actualCents != null ? 'Amount' : 'Expected'}: ${options.money(amount)}${e.projected ? ' (a plan, not money you have)' : ''}` : '',
        e.estimate ? 'This date is an estimate.' : '',
        e.postponed ? `Moved from ${e.originalDate}.` : '',
        'From Steady. This is a copy: changes made here do not go back to Steady.',
      ].filter(Boolean);
      return {
        uid: `${e.key}@steady.local`, date: e.date,
        summary: amount != null ? `${e.title} (${options.money(amount)})` : e.title,
        description: lines.join('\n'), categories: [EVENT_TYPE_LABELS[e.type]],
        alarms: options.includeAlarms && !e.completed && !e.remindersOff ? e.reminderOffsets : [],
      };
    });
}

export function exportIcs(events: FinancialEvent[], options: ExportOptions, now?: Date): string {
  return buildIcs(toExportEvents(events, options), { calendarName: 'Steady financial calendar', now });
}
