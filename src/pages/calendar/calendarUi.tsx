import { useMemo } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import type { CalendarPrefs } from '../../db/settings';
import { EVENT_TYPE_LABELS, filterEvents, generateEvents, PAYMENT_STATUS_LABELS, type EventType, type FinancialEvent } from '../../finance/calendar';
import { projectCashFlow, type CashFlowProjection } from '../../finance/calendarForecast';
import type { FinanceData } from '../../finance/data';
import { addDays, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

/** One icon per kind of event, used everywhere so each kind always looks the same. */
export const TYPE_ICON: Record<EventType, IconName> = {
  payday: 'paycheck', bill: 'receipt', subscription: 'repeat', debt: 'scale', installment: 'card', savings: 'piggy', sinking: 'wallet',
  trial: 'clock', cancel_deadline: 'alert', promo: 'chart', goal: 'sprout', routine: 'list', task: 'check', custom: 'sparkle',
};

/** Short status words shown on a chip (the full wording is in the details). */
export function chipStatus(e: FinancialEvent): string {
  if (e.estimate) return 'Estimate';
  if (e.overdue && !e.completed) return 'Overdue';
  if (e.type === 'payday') return e.completed ? 'Received' : 'Expected';
  if (e.completed) return e.paymentStatus === 'skipped' ? 'Skipped' : e.isTask || e.type === 'routine' ? 'Done' : 'Paid';
  if (e.paymentStatus === 'partial') return 'Partly paid';
  if (e.postponed) return 'Moved';
  return '';
}

export function useCalendarPrefs(): [CalendarPrefs, (changes: Partial<CalendarPrefs>) => void] {
  const { settings, update } = useSettings();
  return [settings.calendar, (changes) => void update({ calendar: changes })];
}

/** The colour of an event: its own (custom events), else the colour chosen for its kind. */
export function eventColor(e: FinancialEvent, prefs: CalendarPrefs, data: FinanceData): string {
  if (e.source?.table === 'calendarEvents') {
    const own = data.calendarEvents.find((c) => c.id === e.source!.id)?.color;
    if (own) return own;
  }
  if (e.source?.table === 'financialRoutines' || e.type === 'routine') {
    const own = data.financialRoutines.find((r) => r.id === e.routine?.routineId)?.color;
    if (own) return own;
  }
  return prefs.colors[e.type] ?? 'slate';
}

export interface CalendarModel {
  /** Every event in the window, with filters applied. */
  events: FinancialEvent[];
  /** Before filters (reminders and the projection always use all of them). */
  all: FinancialEvent[];
  projection: CashFlowProjection;
  from: ISODate;
  to: ISODate;
}

/** How far back to look so overdue items still show, and how far ahead to project. */
export const LOOKBACK_DAYS = 60;

export function useCalendarModel(data: FinanceData, viewFrom: ISODate, viewTo: ISODate, today: ISODate, projectTo: ISODate): CalendarModel {
  const [prefs] = useCalendarPrefs();
  const from = [viewFrom, addDays(today, -LOOKBACK_DAYS)].sort()[0];
  const to = [viewTo, projectTo, addDays(today, 31)].sort().at(-1)!;
  const all = useMemo(() => generateEvents(data, from, to, today, { offsets: prefs.reminders.offsets }), [data, from, to, today, prefs.reminders.offsets]);
  const events = useMemo(() => filterEvents(all, prefs), [all, prefs]);
  const projection = useMemo(
    () => projectCashFlow(data, all, today, projectTo, { includeSavings: prefs.forecastSavings, includeCustom: prefs.forecastCustom }),
    [data, all, today, projectTo, prefs.forecastSavings, prefs.forecastCustom],
  );
  return { events, all, projection, from, to };
}

/**
 * One event as a button: icon, name, and (unless compact) its amount and status in words. The
 * colour only repeats what the icon and words already say.
 */
export function EventChip({ event, color, onOpen, compact = false, showDate = false }: { event: FinancialEvent; color: string; onOpen: (e: FinancialEvent) => void; compact?: boolean; showDate?: boolean }) {
  const { moneyText, date } = useSettings();
  const status = chipStatus(event);
  const amount = event.actualCents ?? event.expectedCents;
  return (
    <button
      type="button"
      className={`fc-chip fc-color-${color}${event.completed ? ' is-done' : ''}${event.overdue && !event.completed ? ' is-overdue' : ''}${event.estimate ? ' is-estimate' : ''}`}
      onClick={() => onOpen(event)}
      title={`${EVENT_TYPE_LABELS[event.type]}: ${event.title}`}
    >
      <Icon name={event.overdue && !event.completed ? 'alert' : event.completed ? 'check' : TYPE_ICON[event.type]} size={14} />
      <span className="fc-chip-text">
        {showDate && <span className="fc-chip-date">{date(event.date, 'short')} </span>}
        <span className="fc-chip-title">{event.title}</span>
        {!compact && amount != null && <span className="fc-chip-amount"> {moneyText(amount)}{!event.completed && event.type === 'payday' ? ' expected' : event.projected && !event.completed && (event.type === 'savings' || event.type === 'custom') ? ' planned' : ''}</span>}
        {status && <span className="fc-chip-status"> · {status}</span>}
        <span className="visually-hidden">, {EVENT_TYPE_LABELS[event.type]}</span>
      </span>
    </button>
  );
}

/** A plain list of events, each row with its kind written out. */
export function EventRows({ events, data, prefs, onOpen, showDate = false, empty }: { events: FinancialEvent[]; data: FinanceData; prefs: CalendarPrefs; onOpen: (e: FinancialEvent) => void; showDate?: boolean; empty?: string }) {
  const { moneyText, date } = useSettings();
  if (events.length === 0) return empty ? <p className="muted small">{empty}</p> : null;
  return (
    <ul className="fc-rows">
      {events.map((e) => {
        const amount = e.actualCents ?? e.expectedCents;
        const color = eventColor(e, prefs, data);
        return (
          <li key={e.key} className={`fc-row${e.completed ? ' is-done' : ''}`}>
            <span className={`fc-row-icon fc-color-${color}`} aria-hidden="true"><Icon name={TYPE_ICON[e.type]} size={16} /></span>
            <button type="button" className="fc-row-main" onClick={() => onOpen(e)}>
              <span className="fc-row-title">{e.title}</span>
              <span className="fc-row-meta">
                {showDate && <>{date(e.date)} · </>}
                {EVENT_TYPE_LABELS[e.type]}
                {e.paymentStatus !== 'none' && <> · {PAYMENT_STATUS_LABELS[e.paymentStatus]}</>}
                {e.estimate && <> · Estimate</>}
                {e.postponed && <> · Moved from {date(e.originalDate, 'short')}</>}
                {e.detail && <> · {e.detail}</>}
              </span>
            </button>
            {amount != null && (
              <span className={`fc-row-amount${e.direction === 'in' ? ' is-in' : ''}`}>
                {e.direction === 'in' ? '+' : e.direction === 'out' ? '−' : ''}{moneyText(amount)}
                {!e.completed && (e.type === 'payday' || e.projected || e.direction === 'out') && <span className="fc-row-note">{e.type === 'payday' ? 'expected' : e.type === 'savings' || e.type === 'custom' ? 'planned' : 'due'}</span>}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Groups events by their date, in date order. */
export function byDate(events: FinancialEvent[]): Array<[ISODate, FinancialEvent[]]> {
  const map = new Map<ISODate, FinancialEvent[]>();
  for (const e of events) map.set(e.date, [...(map.get(e.date) ?? []), e]);
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
