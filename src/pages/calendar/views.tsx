import { Link } from 'react-router-dom';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Notice, StatusBadge } from '../../components/display';
import { Icon } from '../../components/Icon';
import type { CalendarPrefs } from '../../db/settings';
import { dayAgenda, daysIn, weekOf, type DayAgenda, type FinancialEvent } from '../../finance/calendar';
import type { CashFlowProjection } from '../../finance/calendarForecast';
import type { PaydayBreakdown } from '../../finance/calendarPayday';
import type { FinanceData } from '../../finance/data';
import { addDays, addMonths, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { byDate, EventChip, EventRows, eventColor, WEEKDAY_NAMES } from './calendarUi';

interface ViewProps {
  data: FinanceData;
  events: FinancialEvent[];
  prefs: CalendarPrefs;
  today: ISODate;
  onOpen: (e: FinancialEvent) => void;
}

/** First and last day shown for a month (whole weeks). */
export function monthGridRange(month: string, weekStartsOn: 0 | 1): { from: ISODate; to: ISODate } {
  const first = `${month}-01`;
  const last = addDays(addMonths(first, 1), -1);
  return { from: weekOf(first, weekStartsOn), to: addDays(weekOf(last, weekStartsOn), 6) };
}

const MAX_CHIPS = 3;

export function MonthGrid({ data, events, prefs, today, onOpen, month, selected, onSelect, weekStartsOn }: ViewProps & { month: string; selected: ISODate; onSelect: (d: ISODate) => void; weekStartsOn: 0 | 1 }) {
  const { date } = useSettings();
  const { from, to } = monthGridRange(month, weekStartsOn);
  const days = daysIn(from, to);
  const grouped = new Map(byDate(events));
  const weeks: ISODate[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const names = Array.from({ length: 7 }, (_, i) => WEEKDAY_NAMES[(i + weekStartsOn) % 7]);
  return (
    <div className="fc-month">
      <div className="fc-month-head" aria-hidden="true">
        {names.map((n) => <span key={n}>{n.slice(0, 3)}</span>)}
      </div>
      <ol className="fc-month-grid" aria-label={`Days in ${date(`${month}-01`, 'long').replace(/\s\d+,/, '')}`}>
        {weeks.flat().map((d) => {
          const list = grouped.get(d) ?? [];
          const outside = d.slice(0, 7) !== month;
          return (
            <li key={d} className={`fc-day${outside ? ' is-outside' : ''}${d === today ? ' is-today' : ''}${d === selected ? ' is-selected' : ''}`}>
              <button type="button" className="fc-day-num" onClick={() => onSelect(d)} aria-pressed={d === selected}>
                <span aria-hidden="true">{Number(d.slice(8))}</span>
                <span className="visually-hidden">{date(d, 'long')}{d === today ? ', today' : ''}{list.length ? `, ${list.length} ${list.length === 1 ? 'event' : 'events'}` : ''}</span>
              </button>
              {list.length > 0 && (
                <>
                  <ul className="fc-day-events">
                    {list.slice(0, MAX_CHIPS).map((e) => <li key={e.key}><EventChip event={e} color={eventColor(e, prefs, data)} onOpen={onOpen} compact /></li>)}
                  </ul>
                  {list.length > MAX_CHIPS && <button type="button" className="fc-more" onClick={() => onSelect(d)}>{list.length - MAX_CHIPS} more</button>}
                  <span className="fc-day-count" aria-hidden="true">{list.length}</span>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function WeekView({ data, events, prefs, today, onOpen, start, selected, onSelect }: ViewProps & { start: ISODate; selected: ISODate; onSelect: (d: ISODate) => void }) {
  const { date } = useSettings();
  const grouped = new Map(byDate(events));
  return (
    <ol className="fc-week">
      {daysIn(start, addDays(start, 6)).map((d) => {
        const list = grouped.get(d) ?? [];
        return (
          <li key={d} className={`fc-week-day${d === today ? ' is-today' : ''}${d === selected ? ' is-selected' : ''}`}>
            <button type="button" className="fc-week-head" onClick={() => onSelect(d)} aria-pressed={d === selected}>
              <span className="fc-week-name">{WEEKDAY_NAMES[new Date(`${d}T12:00:00`).getDay()]}</span>
              <span className="fc-week-date">{date(d, 'short')}{d === today ? ' · Today' : ''}</span>
            </button>
            {list.length === 0 ? <p className="muted small">Nothing</p> : (
              <ul className="fc-day-events">
                {list.map((e) => <li key={e.key}><EventChip event={e} color={eventColor(e, prefs, data)} onOpen={onOpen} /></li>)}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const AGENDA_SECTIONS: Array<{ key: keyof Pick<DayAgenda, 'outstanding' | 'expectedIncome' | 'receivedIncome' | 'upcomingPayments' | 'completedPayments' | 'savings' | 'tasks' | 'other'>; title: string; empty: string }> = [
  { key: 'outstanding', title: 'Still open from earlier days', empty: '' },
  { key: 'expectedIncome', title: 'Expected income (not received yet)', empty: 'No income expected.' },
  { key: 'receivedIncome', title: 'Income received', empty: '' },
  { key: 'upcomingPayments', title: 'Payments still to make', empty: 'No payments due.' },
  { key: 'completedPayments', title: 'Payments made', empty: '' },
  { key: 'savings', title: 'Savings', empty: '' },
  { key: 'tasks', title: 'Tasks and routines', empty: '' },
  { key: 'other', title: 'Dates to know', empty: '' },
];

/** One day, in fixed sections that always appear in the same order. Each section can be folded. */
export function AgendaPanel({ data, events, prefs, today, onOpen, day, projection, onCollapse }: ViewProps & { day: ISODate; projection: CashFlowProjection; onCollapse: (id: string, open: boolean) => void }) {
  const { moneyText, date } = useSettings();
  const agenda = dayAgenda(events, day, today);
  const projected = projection.ready ? projection.days.find((d) => d.date === day) : undefined;
  const nothing = AGENDA_SECTIONS.every((s) => agenda[s.key].length === 0);
  return (
    <div className="stack fc-agenda">
      <dl className="fc-agenda-totals">
        <div><dt>Expected in</dt><dd>{moneyText(agenda.expectedInCents)}</dd></div>
        <div><dt>Received</dt><dd>{moneyText(agenda.receivedInCents)}</dd></div>
        <div><dt>Still to pay</dt><dd>{moneyText(agenda.dueOutCents)}</dd></div>
        <div><dt>Paid</dt><dd>{moneyText(agenda.paidOutCents)}</dd></div>
        {projected && (
          <div className={projected.balanceCents < 0 ? 'is-short' : ''}>
            <dt>Projected balance at day end</dt>
            <dd>{moneyText(projected.balanceCents)} <span className="small muted">(projection)</span></dd>
          </div>
        )}
      </dl>
      {day < today && <p className="small muted">This day has passed. Expected amounts that never arrived are not counted as money you have.</p>}
      {nothing && <p className="muted">Nothing on {date(day)}.</p>}
      {AGENDA_SECTIONS.map((s) => {
        const list = agenda[s.key];
        if (list.length === 0) return null;
        const id = `agenda-${s.key}`;
        return (
          <CollapsibleSection key={s.key} title={s.title} meta={String(list.length)} headingLevel={3} open={!prefs.collapsed.includes(id)} onOpenChange={(open) => onCollapse(id, open)}>
            <EventRows events={list} data={data} prefs={prefs} onOpen={onOpen} showDate={s.key === 'outstanding'} />
          </CollapsibleSection>
        );
      })}
    </div>
  );
}

export function UpcomingView({ data, events, prefs, today, onOpen, days }: ViewProps & { days: number }) {
  const { date } = useSettings();
  const end = addDays(today, days);
  const overdue = events.filter((e) => e.date < today && e.overdue && !e.completed);
  const coming = events.filter((e) => e.date >= today && e.date <= end);
  return (
    <div className="stack">
      {overdue.length > 0 && (
        <section className="fc-group is-overdue" aria-labelledby="fc-overdue-h">
          <h3 id="fc-overdue-h" className="fc-group-title"><Icon name="alert" size={16} /> Overdue ({overdue.length})</h3>
          <EventRows events={overdue} data={data} prefs={prefs} onOpen={onOpen} showDate />
        </section>
      )}
      {coming.length === 0 && <p className="muted">Nothing in the next {days} days.</p>}
      {byDate(coming).map(([d, list]) => (
        <section key={d} className="fc-group" aria-label={date(d, 'long')}>
          <h3 className="fc-group-title">{d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : date(d, 'long')}</h3>
          <EventRows events={list} data={data} prefs={prefs} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}

export function RangeView({ data, events, prefs, today, onOpen, from, to }: ViewProps & { from: ISODate; to: ISODate }) {
  const { moneyText, date } = useSettings();
  const list = events.filter((e) => e.date >= from && e.date <= to);
  const sum = (pick: (e: FinancialEvent) => boolean, value: (e: FinancialEvent) => number) => list.filter(pick).reduce((s, e) => s + value(e), 0);
  const expectedIn = sum((e) => e.direction === 'in' && !e.completed, (e) => e.expectedCents ?? 0);
  const receivedIn = sum((e) => e.direction === 'in' && e.completed, (e) => e.actualCents ?? 0);
  const dueOut = sum((e) => e.direction === 'out' && !e.completed && e.type !== 'savings', (e) => Math.max(0, (e.expectedCents ?? 0) - (e.actualCents ?? 0)));
  const paidOut = sum((e) => e.direction === 'out' && e.completed && e.type !== 'savings', (e) => e.actualCents ?? 0);
  return (
    <div className="stack">
      <dl className="fc-agenda-totals">
        <div><dt>Expected income</dt><dd>{moneyText(expectedIn)}</dd></div>
        <div><dt>Income received</dt><dd>{moneyText(receivedIn)}</dd></div>
        <div><dt>Still to pay</dt><dd>{moneyText(dueOut)}</dd></div>
        <div><dt>Paid</dt><dd>{moneyText(paidOut)}</dd></div>
        <div><dt>Events</dt><dd>{list.length}</dd></div>
      </dl>
      {list.length === 0 && <p className="muted">Nothing between {date(from)} and {date(to)}.</p>}
      {byDate(list).map(([d, items]) => (
        <section key={d} className="fc-group" aria-label={date(d, 'long')}>
          <h3 className="fc-group-title">{date(d, 'long')}{d === today ? ' · Today' : ''}</h3>
          <EventRows events={items} data={data} prefs={prefs} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}

/** One payday: what it is for, what is set aside, what is still short and what is left over. */
export function PaydayCard({ b, onOpenEvent }: { b: PaydayBreakdown; onOpenEvent?: () => void }) {
  const { moneyText, date } = useSettings();
  const p = b.paycheck;
  return (
    <article className="fc-payday">
      <header className="fc-payday-head">
        <span className="fc-row-icon fc-color-green" aria-hidden="true"><Icon name="paycheck" size={16} /></span>
        <div>
          <h3 className="fc-payday-title">{p.name} · {date(p.expectedDate)}</h3>
          <p className="small muted">
            {b.received ? <>Received {moneyText(p.receivedCents ?? b.amountCents)}{p.receivedDate && p.receivedDate !== p.expectedDate ? ` on ${date(p.receivedDate, 'short')}` : ''}</> : <>Expected {moneyText(b.amountCents)}: a plan, not money you have yet</>}
            {' · '}covers to {date(b.periodEnd, 'short')}
          </p>
        </div>
        <StatusBadge tone={b.received ? 'success' : 'info'}>{b.received ? 'Received' : 'Expected'}</StatusBadge>
      </header>
      <dl className="fc-payday-figures">
        <div><dt>Paycheck</dt><dd>{moneyText(b.amountCents)}</dd></div>
        <div><dt>Set aside</dt><dd>{moneyText(b.reservedCents)}</dd></div>
        <div><dt>Planned</dt><dd>{moneyText(b.plannedCents)}</dd></div>
        <div className={p.unallocatedCents < 0 ? 'is-short' : ''}><dt>{p.unallocatedCents < 0 ? 'Over-assigned' : 'Not assigned'}</dt><dd>{moneyText(Math.abs(b.unallocatedCents))}</dd></div>
      </dl>
      {b.assigned.length > 0 ? (
        <details className="fc-payday-list">
          <summary>Assigned from this paycheck ({b.assigned.length})</summary>
          <ul>
            {b.assigned.map((a) => (
              <li key={a.id}><span>{a.label}{a.dueDate ? ` · due ${date(a.dueDate, 'short')}` : ''}</span><span>{moneyText(a.amountCents)}</span></li>
            ))}
          </ul>
        </details>
      ) : <p className="small muted">Nothing is assigned to this paycheck yet.</p>}
      {b.shortfalls.length > 0 && (
        <Notice tone="warning" title={`Short by ${moneyText(b.shortfallCents)} before the next payday`}>
          <ul className="fc-plain-list">
            {b.shortfalls.slice(0, 5).map((f) => <li key={f.key}>{f.item.title}, due {date(f.item.date, 'short')}: {moneyText(f.stillNeededCents)} not set aside or planned</li>)}
          </ul>
        </Notice>
      )}
      {b.unassigned.length > 0 && <p className="small">{b.unassigned.length} due in this pay period {b.unassigned.length === 1 ? 'is' : 'are'} not given to a paycheck yet.</p>}
      <div className="row">
        <Link className="btn btn-secondary btn-sm" to="/paycheck"><Icon name="paycheck" size={16} /> Plan in the Paycheck Planner</Link>
        {onOpenEvent && <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenEvent}>Payday details</button>}
      </div>
    </article>
  );
}

export function PaydaysView({ timeline, onOpenPayday }: { timeline: PaydayBreakdown[]; onOpenPayday: (b: PaydayBreakdown) => void }) {
  if (timeline.length === 0) return <Notice tone="info" title="No paydays yet">Add an income source in the Paycheck Planner to see paydays here.</Notice>;
  return (
    <ol className="fc-payday-timeline">
      {timeline.map((b) => <li key={b.paycheck.key}><PaydayCard b={b} onOpenEvent={() => onOpenPayday(b)} /></li>)}
    </ol>
  );
}
