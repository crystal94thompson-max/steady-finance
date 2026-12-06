import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice, StatusBadge } from '../../components/display';
import { DateInput, SegmentedControl, Toggle } from '../../components/fields';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import type { CalendarGroup, CalendarPrefs } from '../../db/settings';
import { EVENT_TYPE_LABELS, filterEvents, GROUP_LABELS, nextFocusEvent, PAYMENT_STATUS_LABELS, type FinancialEvent } from '../../finance/calendar';
import { shortfallSummary, type CashFlowProjection } from '../../finance/calendarForecast';
import { CALENDAR_PROVIDERS, exportIcs } from '../../finance/calendarSync';
import { active, type FinanceData } from '../../finance/data';
import { addDays, type ISODate } from '../../lib/dates';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { TYPE_ICON, useCalendarPrefs } from './calendarUi';

// ---------------------------------------------------------------- filters

const GROUPS = Object.keys(GROUP_LABELS) as CalendarGroup[];

export function activeFilterCount(p: CalendarPrefs): number {
  return p.hiddenGroups.length + p.hiddenAccounts.length + p.hiddenCategories.length + (p.showCompleted ? 0 : 1) + (p.showOverdue ? 0 : 1);
}

/** What the calendar shows. Every choice is saved, so the calendar looks the same next time. */
export function FiltersPanel({ data, all }: { data: FinanceData; all: FinancialEvent[] }) {
  const [prefs, setPrefs] = useCalendarPrefs();
  const toggle = <T extends string>(list: T[], value: T, show: boolean) => (show ? list.filter((v) => v !== value) : [...list, value]);
  const accountIds = new Set(all.map((e) => e.accountId).filter(Boolean));
  const accounts = active(data.accounts).filter((a) => accountIds.has(a.id));
  const categoryIds = new Set(all.map((e) => e.categoryId).filter(Boolean));
  const categories = active(data.categories).filter((c) => categoryIds.has(c.id));
  return (
    <div className="stack">
      <fieldset className="fc-checks">
        <legend>Show</legend>
        {GROUPS.map((g) => (
          <label key={g} className="fc-check"><input type="checkbox" checked={!prefs.hiddenGroups.includes(g)} onChange={(e) => setPrefs({ hiddenGroups: toggle(prefs.hiddenGroups, g, e.target.checked) })} /> {GROUP_LABELS[g]}</label>
        ))}
        <label className="fc-check"><input type="checkbox" checked={prefs.showCompleted} onChange={(e) => setPrefs({ showCompleted: e.target.checked })} /> Completed and paid</label>
        <label className="fc-check"><input type="checkbox" checked={prefs.showOverdue} onChange={(e) => setPrefs({ showOverdue: e.target.checked })} /> Overdue</label>
      </fieldset>
      {accounts.length > 0 && (
        <fieldset className="fc-checks">
          <legend>Accounts</legend>
          {accounts.map((a) => (
            <label key={a.id} className="fc-check"><input type="checkbox" checked={!prefs.hiddenAccounts.includes(a.id)} onChange={(e) => setPrefs({ hiddenAccounts: toggle(prefs.hiddenAccounts, a.id, e.target.checked) })} /> {a.name}</label>
          ))}
        </fieldset>
      )}
      {categories.length > 0 && (
        <fieldset className="fc-checks">
          <legend>Categories</legend>
          {categories.map((c) => (
            <label key={c.id} className="fc-check"><input type="checkbox" checked={!prefs.hiddenCategories.includes(c.id)} onChange={(e) => setPrefs({ hiddenCategories: toggle(prefs.hiddenCategories, c.id, e.target.checked) })} /> {c.name}</label>
          ))}
        </fieldset>
      )}
      <p className="small muted">Events without an account or category always show. The cash-flow projection and reminders always use everything.</p>
      {activeFilterCount(prefs) > 0 && (
        <div><Button size="sm" variant="ghost" onClick={() => setPrefs({ hiddenGroups: [], hiddenAccounts: [], hiddenCategories: [], showCompleted: true, showOverdue: true })}>Show everything</Button></div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- cash flow

const HORIZONS = [{ value: '14', label: '2 weeks' }, { value: '30', label: '30 days' }, { value: '60', label: '60 days' }, { value: '90', label: '90 days' }] as const;
export type Horizon = (typeof HORIZONS)[number]['value'];

/** A projected balance for each day, clearly marked as a projection, with shortfalls flagged first. */
export function CashFlowPanel({ data, projection, horizon, onHorizon, onSelectDay }: { data: FinanceData; projection: CashFlowProjection; horizon: Horizon; onHorizon: (h: Horizon) => void; onSelectDay: (d: ISODate) => void }) {
  const { moneyText, date } = useSettings();
  const [prefs, setPrefs] = useCalendarPrefs();
  const [allDays, setAllDays] = useState(false);
  const p = projection;
  const accountName = (id: string | null) => (id ? data.accounts.find((a) => a.id === id)?.name ?? 'An account' : 'Your everyday accounts together');
  if (!p.ready) return <Notice tone="info" title="Not enough information for a projection yet">{p.reason}</Notice>;
  const warnings = shortfallSummary(p);
  const rows = allDays ? p.days : p.days.filter((d, i) => i === 0 || d.lines.length > 0 || d.balanceCents < 0);
  return (
    <div className="stack">
      <SegmentedControl label="Project ahead" value={horizon} onChange={onHorizon} options={[...HORIZONS]} />
      {warnings.length > 0 ? (
        <Notice tone="warning" title={`Projected shortfall on ${date(warnings[0].date)}`}>
          <ul className="fc-plain-list">
            {warnings.map((s) => <li key={`${s.accountId}-${s.date}`}>{accountName(s.accountId)}: projected {moneyText(s.balanceCents)} on {date(s.date)}.</li>)}
          </ul>
          <p className="small">This is a projection from what is scheduled. Moving a payment date, setting money aside or a paycheck arriving early would change it.</p>
        </Notice>
      ) : <p className="fc-ok"><Icon name="check" size={16} /> No shortfall projected in the next {horizon} days.</p>}
      <dl className="fc-agenda-totals">
        <div><dt>In everyday accounts now (actual)</dt><dd>{moneyText(p.availableNowCents)}</dd></div>
        <div><dt>Expected income (not received yet)</dt><dd>{moneyText(p.expectedIncomeCents)}</dd></div>
        <div><dt>Scheduled to go out</dt><dd>{moneyText(p.scheduledOutCents)}</dd></div>
        <div className={p.lowest.balanceCents < 0 ? 'is-short' : ''}><dt>Lowest projected balance</dt><dd>{moneyText(p.lowest.balanceCents)} on {date(p.lowest.date, 'short')}</dd></div>
      </dl>
      {p.incomplete && <p className="small">Some everyday accounts have no balance entered, so they are left out of this projection.</p>}
      <div className="fc-flow-wrap">
        <table className="fc-flow-table">
          <caption className="visually-hidden">Projected daily balances (projections, not actual balances)</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">What is scheduled</th><th scope="col" className="num">In (expected)</th><th scope="col" className="num">Out (scheduled)</th><th scope="col" className="num">Projected balance</th></tr></thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.date} className={d.balanceCents < 0 ? 'is-short' : ''}>
                <th scope="row"><button type="button" className="link-button" onClick={() => onSelectDay(d.date)}>{date(d.date, 'short')}</button></th>
                <td>{d.lines.length === 0 ? <span className="muted">Nothing scheduled</span> : d.lines.map((l) => `${l.label}${l.late ? ' (late, not received)' : ''}`).join(', ')}</td>
                <td className="num">{d.inCents ? moneyText(d.inCents) : ''}</td>
                <td className="num">{d.outCents ? moneyText(d.outCents) : ''}</td>
                <td className="num">{d.balanceCents < 0 && <Icon name="alert" size={14} label="Below zero" />} {moneyText(d.balanceCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button size="sm" variant="ghost" onClick={() => setAllDays(!allDays)}>{allDays ? 'Only days with something scheduled' : 'Show every day'}</Button>
      <details className="fc-assumptions">
        <summary>How this is worked out</summary>
        <ul>{p.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        <div className="stack-sm">
          <Toggle label="Count planned savings contributions" checked={prefs.forecastSavings} onChange={(v) => setPrefs({ forecastSavings: v })} />
          <Toggle label="Count custom events marked for the projection" checked={prefs.forecastCustom} onChange={(v) => setPrefs({ forecastCustom: v })} />
        </div>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------- focus mode

/** One thing at a time: the most pressing open event, with its main action. */
export function FocusPanel({ events, today, onOpen, onExit }: { events: FinancialEvent[]; today: ISODate; onOpen: (e: FinancialEvent) => void; onExit: () => void }) {
  const { moneyText, date } = useSettings();
  const [skipped, setSkipped] = useState<string[]>([]);
  const next = nextFocusEvent(events, today, skipped);
  const left = events.filter((e) => !e.completed && !e.estimate && e.paymentStatus !== 'none' && (e.overdue || e.date >= today) && !skipped.includes(e.key)).length;
  return (
    <section className="fc-focus" aria-labelledby="fc-focus-h">
      <h2 id="fc-focus-h" className="fc-focus-label">One thing at a time</h2>
      {next ? (
        <>
          <div className="fc-focus-card">
            <Icon name={TYPE_ICON[next.type]} size={28} />
            <div>
              <p className="fc-focus-title">{next.title}</p>
              <p>{EVENT_TYPE_LABELS[next.type]} · {next.date === today ? 'Today' : date(next.date, 'long')} · {PAYMENT_STATUS_LABELS[next.paymentStatus]}</p>
              {(next.actualCents ?? next.expectedCents) != null && <p className="fc-focus-amount">{moneyText(next.expectedCents ?? next.actualCents)}{next.projected ? ' (planned)' : ''}</p>}
            </div>
            {next.overdue && <StatusBadge tone="danger" icon="alert">Overdue</StatusBadge>}
          </div>
          <div className="row">
            <Button variant="primary" onClick={() => onOpen(next)}>Open and deal with it</Button>
            <Button onClick={() => setSkipped([...skipped, next.key])}>Not now, show the next one</Button>
            <Button variant="ghost" onClick={onExit}>Show the whole calendar</Button>
          </div>
          <p className="small muted">{left - 1 > 0 ? `${left - 1} more after this.` : 'This is the last one.'}{skipped.length > 0 && <> <button type="button" className="link-button" onClick={() => setSkipped([])}>Bring back the {skipped.length} put aside</button></>}</p>
        </>
      ) : (
        <>
          <p className="fc-focus-title">Nothing left to do right now.</p>
          <div className="row">
            {skipped.length > 0 && <Button onClick={() => setSkipped([])}>Go through the {skipped.length} put aside</Button>}
            <Button variant="ghost" onClick={onExit}>Show the whole calendar</Button>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- export

export function ExportDialog({ open, all, today, onClose }: { open: boolean; all: FinancialEvent[]; today: ISODate; onClose: () => void }) {
  const { money } = useSettings();
  const { notify } = useToast();
  const [prefs] = useCalendarPrefs();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 90));
  const [includeAmounts, setAmounts] = useState(false);
  const [includeCompleted, setCompleted] = useState(false);
  const [includeAlarms, setAlarms] = useState(true);
  const [useFilters, setUseFilters] = useState(true);
  const chosen = (useFilters ? filterEvents(all, prefs) : all).filter((e) => e.date >= from && e.date <= to && (includeCompleted || !e.completed));
  const download = () => {
    const text = exportIcs(chosen, { includeAmounts, includeCompleted, includeAlarms, money: (c) => money(c) });
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `steady-calendar-${from}-to-${to}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Downloaded ${chosen.length} ${chosen.length === 1 ? 'event' : 'events'}.`);
    onClose();
  };
  return (
    <Modal open={open} title="Export to another calendar" onClose={onClose}>
      <div className="stack">
        <p>Downloads a calendar file (.ics) you can import into Google Calendar, Apple Calendar or Outlook. It is a copy: changes made there do not come back to Steady, and later changes in Steady need a new export.</p>
        <div className="form-grid">
          <DateInput label="From" value={from} onChange={setFrom} />
          <DateInput label="To" value={to} onChange={setTo} error={to < from ? 'The end is before the start.' : undefined} />
        </div>
        <Toggle label="Include amounts" checked={includeAmounts} onChange={setAmounts} help="Off by default: calendar apps often share or sync events with other services." />
        <Toggle label="Include completed and paid events" checked={includeCompleted} onChange={setCompleted} />
        <Toggle label="Add reminder alarms" checked={includeAlarms} onChange={setAlarms} help="Uses each event's reminder days. Your calendar app then delivers them." />
        <Toggle label="Use the current filters" checked={useFilters} onChange={setUseFilters} />
        <ul className="fc-providers" aria-label="Ways to export">
          {CALENDAR_PROVIDERS.map((p) => <li key={p.id}><Icon name={p.available ? 'check' : 'lock'} size={14} /> {p.label}: {p.available ? 'available' : 'not available yet. Steady does not connect to outside services.'}</li>)}
        </ul>
        <div className="row">
          <Button variant="primary" icon="download" disabled={to < from || chosen.length === 0} onClick={download}>Download {chosen.length} {chosen.length === 1 ? 'event' : 'events'}</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}
