import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { addDays, addMonths, daysInMonth, fromISODate, today as todayISO, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';

export interface CalendarEntry {
  key: string;
  date: ISODate;
  label: string;
  /** Short note such as "Paid" or "Payday". */
  note?: string;
  kind: 'bill' | 'subscription' | 'debt' | 'payday' | 'reminder' | 'trial' | 'deadline' | 'savings';
  done?: boolean;
  onOpen?: () => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * A month grid. Each day lists its items as buttons; on small screens the grid becomes a
 * simple list of the days that have something on them, so nothing is hidden.
 */
export function MonthCalendar({ entries, month: controlledMonth, onMonthChange, caption }: {
  entries: CalendarEntry[]; month?: string; onMonthChange?: (month: string) => void; caption?: string;
}) {
  const { settings, date } = useSettings();
  const today = todayISO();
  const [ownMonth, setOwnMonth] = useState(today.slice(0, 7));
  const month = controlledMonth ?? ownMonth;
  const setMonth = onMonthChange ?? setOwnMonth;
  const first = `${month}-01`;
  const d = fromISODate(first);
  const length = daysInMonth(d.getFullYear(), d.getMonth());
  const offset = (d.getDay() - settings.weekStartsOn + 7) % 7;
  const weekdays = [...WEEKDAYS.slice(settings.weekStartsOn), ...WEEKDAYS.slice(0, settings.weekStartsOn)];
  const byDay = useMemo(() => {
    const map = new Map<ISODate, CalendarEntry[]>();
    for (const e of entries) if (e.date.startsWith(month)) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return map;
  }, [entries, month]);
  const cells: Array<ISODate | null> = [...Array(offset).fill(null), ...Array.from({ length }, (_, i) => addDays(first, i))];
  while (cells.length % 7) cells.push(null);
  const label = new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString(settings.locale, { month: 'long', year: 'numeric' });

  return (
    <div className="month-cal">
      <div className="month-cal-nav">
        <Button size="sm" variant="ghost" icon="chevronLeft" label="Previous month" onClick={() => setMonth(addMonths(first, -1).slice(0, 7))} />
        <h3 className="month-cal-title" aria-live="polite">{label}</h3>
        <Button size="sm" variant="ghost" icon="chevronRight" label="Next month" onClick={() => setMonth(addMonths(first, 1).slice(0, 7))} />
        {month !== today.slice(0, 7) && <Button size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>This month</Button>}
      </div>
      <table className="month-cal-grid">
        {caption && <caption className="visually-hidden">{caption}, {label}</caption>}
        <thead><tr>{weekdays.map((w) => <th key={w} scope="col">{w}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: cells.length / 7 }, (_, row) => (
            <tr key={row}>
              {cells.slice(row * 7, row * 7 + 7).map((day, i) => {
                const list = day ? byDay.get(day) ?? [] : [];
                return (
                  <td key={day ?? `empty-${row}-${i}`} className={`${day === today ? 'is-today' : ''}${list.length ? ' has-items' : ''}`} aria-label={day ? `${date(day, 'long')}${list.length ? `, ${list.length} ${list.length === 1 ? 'item' : 'items'}` : ''}` : undefined}>
                    {day && <span className="month-cal-day" aria-hidden="true">{Number(day.slice(8))}</span>}
                    {list.length > 0 && (
                      <ul>
                        {list.map((e) => (
                          <li key={e.key} className={`cal-entry cal-${e.kind}${e.done ? ' is-done' : ''}`}>
                            {e.onOpen ? <button type="button" onClick={e.onOpen}>{e.label}{e.note ? <span className="cal-note"> · {e.note}</span> : null}</button> : <span>{e.label}{e.note ? <span className="cal-note"> · {e.note}</span> : null}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="month-cal-list" aria-label={`Days with items in ${label}`}>
        {[...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => (
          <li key={day}>
            <span className="month-cal-list-day">{date(day, 'medium')}</span>
            <ul>
              {list.map((e) => (
                <li key={e.key} className={`cal-entry cal-${e.kind}${e.done ? ' is-done' : ''}`}>
                  {e.onOpen ? <button type="button" onClick={e.onOpen}>{e.label}{e.note ? ` · ${e.note}` : ''}</button> : <span>{e.label}{e.note ? ` · ${e.note}` : ''}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
        {byDay.size === 0 && <li className="muted small">Nothing this month.</li>}
      </ul>
    </div>
  );
}
